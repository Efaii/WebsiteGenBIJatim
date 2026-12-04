#!/usr/bin/env bash
# origin-egress.sh — bracket a load run with two reads of the cloudflared veth
# counter and emit the GROUND-TRUTH origin egress for exactly that window.
#
# WHY THIS EXISTS
# ---------------
# A BEFORE measurement of origin egress is a ONE-SHOT, IRREPLACEABLE observation.
# The moment the human installs the Cloudflare Cache Rule, the "before" state no
# longer exists and cannot be re-created. Client-side numbers (bytes downloaded by
# the generator) are NOT the same quantity: they are bounded by the client's own
# internet link, whereas origin egress is the traffic that competes for the VPS's
# ~20 Mbps uplink. Capturing both, in the same window, is what makes the
# BEFORE/AFTER comparison meaningful.
#
# METHOD (matches scripts/bandwidth-test/vps/README.md)
# ----------------------------------------------------
#   origin_egress_bytes = rx_delta(cloudflared_veth)
#
# A frame the container TRANSMITS is counted as RX on the HOST-side veth. Bytes
# cloudflared sends up the tunnel toward Cloudflare's edge are exactly the bytes
# competing for the VPS uplink.
#
# The cloudflared veth is DERIVED, never hardcoded: every container's eth0 iflink
# is matched against host veth ifindex values, and cloudflared (which has no `cat`
# binary) is whatever veth remains unclaimed. Verified at time of writing as
# vethc2bcbf2, consistent with task-1's map.
#
# READ-ONLY GUARANTEE: this script only reads /sys/class/net counters and runs
# `docker exec <c> cat` inside containers. It never writes, restarts, or
# reconfigures anything on the VPS.
#
# Usage:
#   MSYS_NO_PATHCONV=1 ./origin-egress.sh --label before-300-warm --out results/before-300-warm-origin.json \
#       -- node ../realistic/realistic-load.mjs --users 300 ...
#
# Options:
#   --label TEXT      label for this run
#   --out FILE        write the JSON report here (default: stdout)
#   --baseline SEC    take an idle pre-sample for SEC seconds first, to quantify the
#                     background noise floor (default 0 = off). Recommended: it is the
#                     only way to show that a small delta is signal rather than noise.
#   --host HOST       SSH target (default root@43.156.68.148)
#   --key PATH        SSH key (default ~/.ssh/id_ed25519_genbijatim)
#   --                    everything after this is the command to wrap
#
# Exit codes: 0 ok; 1 fatal (e.g. could not resolve the cloudflared veth).

set -euo pipefail

LABEL=""
OUT=""
BASELINE=0
HOST="root@43.156.68.148"
KEY="$HOME/.ssh/id_ed25519_genbijatim"
CMD=()

while [ $# -gt 0 ]; do
  case "$1" in
    --label) LABEL="${2:?}"; shift 2 ;;
    --out) OUT="${2:?}"; shift 2 ;;
    --baseline) BASELINE="${2:?}"; shift 2 ;;
    --host) HOST="${2:?}"; shift 2 ;;
    --key) KEY="${2:?}"; shift 2 ;;
    --) shift; CMD=("$@"); break ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
done

