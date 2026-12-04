#!/usr/bin/env bash
# net-snapshot.sh - emit ONE JSON object describing the current network + resource state.
#
# COUNTER DIRECTION (read this before using the numbers):
#   host veth rx_bytes == container eth0 tx_bytes  (bytes the container SENT)
#   host veth tx_bytes == container eth0 rx_bytes  (bytes the container RECEIVED)
#   Verified: the two agree exactly (diff 0) for all five containers on this host.
#
#   => For the Cloudflare Tunnel origin, the bytes pushed toward Cloudflare's edge
#      (the traffic competing for the VPS uplink) are the cloudflared veth **rx** bytes.
#      The cloudflared veth **tx** bytes are what the edge sent back into the origin.
#      Do NOT use tx for origin egress.
#
# WHY CGROUP, NOT `docker stats`, FOR THE DELTAS:
#   cgroup v2 cpu.stat usage_usec and memory.current are exact instantaneous counters,
#   so two snapshots can be differenced into a true interval CPU/memory cost.
#   `docker stats --no-stream` is a sampled percentage (it takes ~1.5 s and reads a
#   pre-computed rate), so it is informational only and is NOT used for delta math.
#   It is still included by default for human inspection; use --fast to skip it when
#   bracketting a load test (keeps the window tight).
#
# Usage:
#   net-snapshot.sh [--project NAME] [--fast] [--docker-stats] [--pretty]
#
# Exit codes: 0 ok, 1 fatal, 2 ok but the container->veth map had gaps.

set -euo pipefail

PROJECT=""
FAST=0
PRETTY=0
DOCKER_STATS=1

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="${2:-}"; shift 2 ;;
    --project=*) PROJECT="${1#*=}"; shift ;;
    --fast) FAST=1; shift ;;
    --docker-stats) DOCKER_STATS=1; shift ;;
    --no-docker-stats) DOCKER_STATS=0; shift ;;
    --pretty) PRETTY=1; shift ;;
    -h|--help) sed -n '2,32p' "$0"; exit 0 ;;
    *) echo "net-snapshot.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
done
[ "$FAST" = "1" ] && DOCKER_STATS=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ "$(id -u)" = "0" ] || { echo "net-snapshot.sh: must run as root" >&2; exit 1; }

# ---------------------------------------------------------------- container map
MAP_ARGS=()
[ -n "$PROJECT" ] && MAP_ARGS+=(--project "$PROJECT")
MAP_OUT="$("$SCRIPT_DIR/veth-map.sh" "${MAP_ARGS[@]}" --shell 2>/dev/null)" && MAP_RC=0 || MAP_RC=$?

declare -A SVC_VETH=() SVC_CONT=()
while IFS='=' read -r k v; do
  [ -n "${k:-}" ] || continue
  # veth-map.sh --shell emits UPPERCASE keys (API_VETH, CLOUDFLARED_VETH, ...).
  # Normalise to the lowercase compose service name used everywhere else.
  k="$(printf '%s' "$k" | tr '[:upper:]' '[:lower:]')"
  case "$k" in
    *_veth) SVC_VETH["${k%_veth}"]="$v" ;;
    *_container) SVC_CONT["${k%_container}"]="$v" ;;
  esac
done <<< "$MAP_OUT"

if [ -z "$PROJECT" ]; then
  PROJECT="$(docker ps --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null \
    | grep -v '^$' | sort | uniq -c | sort -rn | awk 'NR==1{print $2}')"
fi

# ---------------------------------------------------------------- collect (TSV)
# Emit: TYPE <TAB> KEY <TAB> FIELD <TAB> VALUE
TMP="$(mktemp)"; trap 'rm -f "$TMP"' EXIT
exec 3>>"$TMP"

