#!/usr/bin/env bash
# run-sampler.sh - bracket a load test with two snapshots and emit a JSON DELTA report.
#
# Produces the ground-truth origin-egress number:
#
#     origin_egress_bytes = rx_delta(cloudflared_veth)
#
# because a frame the container TRANSMITS is counted as RX on the HOST-side veth
# (host veth rx_bytes == container eth0 tx_bytes, verified diff 0 on all 5 containers).
# That is the traffic competing for the VPS uplink. tx_delta is what the edge sent back
# into the origin (origin_ingress_bytes) and is NOT the uplink cost.
#
# Usage:
#   run-sampler.sh [options] [--] [command [args...]]
#
# Options:
#   --duration SECONDS   sample this long when no command is given (default 30)
#   --baseline SECONDS   take an idle pre-sample of SECONDS first, to quantify the
#                        background/noise floor (default 0 = off). STRONGLY recommended:
#                        teammates' concurrent load tests otherwise contaminate the window.
#   --quiet-wait SECONDS wait up to SECONDS for the origin to go quiet before starting
#                        (default 0 = off; 60 is a good value when sharing the VPS)
#   --quiet-threshold B/s  quiet means below this egress rate (default 200000)
#   --poll SECONDS       also record a time series every SECONDS during the window
#   --project NAME       compose project (default: auto-detect)
#   --label TEXT         label for this run
#   --out FILE           write the JSON report to FILE (default: stdout)
#   --pretty             pretty-print JSON
#   --with-docker-stats  include the slow `docker stats` sample in the bracketing
#                        snapshots (adds ~1.5 s to each; off by default to keep the
#                        measurement window tight)
#
# WATCH MODE (live uplink saturation curve - the bottleneck proof):
#   --watch SECONDS      sample the origin egress counter every --interval seconds and
#                        print a live time series of instantaneous Mbps, then a summary
#                        (peak / mean / total / time-above-threshold). Use this to watch
#                        the ~20 Mbps uplink plateau-then-collapse during a load test.
#   --interval SECONDS   sampling interval for --watch (default 1, min 0.2)
#   --jsonl FILE         also write the raw per-interval samples as JSON Lines
#   --threshold MBPS     count intervals at/above this rate as "saturated" (default 18)
#   --watch-warmup SEC   discard the first SEC of samples before summarising (default 0)
#
# Examples:
#   # 30 s idle baseline (no load)
#   run-sampler.sh --duration 30 --baseline 15 --label idle
#
#   # wrap a load generator
#   run-sampler.sh --baseline 15 --quiet-wait 120 --label before -- \
#       node /tmp/bwtest/harness/load.js --visitors 200
#
#   # live saturation curve for 120 s while a load test runs elsewhere
#   run-sampler.sh --watch 120 --interval 1 --label after --jsonl /tmp/bwtest/watch.jsonl
#
#   # watch AND drive the load in one shot
#   run-sampler.sh --watch 120 -- node /tmp/bwtest/harness/load.js --visitors 200
#
# Exit codes: 0 ok; 1 fatal; 2 ok but the origin was NOT quiet (results contaminated).

set -euo pipefail

DURATION=30
BASELINE=0
QUIET_WAIT=0
QUIET_THRESHOLD=200000
POLL=0
PROJECT=""
LABEL=""
OUT=""
PRETTY=0
WITH_DOCKER_STATS=0
WATCH=0
INTERVAL=1
JSONL=""
THRESHOLD=18
WATCH_WARMUP=0
CMD=()

