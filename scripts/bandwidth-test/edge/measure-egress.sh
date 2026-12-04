#!/usr/bin/env bash
# ============================================================================
# measure-egress.sh — origin-egress A/B measurement for task-3.
#
# Answers: "how many bytes must the ORIGIN send for one pageview, BEFORE vs
# AFTER the edge cache?" — measured at the origin boundary, not inferred from
# client-side sizes.
#
# ORIGIN BOUNDARY
#   `docker exec genbi-jatim-caddy-1 cat /sys/class/net/eth0/statistics/{rx,tx}_bytes`
#
#   * TX = bytes Caddy SENT out. This is the origin's egress cost — the number
#     that matters for the 20 Mbps uplink. It is the headline.
#   * RX = bytes Caddy RECEIVED. Reported too, because on a cache HIT at the
#     emulator neither counter moves, and on a MISS both do; quoting only one
#     invites the question of which moved.
#
#   On a cache HIT the emulator answers from its own cache and NEVER contacts
#   Caddy, so both deltas are ~0.
#
# WHY THE IDLE CORRECTION IS MANDATORY
#   The site is LIVE and serving real visitors during the test, so the counter is
#   shared with production traffic. Measured live background rates ranged from
#   ~0 to ~1.3 MB/s. A raw before/after window around a burst therefore proves
#   nothing on its own.
#
#   The script therefore (a) runs the whole pageview inside ONE container so the
#   measurement window is tight, (b) measures the idle rate over a window of the
#   same duration immediately before, and (c) subtracts idle_rate * elapsed.
#   It runs `--rounds` rounds and reports the MEDIAN round, which is robust to a
#   single traffic spike.
#
# USAGE
#   # BEFORE — straight to production Caddy, no edge cache:
#   ./measure-egress.sh --target http://caddy:80 --pageview /tmp/pv.txt --rounds 5
#
#   # AFTER — through the emulator (the recommended ruleset):
#   ./measure-egress.sh --target http://edge-emulator:18081 --pageview /tmp/pv.txt --rounds 5
#
#   # single path:
#   ./measure-egress.sh --target http://caddy:80 --path '/_next/image?...' --rounds 5
# ============================================================================
set -uo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_genbijatim}"
VPS="${VPS:-root@43.156.68.148}"
HOST_HDR="${HOST_HDR:-genbijatim.codebyreno.my.id}"
NET="${NET:-genbi-jatim_private}"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:8.11.1}"
CADDY="${CADDY:-genbi-jatim-caddy-1}"

TARGET="${TARGET:-http://edge-emulator:18081}"
PATHS=()
PAGEVIEW_FILE=""
ROUNDS=5
LABEL=""
ACCEPT="${ACCEPT:-}"
WARM="${WARM:-1}"

while [ $# -gt 0 ]; do
  case "$1" in
    --target)   TARGET="$2"; shift 2 ;;
    --path)     PATHS+=("$2"); shift 2 ;;
    --pageview) PAGEVIEW_FILE="$2"; shift 2 ;;
    --rounds)   ROUNDS="$2"; shift 2 ;;
    --samples)  ROUNDS="$2"; shift 2 ;;
    --requests) ROUNDS="$2"; shift 2 ;;
    --label)    LABEL="$2"; shift 2 ;;
    --accept)   ACCEPT="$2"; shift 2 ;;
    --warm)     WARM="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

if [ -n "$PAGEVIEW_FILE" ]; then
  [ -f "$PAGEVIEW_FILE" ] || { echo "no such pageview file: $PAGEVIEW_FILE" >&2; exit 2; }
  while IFS= read -r line; do [ -n "$line" ] && PATHS+=("$line"); done < "$PAGEVIEW_FILE"