emit() { printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" >&3; }

TS_MS="$(date +%s%3N)"
TS_ISO="$(date -u +%Y-%m-%dT%H:%M:%S.%3NZ)"
emit meta - ts_epoch_ms "$TS_MS"
emit meta - ts_iso "$TS_ISO"
emit meta - project "$PROJECT"

# ---- host cpu: /proc/stat (jiffies). Fields after "cpu": user nice system idle
#      iowait irq softirq steal guest guest_nice
read -r _c u n s i w irq sirq st _g _gn < /proc/stat
TOT=$((u + n + s + i + w + irq + sirq + st))
IDLE=$((i + w))
emit host - cpu_jiffies_total "$TOT"
emit host - cpu_jiffies_idle "$IDLE"
emit host - cpu_jiffies_busy "$((TOT - IDLE))"
emit host - cpu_count "$(nproc)"

# per-cpu
while read -r line; do
  case "$line" in
    cpu[0-9]*) set -- $line
      cn="$1"
      tt=0; for v in "$2" "$3" "$4" "$5" "$6" "$7" "$8" "$9"; do tt=$((tt + v)); done
      emit percpu "$cn" jiffies_total "$tt"
      emit percpu "$cn" jiffies_idle "$(( $5 + $6 ))"
      ;;
  esac
done < /proc/stat

# ---- load
read -r l1 l5 l15 running _ < /proc/loadavg
emit host - load1 "$l1"
emit host - load5 "$l5"
emit host - load15 "$l15"
emit host - procs_running "${running%%/*}"
emit host - procs_total "${running##*/}"

# ---- memory: /proc/meminfo (kB -> bytes)
# NOTE: emit the meminfo name as the FIELD (key stays "-"), so each metric lands as
# its own host.<Name> entry rather than all colliding on a single "bytes" field.
while read -r k v unit; do
  k="${k%:}"
  case "$k" in
    MemTotal|MemFree|MemAvailable|Buffers|Cached|SwapTotal|SwapFree|Dirty|Writeback)
      emit host - "$k" "$((v * 1024))" ;;
  esac
done < /proc/meminfo

emit host - uptime_s "$(cut -d' ' -f1 /proc/uptime)"

# ---- interfaces: every host veth (byte + packet counters)
for d in /sys/class/net/veth*; do
  [ -d "$d" ] || continue
  ifc="$(basename "$d")"
  for st in rx_bytes tx_bytes rx_packets tx_packets rx_errors tx_errors rx_dropped tx_dropped; do
    [ -r "$d/statistics/$st" ] && emit iface "$ifc" "$st" "$(cat "$d/statistics/$st")"
  done
done

# ---- physical uplink too, for cross-checking the tunnel
for ifc in eth0; do
  [ -d "/sys/class/net/$ifc" ] || continue
  for st in rx_bytes tx_bytes rx_packets tx_packets; do
    [ -r "/sys/class/net/$ifc/statistics/$st" ] \
      && emit iface "$ifc" "$st" "$(cat "/sys/class/net/$ifc/statistics/$st")"
  done
done

# ---- per-container cgroup v2 (exact) + docker stats (informational)
for svc in $(printf '%s\n' "${!SVC_VETH[@]}" | sort); do
  cont="${SVC_CONT[$svc]:-}"
  veth="${SVC_VETH[$svc]}"
  emit cont "$svc" veth "$veth"
  [ -n "$cont" ] && emit cont "$svc" container "$cont"
  [ -n "$veth" ] && emit cont "$svc" veth_rx_bytes "$(cat /sys/class/net/$veth/statistics/rx_bytes 2>/dev/null || echo 0)"
  [ -n "$veth" ] && emit cont "$svc" veth_tx_bytes "$(cat /sys/class/net/$veth/statistics/tx_bytes 2>/dev/null || echo 0)"

  pid="$(docker inspect -f '{{.State.Pid}}' "$cont" 2>/dev/null || echo 0)"
  [ -n "$pid" ] && [ "$pid" != "0" ] && emit cont "$svc" pid "$pid"

  cg=""
  if [ -n "$pid" ] && [ "$pid" != "0" ] && [ -r "/proc/$pid/cgroup" ]; then
    cg="$(awk -F: '/^0::/{print $3}' "/proc/$pid/cgroup" 2>/dev/null || true)"
  fi
  if [ -n "$cg" ] && [ -d "/sys/fs/cgroup$cg" ]; then
    emit cont "$svc" cgroup "/sys/fs/cgroup$cg"
    us="$(awk '/^usage_usec/{print $2}' "/sys/fs/cgroup$cg/cpu.stat" 2>/dev/null || echo '')"
    [ -n "$us" ] && emit cont "$svc" cpu_usage_usec "$us"
    mc="$(cat "/sys/fs/cgroup$cg/memory.current" 2>/dev/null || echo '')"
    [ -n "$mc" ] && emit cont "$svc" memory_current_bytes "$mc"
    pc="$(cat "/sys/fs/cgroup$cg/pids.current" 2>/dev/null || echo '')"
    [ -n "$pc" ] && emit cont "$svc" pids_current "$pc"
  fi