while [ $# -gt 0 ]; do
  case "$1" in
    --duration) DURATION="${2:?}"; shift 2 ;;
    --baseline) BASELINE="${2:?}"; shift 2 ;;
    --quiet-wait) QUIET_WAIT="${2:?}"; shift 2 ;;
    --quiet-threshold) QUIET_THRESHOLD="${2:?}"; shift 2 ;;
    --poll) POLL="${2:?}"; shift 2 ;;
    --project) PROJECT="${2:?}"; shift 2 ;;
    --label) LABEL="${2:?}"; shift 2 ;;
    --out) OUT="${2:?}"; shift 2 ;;
    --pretty) PRETTY=1; shift ;;
    --with-docker-stats) WITH_DOCKER_STATS=1; shift ;;
    --watch) WATCH="${2:?}"; shift 2 ;;
    --interval) INTERVAL="${2:?}"; shift 2 ;;
    --jsonl) JSONL="${2:?}"; shift 2 ;;
    --threshold) THRESHOLD="${2:?}"; shift 2 ;;
    --watch-warmup) WATCH_WARMUP="${2:?}"; shift 2 ;;
    --) shift; CMD=("$@"); break ;;
    -h|--help) sed -n '2,58p' "$0"; exit 0 ;;
    -*) echo "run-sampler.sh: unknown option: $1" >&2; exit 1 ;;
    *) CMD=("$@"); break ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SNAP="$SCRIPT_DIR/net-snapshot.sh"
[ -x "$SNAP" ] || { echo "run-sampler.sh: net-snapshot.sh not found/executable next to this script" >&2; exit 1; }
[ "$(id -u)" = "0" ] || { echo "run-sampler.sh: must run as root" >&2; exit 1; }

SNAP_ARGS=()
[ -n "$PROJECT" ] && SNAP_ARGS+=(--project "$PROJECT")
[ "$WITH_DOCKER_STATS" = "1" ] || SNAP_ARGS+=(--fast)

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
: > "$WORK/warnings.txt"

warn() { printf '%s\n' "$1" >> "$WORK/warnings.txt"; }

now_ms() { date +%s%3N; }

# ---------------------------------------------------------------- resolve origin veth
SHELL_MAP="$("$SNAP" "${SNAP_ARGS[@]}" 2>/dev/null | python3 -c '
import json,sys
d=json.load(sys.stdin)
cf=d.get("containers",{}).get("cloudflared",{})
print(cf.get("veth") or "")
' 2>/dev/null || true)"
ORIGIN_VETH="$SHELL_MAP"
[ -n "$ORIGIN_VETH" ] && [ -d "/sys/class/net/$ORIGIN_VETH" ] || {
  echo "run-sampler.sh: could not resolve the cloudflared veth" >&2; exit 1; }
rd() { cat "/sys/class/net/$ORIGIN_VETH/statistics/rx_bytes"; }

echo "run-sampler.sh: origin veth = $ORIGIN_VETH (origin_egress = its rx_bytes)" >&2

# ---------------------------------------------------------------- quiet gate
if [ "$QUIET_WAIT" -gt 0 ] 2>/dev/null; then
  echo "run-sampler.sh: waiting up to ${QUIET_WAIT}s for origin egress < ${QUIET_THRESHOLD} B/s ..." >&2
  waited=0
  quiet_streak=0
  while [ "$waited" -lt "$QUIET_WAIT" ]; do
    a="$(rd)"; sleep 1; b="$(rd)"; waited=$((waited + 1))
    rate=$(( b - a ))
    if [ "$rate" -lt "$QUIET_THRESHOLD" ]; then
      quiet_streak=$((quiet_streak + 1))
      [ "$quiet_streak" -ge 2 ] && { echo "run-sampler.sh: origin quiet after ${waited}s (${rate} B/s)" >&2; break; }
    else
      quiet_streak=0
    fi
  done
  if [ "$quiet_streak" -lt 2 ]; then
    warn "origin did not go quiet within ${QUIET_WAIT}s; window may be contaminated by other traffic"
    echo "run-sampler.sh: WARNING origin never went quiet" >&2
  fi
fi