fi
[ ${#PATHS[@]} -eq 0 ] && PATHS=("/")

remote() { ssh -i "$SSH_KEY" -o BatchMode=yes "$VPS" "$@"; }

# One ssh round-trip reads both counters as a single atomic pair.
read_counters() {
  remote "docker exec $CADDY sh -c 'cat /sys/class/net/eth0/statistics/rx_bytes; cat /sys/class/net/eth0/statistics/tx_bytes'" \
  | tr -d '\r' | paste -sd' '
}

echo "target   : $TARGET"
echo "label    : ${LABEL:-<none>}"
echo "paths    : ${#PATHS[@]} per pageview"
echo "rounds   : $ROUNDS"
echo "boundary : caddy eth0 (origin container). TX = origin egress."
echo

# ---- build the remote driver ----------------------------------------------
# All requests for one round run inside a SINGLE container, so the measurement
# window contains no per-request `docker run` overhead. The driver reads the
# path list from /p.txt itself: the curl image ships busybox xargs, which does
# not support `-d`, so passing paths as arguments is not portable.
#
# `--compressed` is MANDATORY here, not a convenience. Caddy runs
# `encode zstd gzip`, so the origin's wire size depends on what the client
# advertises. Without an Accept-Encoding header Caddy sends the HTML
# UNCOMPRESSED (~176 KB instead of ~27 KB) and the whole measurement is wrong.
# Cloudflare forwards `Accept-Encoding: gzip, br` to the origin by default, so
# the driver must advertise compression too.
TARGET_BASE="${TARGET#http://}"

{
  echo '#!/bin/sh'
  echo 'HOST_HDR="$1"; ACCEPT="$2"'
  echo 'while IFS= read -r p; do'
  echo '  [ -z "$p" ] && continue'
  echo '  if [ -n "$ACCEPT" ]; then'
  echo "    curl -sS --compressed -o /dev/null -H \"Host: \$HOST_HDR\" -H \"Accept: \$ACCEPT\" \"http://$TARGET_BASE\$p\""
  echo '  else'
  echo "    curl -sS --compressed -o /dev/null -H \"Host: \$HOST_HDR\" \"http://$TARGET_BASE\$p\""
  echo '  fi'
  echo 'done < /p.txt'
} > /tmp/.edge_driver.sh

# Status-collecting variant, used once up front to report HIT/MISS per path.
{
  echo '#!/bin/sh'
  echo 'HOST_HDR="$1"; ACCEPT="$2"'
  echo 'while IFS= read -r p; do'
  echo '  [ -z "$p" ] && continue'
  echo "  curl -sS --compressed -D - -o /dev/null -H \"Host: \$HOST_HDR\" -H \"Accept: \$ACCEPT\" \"http://$TARGET_BASE\$p\" \\"
  echo '    | tr -d "\r" | awk "BEGIN{IGNORECASE=1}/^x-edge-cache:/{print \$2; exit}"'
  echo 'done < /p.txt'
} > /tmp/.edge_status.sh

remote "cat > /tmp/edge_driver.sh && chmod +x /tmp/edge_driver.sh" < /tmp/.edge_driver.sh
remote "cat > /tmp/edge_status.sh && chmod +x /tmp/edge_status.sh" < /tmp/.edge_status.sh

# Paths are passed via a file to avoid quoting/ARG_MAX issues.
printf '%s\n' "${PATHS[@]}" > /tmp/.edge_paths
remote "cat > /tmp/edge_paths" < /tmp/.edge_paths

run_round() { # $1 = driver path on the VPS
  remote "docker run --rm --network $NET \
    -v $1:/d.sh:ro -v /tmp/edge_paths:/p.txt:ro $CURL_IMAGE \
    sh /d.sh \"$HOST_HDR\" \"$ACCEPT\""
}

# ---- warm ------------------------------------------------------------------
if [ "$WARM" -gt 0 ]; then
  run_round /tmp/edge_driver.sh >/dev/null 2>&1
fi

# ---- status snapshot (informational) ---------------------------------------
STATUSES=$(run_round /tmp/edge_status.sh 2>/dev/null | tr -d '\r')
HITS=$(echo "$STATUSES" | grep -c '^HIT$' || true)
MISS=$(echo "$STATUSES" | grep -c '^MISS$' || true)
BYP=$(echo "$STATUSES" | grep -c '^BYPASS$' || true)
echo "edge statuses: HIT=$HITS MISS=$MISS BYPASS=$BYP (of ${#PATHS[@]})"
echo

# ---- idle rate -------------------------------------------------------------
I0=$(read_counters); T0=$(date +%s%N)
sleep 3
I1=$(read_counters); T1=$(date +%s%N)
IDLE_MS=$(( (T1 - T0) / 1000000 ))
IRX0=$(echo "$I0" | cut -d' ' -f1); ITX0=$(echo "$I0" | cut -d' ' -f2)
IRX1=$(echo "$I1" | cut -d' ' -f1); ITX1=$(echo "$I1" | cut -d' ' -f2)
IDLE_RX=$(( IRX1 - IRX0 )); IDLE_TX=$(( ITX1 - ITX0 ))
echo "idle over ${IDLE_MS}ms : rx=$IDLE_RX tx=$IDLE_TX bytes"
echo

# ---- rounds ----------------------------------------------------------------
RXTX_LIST=""
TXADJ_LIST=""
for r in $(seq 1 "$ROUNDS"); do
  B=$(read_counters); TB=$(date +%s%N)
  run_round /tmp/edge_driver.sh >/dev/null 2>&1
  A=$(read_counters); TA=$(date +%s%N)

  BRX=$(echo "$B" | cut -d' ' -f1); BTX=$(echo "$B" | cut -d' ' -f2)
  ARX=$(echo "$A" | cut -d' ' -f1); ATX=$(echo "$A" | cut -d' ' -f2)
  DRX=$(( ARX - BRX )); DTX=$(( ATX - BTX ))
  MS=$(( (TA - TB) / 1000000 ))

  # time-normalised idle subtraction
  ITX_EXP=$(( IDLE_TX * MS / (IDLE_MS > 0 ? IDLE_MS : 1) ))
  IRX_EXP=$(( IDLE_RX * MS / (IDLE_MS > 0 ? IDLE_MS : 1) ))
  TXADJ=$(( DTX - ITX_EXP )); [ "$TXADJ" -lt 0 ] && TXADJ=0
  RXADJ=$(( DRX - IRX_EXP )); [ "$RXADJ" -lt 0 ] && RXADJ=0

  RXTX_LIST="$RXTX_LIST $DRX/$DTX"
  TXADJ_LIST="$TXADJ_LIST $TXADJ"
  printf "round %s: %5sms  raw rx=%9s tx=%9s   idle-corrected rx=%8s tx=%8s\n" \
    "$r" "$MS" "$DRX" "$DTX" "$RXADJ" "$TXADJ"
done

median() { sort -n | awk '{a[NR]=$1} END{ if(NR==0){print 0} else if(NR%2){print a[(NR+1)/2]} else {print int((a[NR/2]+a[NR/2+1])/2)} }'; }
MED_TX=$(printf '%s\n' $TXADJ_LIST | median)
MED_TX_RAW=$(printf '%s\n' $RXTX_LIST | tr ' ' '\n' | cut -d/ -f2 | median)

echo
echo "PER PAGEVIEW (${#PATHS[@]} requests), idle-corrected:"
echo "    median origin EGRESS (caddy tx) : $MED_TX bytes/pageview"
echo "    (raw, uncorrected, for reference): $MED_TX_RAW bytes/pageview"