SSH=(ssh -i "$KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new "$HOST")

# Resolve the cloudflared veth by elimination (cloudflared has no `cat` binary).
resolve_veth() {
  "${SSH[@]}" 'bash -s' <<'REMOTE'
set -e
declare -A V
for c in $(docker ps --format "{{.Names}}"); do
  link=$(docker exec "$c" cat /sys/class/net/eth0/iflink 2>/dev/null | tr -d "\r\n " || true)
  [ -z "$link" ] && continue
  for v in /sys/class/net/veth*; do
    [ "$(cat $v/ifindex)" = "$link" ] && V[$c]=$(basename "$v")
  done
done
for v in /sys/class/net/veth*; do
  b=$(basename "$v"); found=0
  for c in "${!V[@]}"; do [ "${V[$c]}" = "$b" ] && found=1; done
  [ $found -eq 0 ] && { echo "$b"; exit 0; }
done
exit 1
REMOTE
}

read_rx() { # $1 = veth
  "${SSH[@]}" "cat /sys/class/net/$1/statistics/rx_bytes"
}

# Also grab the caddy veth RX as a cross-check boundary: caddy -> cloudflared is
# intra-bridge traffic, so it should track cloudflared's egress closely. Two
# independent boundaries agreeing is stronger evidence than one.
resolve_caddy_veth() {
  "${SSH[@]}" 'bash -s' <<'REMOTE'
set -e
link=$(docker exec genbi-jatim-caddy-1 cat /sys/class/net/eth0/iflink | tr -d "\r\n ")
for v in /sys/class/net/veth*; do
  [ "$(cat $v/ifindex)" = "$link" ] && { basename "$v"; exit 0; }
done
exit 1
REMOTE
}

VETH=$(resolve_veth) || { echo "FATAL: could not resolve cloudflared veth" >&2; exit 1; }
CADDY_VETH=$(resolve_caddy_veth 2>/dev/null || echo "")
echo "cloudflared veth = $VETH   caddy veth = ${CADDY_VETH:-<unresolved>}" >&2

# --- optional idle baseline: the noise floor ---
NOISE_JSON="null"
if [ "$BASELINE" != "0" ]; then
  b0=$(read_rx "$VETH"); sleep "$BASELINE"; b1=$(read_rx "$VETH")
  noise_bytes=$((b1 - b0))
  NOISE_JSON=$(node -e "console.log(JSON.stringify({seconds:$BASELINE,egress_bytes:$noise_bytes,egress_mbps:+((($noise_bytes*8)/$BASELINE/1e6).toFixed(4))}))")
  echo "idle baseline (${BASELINE}s): ${noise_bytes} B  ->  $(node -e "console.log((($noise_bytes*8)/$BASELINE/1e6).toFixed(4))") Mbps" >&2
fi

# --- bracket the command ---
before=$(read_rx "$VETH")
caddy_before=""; [ -n "$CADDY_VETH" ] && caddy_before=$(read_rx "$CADDY_VETH")
started=$(node -e 'console.log(new Date().toISOString())')
t0=$(node -e 'console.log(Date.now())')

if [ ${#CMD[@]} -gt 0 ]; then
  set +e
  "${CMD[@]}"
  rc=$?
  set -e
  echo "wrapped command exit code: $rc" >&2
fi

t1=$(node -e 'console.log(Date.now())')
finished=$(node -e 'console.log(new Date().toISOString())')
after=$(read_rx "$VETH")
caddy_after=""; [ -n "$CADDY_VETH" ] && caddy_after=$(read_rx "$CADDY_VETH")

VETH="$VETH" BEFORE="$before" AFTER="$after" \
CADDY_VETH="$CADDY_VETH" CADDY_BEFORE="$caddy_before" CADDY_AFTER="$caddy_after" \
LABEL="$LABEL" STARTED="$started" FINISHED="$finished" T0="$t0" T1="$t1" NOISE="$NOISE_JSON" \
OUT_PATH="$OUT" \
node -e '
const fs = require("fs");
const path = require("path");
const n = (v) => (v === "" || v == null ? null : Number(v));
const egress = n(process.env.AFTER) - n(process.env.BEFORE);
const secs = (n(process.env.T1) - n(process.env.T0)) / 1000;
const caddy = process.env.CADDY_BEFORE !== "" && process.env.CADDY_AFTER !== ""
  ? n(process.env.CADDY_AFTER) - n(process.env.CADDY_BEFORE) : null;
const noise = JSON.parse(process.env.NOISE);
const report = {
  label: process.env.LABEL || null,
  boundary: "cloudflared veth RX on host == cloudflared eth0 TX (toward Cloudflare edge)",
  cloudflared_veth: process.env.VETH,
  caddy_veth: process.env.CADDY_VETH || null,
  started_at: process.env.STARTED,
  finished_at: process.env.FINISHED,
  window_seconds: Number(secs.toFixed(3)),
  origin_egress_bytes: egress,
  origin_egress_mb: Number((egress / 1e6).toFixed(3)),
  origin_egress_mbps: Number(((egress * 8) / secs / 1e6).toFixed(3)),
  rx_before: n(process.env.BEFORE),
  rx_after: n(process.env.AFTER),
  caddy_tx_bytes: caddy,
  idle_noise_floor: noise,
  noise_corrected_egress_bytes: noise ? egress - noise.egress_bytes : null,
  notes: "Read-only measurement. origin_egress_bytes is the traffic competing for the ~20 Mbps VPS uplink. Client-side internet speed does not affect this number.",
};
const out = JSON.stringify(report, null, 2);
if (process.env.OUT_PATH) {
  fs.mkdirSync(path.dirname(process.env.OUT_PATH), { recursive: true });
  fs.writeFileSync(process.env.OUT_PATH, out);
  console.error("wrote " + process.env.OUT_PATH);
}
console.log(out);
'