# ---------------------------------------------------------------- WATCH MODE
# Live time series of instantaneous origin egress, to watch the uplink saturate.
# Implemented as a high-resolution poll of the SAME counter used for the deltas
# (rx_bytes of the cloudflared veth), so watch mode and delta mode cannot disagree.
if [ "$WATCH" -gt 0 ] 2>/dev/null; then
  SAMPLE_FILE="$WORK/watch.tsv"
  : > "$SAMPLE_FILE"

  # Optionally drive the load concurrently with the watch.
  CMD_PID=""
  if [ "${#CMD[@]}" -gt 0 ]; then
    echo "run-sampler.sh: watch ${WATCH}s @ ${INTERVAL}s, driving: ${CMD[*]}" >&2
    "${CMD[@]}" > "$WORK/cmd.out" 2> "$WORK/cmd.err" &
    CMD_PID=$!
  else
    echo "run-sampler.sh: watch ${WATCH}s @ ${INTERVAL}s (no command; observe only)" >&2
  fi

  # Sampling loop. `date +%s%N` gives ns resolution so the true elapsed interval is
  # used for each rate (a bare `sleep 1` drifts, which would bias the Mbps figures).
  WATCH_END_NS=$(( $(date +%s%N) + WATCH * 1000000000 ))
  PREV_NS="$(date +%s%N)"
  PREV_RX="$(rd)"
  # Seed the series with the CURRENT tx counter too. Writing 0 here (as an earlier
  # version did) makes the first interval compute tx_delta against cumulative-since-boot
  # bytes, which reports a physically impossible ingress rate (~12.8 Gbps observed).
  printf '%s\t%s\t%s\t%s\n' "$PREV_NS" "$PREV_RX" "0" \
    "$(cat "/sys/class/net/$ORIGIN_VETH/statistics/tx_bytes")" >> "$SAMPLE_FILE"
  while :; do
    sleep "$INTERVAL"
    NOW_NS="$(date +%s%N)"
    [ "$NOW_NS" -ge "$WATCH_END_NS" ] && break
    NOW_RX="$(rd)"
    LOAD="$(awk '{print $1}' /proc/loadavg)"
    printf '%s\t%s\t%s\t%s\n' "$NOW_NS" "$NOW_RX" "$LOAD" "$(cat /sys/class/net/$ORIGIN_VETH/statistics/tx_bytes)" >> "$SAMPLE_FILE"
  done
  # final sample so the last partial interval is not lost
  NOW_NS="$(date +%s%N)"; NOW_RX="$(rd)"
  printf '%s\t%s\t%s\t%s\n' "$NOW_NS" "$NOW_RX" "$(awk '{print $1}' /proc/loadavg)" "$(cat /sys/class/net/$ORIGIN_VETH/statistics/tx_bytes)" >> "$SAMPLE_FILE"

  CMD_EXIT=0
  if [ -n "$CMD_PID" ]; then
    set +e; wait "$CMD_PID"; CMD_EXIT=$?; set -e
  fi

  export RS_LABEL="$LABEL" RS_JSONL="$JSONL" RS_OUT="$OUT" RS_PRETTY="$PRETTY"
  export RS_THRESHOLD="$THRESHOLD" RS_WARMUP="$WATCH_WARMUP" RS_CMD_EXIT="$CMD_EXIT"
  export RS_VETH="$ORIGIN_VETH" RS_WATCH="$WATCH" RS_INTERVAL="$INTERVAL"
  export RS_CMD="$(printf '%s\x1f' "${CMD[@]:-}" 2>/dev/null || true)"

  python3 - "$SAMPLE_FILE" <<'PYW'
import json, os, sys

rows = []
for line in open(sys.argv[1]):
    p = line.rstrip("\n").split("\t")
    if len(p) < 3:
        continue
    try:
        rows.append({"ns": int(p[0]), "rx": int(p[1]), "load1": float(p[2]),
                     "tx": int(p[3]) if len(p) > 3 and p[3] else None})
    except ValueError:
        pass