done

exec 3>&-

# ---- docker stats (informational, sampled - never used for delta math)
DS_JSON="{}"
if [ "$DOCKER_STATS" = "1" ] && [ -n "$PROJECT" ]; then
  DS_JSON="$(docker stats --no-stream --format '{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.MemPerc}}|{{.NetIO}}|{{.BlockIO}}' 2>/dev/null \
    | python3 -c '
import json,sys
out={}
for line in sys.stdin:
    line=line.strip()
    if not line or "|" not in line: continue
    p=line.split("|")
    if len(p)<6: continue
    out[p[0]]={"cpu_percent":p[1],"mem_usage":p[2],"mem_percent":p[3],"net_io":p[4],"block_io":p[5]}
print(json.dumps(out))' 2>/dev/null || echo '{}')"
fi

# ---------------------------------------------------------------- serialize
export SNAP_TSV="$TMP" SNAP_PRETTY="$PRETTY" SNAP_DS="$DS_JSON" SNAP_MAPRC="$MAP_RC"
python3 - <<'PY'
import json, os, collections

pretty = os.environ.get("SNAP_PRETTY") == "1"
ds = json.loads(os.environ.get("SNAP_DS") or "{}")

host, percpu, ifaces, conts, meta = {}, {}, {}, {}, {}
for line in open(os.environ["SNAP_TSV"]):
    parts = line.rstrip("\n").split("\t")
    if len(parts) != 4:
        continue
    typ, key, field, val = parts
    def num(v):
        try: return int(v)
        except ValueError: return v
    if typ == "meta": meta[field] = num(val)
    elif typ == "host": host[field] = num(val)
    elif typ == "percpu": percpu.setdefault(key, {})[field] = num(val)
    elif typ == "iface": ifaces.setdefault(key, {})[field] = num(val)
    elif typ == "cont": conts.setdefault(key, {})[field] = num(val)

# host cpu percent over the machine's lifetime (informational)
busy = host.get("cpu_jiffies_busy"); tot = host.get("cpu_jiffies_total")
if isinstance(busy, int) and isinstance(tot, int) and tot:
    host["cpu_busy_percent_since_boot"] = round(busy / tot * 100, 3)

# derived origin-egress view (direction-corrected)
cf = conts.get("cloudflared", {})
derived = {
    "origin_egress_veth": cf.get("veth"),
    "origin_egress_counter": "rx_bytes",
    "origin_egress_bytes_cumulative": cf.get("veth_rx_bytes"),
    "origin_ingress_bytes_cumulative": cf.get("veth_tx_bytes"),
    "rule": "host veth rx_bytes == container eth0 tx_bytes (container SENT -> toward CF edge)",
}

doc = {
    "meta": meta,
    "host": host,
    "percpu": percpu,
    "interfaces": ifaces,
    "containers": conts,
    "derived": derived,
    "docker_stats_informational": ds,
    "map_rc": int(os.environ.get("SNAP_MAPRC") or 0),
}
print(json.dumps(doc, indent=2 if pretty else None, sort_keys=True))
PY

exit "$MAP_RC"