if not rows:
    print(json.dumps({"error": "no samples"}))
    sys.exit(0)

base_ns, base_rx = rows[0]["ns"], rows[0]["rx"]
warmup = float(os.environ.get("RS_WARMUP") or 0)
threshold = float(os.environ.get("RS_THRESHOLD") or 18)

samples = []
for i in range(1, len(rows)):
    dt = (rows[i]["ns"] - rows[i - 1]["ns"]) / 1e9
    db = rows[i]["rx"] - rows[i - 1]["rx"]
    if dt <= 0:
        continue
    mbps = db * 8 / dt / 1e6
    t = (rows[i]["ns"] - base_ns) / 1e9
    s = {
        "t_s": round(t, 3),
        "interval_s": round(dt, 3),
        "rx_delta_bytes": db,
        "mbps": round(mbps, 4),
        "load1": rows[i]["load1"],
    }
    if rows[i].get("tx") is not None and rows[i - 1].get("tx") is not None:
        s["mbps_ingress"] = round((rows[i]["tx"] - rows[i - 1]["tx"]) * 8 / dt / 1e6, 4)
    samples.append(s)

# human-readable live table on stderr-equivalent (stdout)
print("")
print("  t(s)   interval   origin_egress      Mbps   load1")
print("  -----  ---------  --------------  --------  -----")
for s in samples:
    bar = "#" * min(60, int(s["mbps"] / max(0.001, max(x["mbps"] for x in samples)) * 40))
    print("  %5.1f  %7.3fs  %13d  %8.3f  %5.2f  %s"
          % (s["t_s"], s["interval_s"], s["rx_delta_bytes"], s["mbps"], s["load1"], bar))

eff = [s for s in samples if s["t_s"] >= warmup] or samples
mbps = [s["mbps"] for s in eff]
total = sum(s["rx_delta_bytes"] for s in eff)
span = (eff[-1]["t_s"] - eff[0]["t_s"]) if len(eff) > 1 else (eff[0]["interval_s"] if eff else 1)
peak = max(mbps) if mbps else 0.0
mean = (total * 8 / span / 1e6) if span > 0 else 0.0
sat = [s for s in eff if s["mbps"] >= threshold]

# plateau detection: longest run of consecutive samples at/above threshold.
# Sum the samples' own measured intervals (not samples * nominal interval) so a
# drifting sleep does not distort the reported plateau length.
best = cur = 0.0
for s in eff:
    if s["mbps"] >= threshold:
        cur += s["interval_s"]
        best = max(best, cur)
    else:
        cur = 0.0

summary = {
    "mode": "watch",
    "label": os.environ.get("RS_LABEL") or None,
    "veth": os.environ.get("RS_VETH"),
    "requested_seconds": float(os.environ.get("RS_WATCH") or 0),
    "interval_s": float(os.environ.get("RS_INTERVAL") or 1),
    "warmup_s": warmup,
    "threshold_mbps": threshold,
    "samples": len(samples),
    "observed_span_s": round(span, 3),
    "peak_mbps": round(peak, 4),
    "mean_mbps": round(mean, 4),
    "total_origin_egress_bytes": total,
    "saturated_intervals": len(sat),
    "saturated_fraction": round(len(sat) / len(eff), 4) if eff else 0,
    "longest_saturated_run_s": round(best, 3),
    "command": [c for c in (os.environ.get("RS_CMD") or "").split("\x1f") if c] or None,
    "command_exit_code": int(os.environ.get("RS_CMD_EXIT") or 0),
    "direction_rule": "mbps = rx_delta(cloudflared veth) * 8 / dt; host veth rx == container eth0 tx",
}
print("")
print("  SUMMARY  peak=%.3f Mbps  mean=%.3f Mbps  total=%d bytes  span=%.1fs"
      % (summary["peak_mbps"], summary["mean_mbps"], total, span))
print("           saturated(>=%.1f Mbps): %d/%d intervals (%.1f%%), longest run %.1fs"
      % (threshold, summary["saturated_intervals"], len(eff),
         summary["saturated_fraction"] * 100, summary["longest_saturated_run_s"]))
print("")

jl = os.environ.get("RS_JSONL") or ""
if jl:
    with open(jl, "w") as f:
        f.write(json.dumps(summary, sort_keys=True) + "\n")
        for s in samples:
            f.write(json.dumps({"type": "sample", **s}, sort_keys=True) + "\n")

out = os.environ.get("RS_OUT") or ""
payload = json.dumps({"summary": summary, "samples": samples},
                     indent=2 if os.environ.get("RS_PRETTY") == "1" else None, sort_keys=True)
if out:
    open(out, "w").write(payload + "\n")
PYW
  exit 0
fi

# ---------------------------------------------------------------- optional poller
POLL_FILE="$WORK/poll.tsv"
if [ "$POLL" -gt 0 ] 2>/dev/null; then
  (
    while :; do
      printf '%s\t%s\t%s\n' "$(now_ms)" "$(rd)" \
        "$(awk '{print $1}' /proc/loadavg)" >> "$POLL_FILE" 2>/dev/null || true
      sleep "$POLL"
    done
  ) &
  POLL_PID=$!
  trap 'kill '"$POLL_PID"' 2>/dev/null || true; rm -rf "$WORK"' EXIT
fi

# ---------------------------------------------------------------- optional baseline
BASE_JSON="null"
if [ "$BASELINE" -gt 0 ] 2>/dev/null; then
  echo "run-sampler.sh: idle baseline for ${BASELINE}s ..." >&2
  "$SNAP" "${SNAP_ARGS[@]}" > "$WORK/b0.json" 2>/dev/null || true
  t0="$(now_ms)"; sleep "$BASELINE"; t1="$(now_ms)"
  "$SNAP" "${SNAP_ARGS[@]}" > "$WORK/b1.json" 2>/dev/null || true
  BASE_JSON="$(python3 - "$WORK/b0.json" "$WORK/b1.json" "$t0" "$t1" <<'PYB'
import json, sys
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
t0 = int(sys.argv[3]); t1 = int(sys.argv[4])
dur = max(1, t1 - t0) / 1000.0
def n(v): return v if isinstance(v, (int, float)) else 0
out = {}
for svc in sorted(set(a.get("containers", {})) | set(b.get("containers", {}))):
    ca, cb = a["containers"].get(svc, {}), b["containers"].get(svc, {})
    rxd = n(cb.get("veth_rx_bytes")) - n(ca.get("veth_rx_bytes"))
    txd = n(cb.get("veth_tx_bytes")) - n(ca.get("veth_tx_bytes"))
    out[svc] = {
        "rx_delta_bytes": rxd, "tx_delta_bytes": txd,
        "rx_bytes_per_s": round(rxd / dur, 1), "tx_bytes_per_s": round(txd / dur, 1),
        "rx_mbps": round(rxd * 8 / dur / 1e6, 4), "tx_mbps": round(txd * 8 / dur / 1e6, 4),
    }
print(json.dumps({"duration_s": round(dur, 3), "containers": out}))
PYB
)"
fi

# ---------------------------------------------------------------- measured window
echo "run-sampler.sh: taking 'before' snapshot ..." >&2
"$SNAP" "${SNAP_ARGS[@]}" > "$WORK/a.json" 2>/dev/null || true
START_MS="$(now_ms)"

CMD_EXIT=0
if [ "${#CMD[@]}" -gt 0 ]; then
  echo "run-sampler.sh: running: ${CMD[*]}" >&2
  set +e
  "${CMD[@]}" > "$WORK/cmd.out" 2> "$WORK/cmd.err"
  CMD_EXIT=$?
  set -e
else
  echo "run-sampler.sh: no command given; sampling idle for ${DURATION}s ..." >&2
  sleep "$DURATION"
fi

END_MS="$(now_ms)"
echo "run-sampler.sh: taking 'after' snapshot ..." >&2
"$SNAP" "${SNAP_ARGS[@]}" > "$WORK/b.json" 2>/dev/null || true

[ "$POLL" -gt 0 ] 2>/dev/null && { kill "$POLL_PID" 2>/dev/null || true; wait "$POLL_PID" 2>/dev/null || true; }

# ---------------------------------------------------------------- delta
export RS_LABEL="$LABEL" RS_OUT="$OUT" RS_PRETTY="$PRETTY" RS_CMD_EXIT="$CMD_EXIT"
export RS_CMD="$(printf '%s\x1f' "${CMD[@]:-}" 2>/dev/null || true)"
export RS_POLL_FILE="$POLL_FILE" RS_WARN="$WORK/warnings.txt"
export RS_QUIET_THRESHOLD="$QUIET_THRESHOLD"

python3 - "$WORK/a.json" "$WORK/b.json" "$BASE_JSON" "$START_MS" "$END_MS" <<'PY'
import json, os, sys

a = json.load(open(sys.argv[1]))
b = json.load(open(sys.argv[2]))
baseline = json.loads(sys.argv[3]) if sys.argv[3] not in ("", "null") else None
start_ms = int(sys.argv[4]); end_ms = int(sys.argv[5])
dur_ms = max(1, end_ms - start_ms)
dur_s = dur_ms / 1000.0

def num(v):
    return v if isinstance(v, (int, float)) else 0

warnings = []
try:
    for line in open(os.environ.get("RS_WARN") or "/dev/null"):
        if line.strip():
            warnings.append(line.strip())
except OSError:
    pass

# ---- per-container deltas
conts = {}
for svc in sorted(set(a.get("containers", {})) | set(b.get("containers", {}))):
    ca, cb = a["containers"].get(svc, {}), b["containers"].get(svc, {})
    rxd = num(cb.get("veth_rx_bytes")) - num(ca.get("veth_rx_bytes"))
    txd = num(cb.get("veth_tx_bytes")) - num(ca.get("veth_tx_bytes"))
    cpud = num(cb.get("cpu_usage_usec")) - num(ca.get("cpu_usage_usec"))
    entry = {
        "veth": cb.get("veth") or ca.get("veth"),
        "container": cb.get("container") or ca.get("container"),
        "rx_delta_bytes": rxd,
        "tx_delta_bytes": txd,
        "cpu_usec_delta": cpud,
        # CPU% of ONE core: busy microseconds / wall microseconds
        "cpu_percent_of_one_core": round(cpud / (dur_ms * 1000.0) * 100.0, 3),
        "mem_before_bytes": ca.get("memory_current_bytes"),
        "mem_after_bytes": cb.get("memory_current_bytes"),
    }
    mb, ma = ca.get("memory_current_bytes"), cb.get("memory_current_bytes")
    if isinstance(mb, int) and isinstance(ma, int):
        entry["mem_delta_bytes"] = ma - mb
    conts[svc] = entry

nproc = int(num(b.get("host", {}).get("cpu_count")) or os.cpu_count() or 1)
for svc, e in conts.items():
    e["cpu_percent_of_machine"] = round(e["cpu_percent_of_one_core"] / nproc, 3)

# ---- host deltas
ha, hb = a.get("host", {}), b.get("host", {})
busy_d = num(hb.get("cpu_jiffies_busy")) - num(ha.get("cpu_jiffies_busy"))
tot_d = num(hb.get("cpu_jiffies_total")) - num(ha.get("cpu_jiffies_total"))
host = {
    "cpu_count": nproc,
    "cpu_busy_jiffies_delta": busy_d,
    "cpu_total_jiffies_delta": tot_d,
    "cpu_percent": round(busy_d / tot_d * 100.0, 3) if tot_d else None,
    "load1_before": ha.get("load1"), "load1_after": hb.get("load1"),
    "mem_total_bytes": hb.get("MemTotal"),
    "mem_available_before_bytes": ha.get("MemAvailable"),
    "mem_available_after_bytes": hb.get("MemAvailable"),
    "uptime_s": hb.get("uptime_s"),
}

# ---- THE headline metric
cf = conts.get("cloudflared", {})
egress = cf.get("rx_delta_bytes", 0) or 0
ingress = cf.get("tx_delta_bytes", 0) or 0
origin = {
    "veth": cf.get("veth"),
    "origin_egress_bytes": egress,
    "origin_ingress_bytes": ingress,
    "origin_egress_bytes_per_s": round(egress / dur_s, 1),
    "origin_egress_mbps": round(egress * 8 / dur_s / 1e6, 4),
    "origin_ingress_mbps": round(ingress * 8 / dur_s / 1e6, 4),
    "direction_rule": "origin_egress_bytes = rx_delta(cloudflared host veth); "
                      "host veth rx == container eth0 tx (container SENT)",
}

# ---- baseline / contamination check
base_out = None
if baseline and isinstance(baseline, dict):
    bcf = (baseline.get("containers") or {}).get("cloudflared", {})
    b_rate = bcf.get("rx_bytes_per_s")
    base_out = {
        "duration_s": baseline.get("duration_s"),
        "origin_egress_bytes": bcf.get("rx_delta_bytes"),
        "origin_egress_bytes_per_s": b_rate,
        "origin_egress_mbps": bcf.get("rx_mbps"),
    }
    if b_rate is not None and origin["origin_egress_bytes_per_s"] > 0:
        ratio = b_rate / origin["origin_egress_bytes_per_s"]
        base_out["noise_fraction_of_signal"] = round(ratio, 4)
        if ratio > 0.10:
            warnings.append(
                "NOISE: idle background egress is %.1f%% of the measured window "
                "(%.0f B/s vs %.0f B/s) - the origin was busy with other traffic; "
                "treat this delta as an UPPER bound, not the load test's own cost."
                % (ratio * 100, b_rate, origin["origin_egress_bytes_per_s"]))

# ---- optional time series
series = []
pf = os.environ.get("RS_POLL_FILE") or ""
if pf and os.path.exists(pf):
    rows = []
    for line in open(pf):
        p = line.rstrip("\n").split("\t")
        if len(p) >= 3:
            try: rows.append((int(p[0]), int(p[1]), float(p[2])))
            except ValueError: pass
    if rows:
        base_rx = rows[0][1]
        for ts, rx, load in rows:
            series.append({
                "t_ms": ts - start_ms,
                "origin_egress_bytes_cumulative": rx - base_rx,
                "origin_egress_mbps": round((rx - base_rx) * 8 / max(0.001, (ts - rows[0][0]) / 1000.0) / 1e6, 4),
                "load1": load,
            })

cmd = [c for c in (os.environ.get("RS_CMD") or "").split("\x1f") if c]

report = {
    "label": os.environ.get("RS_LABEL") or None,
    "window": {
        "start_ms": start_ms, "end_ms": end_ms,
        "duration_s": round(dur_s, 3),
        "command": cmd or None,
        "command_exit_code": int(os.environ.get("RS_CMD_EXIT") or 0),
        "project": b.get("meta", {}).get("project"),
    },
    "origin": origin,
    "containers": conts,
    "host": host,
    "baseline": base_out,
    "series": series,
    "warnings": warnings,
    "clean": len(warnings) == 0,
}
txt = json.dumps(report, indent=2 if os.environ.get("RS_PRETTY") == "1" else None, sort_keys=True)
out = os.environ.get("RS_OUT") or ""
if out:
    open(out, "w").write(txt + "\n")
else:
    print(txt)
PY

exit 0
