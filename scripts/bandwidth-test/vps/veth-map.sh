#!/usr/bin/env bash
# veth-map.sh - derive the container -> host-veth mapping for a Docker Compose project.
#
# WHY THIS MATTERS (counter direction):
#   A veth pair is (host-side vethN) <-> (container eth0). A frame the CONTAINER
#   TRANSMITS is counted as RX on the HOST-side veth. Therefore, from the host:
#
#       host veth rx_bytes  ==  container eth0 tx_bytes   (bytes the container SENT)
#       host veth tx_bytes  ==  container eth0 rx_bytes   (bytes the container RECEIVED)
#
#   Verified on this host: for all five containers the difference is exactly 0
#   (host veth rx_bytes vs container eth0 tx_bytes read via /proc/<pid>/net/dev).
#   So for the Cloudflare Tunnel origin, the bytes pushed toward the edge - i.e. the
#   traffic competing for the VPS uplink - are the cloudflared veth **rx** bytes.
#
# RESOLUTION METHOD (works on distroless images):
#   cloudflared ships neither `sh` nor `cat`, so `docker exec <c> cat ...` cannot work
#   for it. `nsenter -t <pid> -n cat /sys/class/net/eth0/iflink` is broken on this host
#   (reports 2 for every container). What DOES work for every container is:
#
#       nsenter -t <pid> -n ip -o link show eth0   ->   "5011: eth0@if5012: ..."
#
#   The "@if5012" is the PEER ifindex; match it against /sys/class/net/veth*/ifindex.
#
# FALLBACK: if a peer ifindex cannot be read, the container is assigned by elimination
# (the remaining host veth not claimed by any other container). This is only a fallback;
# the primary method above resolves cloudflared directly.
#
# Usage:
#   veth-map.sh [--project NAME] [--json|--table|--shell]
#
# Exit codes: 0 ok, 1 unusable (no project / not root), 2 resolved with gaps.

set -euo pipefail

PROJECT=""
FORMAT="table"

while [ $# -gt 0 ]; do
  case "$1" in
    --project) PROJECT="${2:-}"; shift 2 ;;
    --project=*) PROJECT="${1#*=}"; shift ;;
    --json) FORMAT="json"; shift ;;
    --table) FORMAT="table"; shift ;;
    --shell) FORMAT="shell"; shift ;;
    -h|--help) sed -n '2,40p' "$0"; exit 0 ;;
    *) echo "veth-map.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
done

[ "$(id -u)" = "0" ] || { echo "veth-map.sh: must run as root (nsenter needs CAP_SYS_ADMIN)" >&2; exit 1; }
command -v docker >/dev/null || { echo "veth-map.sh: docker not found" >&2; exit 1; }

# ---------------------------------------------------------------- project detection
# Auto-detect the compose project: the most common non-empty compose-project label
# among running containers. Teammate/tooling containers (e.g. a bare `docker run`
# edge emulator) carry no compose label and are therefore never selected.
detect_project() {
  docker ps --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null \
    | grep -v '^$' | sort | uniq -c | sort -rn | awk 'NR==1{print $2}'
}

[ -n "$PROJECT" ] || PROJECT="$(detect_project || true)"
[ -n "$PROJECT" ] || { echo "veth-map.sh: could not detect a compose project; pass --project" >&2; exit 1; }

# ---------------------------------------------------------------- resolution helpers
peer_ifindex_for_pid() {
  local pid="$1"
  nsenter -t "$pid" -n ip -o link show eth0 2>/dev/null \
    | sed -n 's/.*eth0@if\([0-9][0-9]*\):.*/\1/p' | head -1
}

veth_for_ifindex() {
  local want="$1" f
  for f in /sys/class/net/veth*/ifindex; do
    [ -r "$f" ] || continue
    if [ "$(cat "$f" 2>/dev/null)" = "$want" ]; then
      basename "$(dirname "$f")"
      return 0
    fi
  done
  return 1
}

# All host-side veth interfaces, sorted.
all_host_veths() {
  local d
  for d in /sys/class/net/veth*; do
    [ -d "$d" ] || continue
    basename "$d"
  done | sort
}

# ---------------------------------------------------------------- build the map
IDS="$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" 2>/dev/null || true)"
[ -n "$IDS" ] || { echo "veth-map.sh: no running containers for project '$PROJECT'" >&2; exit 1; }

# service<TAB>name<TAB>pid
ROWS="$(docker inspect -f \
  '{{index .Config.Labels "com.docker.compose.service"}}{{"\t"}}{{.Name}}{{"\t"}}{{.State.Pid}}' \
  $IDS 2>/dev/null | sed 's/^\t*//' | sort)"

CLAIMED=""
MAPPED=""
UNRESOLVED=""

while IFS=$'\t' read -r svc name pid; do
  [ -n "${svc:-}" ] || continue
  name="${name#/}"
  veth=""
  method=""
  if [ -n "${pid:-}" ] && [ "$pid" != "0" ]; then
    peer="$(peer_ifindex_for_pid "$pid" || true)"
    if [ -n "$peer" ]; then
      if veth="$(veth_for_ifindex "$peer" 2>/dev/null)"; then
        method="nsenter-peer-ifindex"
      else
        veth=""
      fi
    fi
  fi
  if [ -n "$veth" ]; then
    CLAIMED="$CLAIMED $veth"
    MAPPED="${MAPPED}${svc}	${name}	${pid}	${veth}	${method}
"
  else
    UNRESOLVED="${UNRESOLVED}${svc}	${name}	${pid}	
"
  fi
done <<< "$ROWS"

# Fallback: assign leftovers by elimination.
if [ -n "$UNRESOLVED" ]; then
  REMAIN=""
  for v in $(all_host_veths); do
    case " $CLAIMED " in *" $v "*) ;; *) REMAIN="$REMAIN $v" ;; esac
  done
  N_REMAIN=$(echo $REMAIN | wc -w)
  N_UNRES=$(printf '%s' "$UNRESOLVED" | grep -c . || true)
  if [ "$N_REMAIN" = "1" ] && [ "$N_UNRES" = "1" ]; then
    svc="$(printf '%s' "$UNRESOLVED" | cut -f1)"
    name="$(printf '%s' "$UNRESOLVED" | cut -f2)"
    pid="$(printf '%s' "$UNRESOLVED" | cut -f3)"
    veth="$(echo $REMAIN | tr -d ' ')"
    MAPPED="${MAPPED}${svc}	${name}	${pid}	${veth}	elimination
"
    CLAIMED="$CLAIMED $veth"
    UNRESOLVED=""
  fi
fi

# ---------------------------------------------------------------- emit
case "$FORMAT" in
  table)
    printf '%-14s %-28s %10s %-12s %s\n' SERVICE CONTAINER PID VETH METHOD
    printf '%s' "$MAPPED" | while IFS=$'\t' read -r svc name pid veth method; do
      [ -n "${svc:-}" ] || continue
      printf '%-14s %-28s %10s %-12s %s\n' "$svc" "$name" "$pid" "$veth" "$method"
    done
    if [ -n "$UNRESOLVED" ]; then
      printf '%s' "$UNRESOLVED" | while IFS=$'\t' read -r svc name pid _; do
        [ -n "${svc:-}" ] || continue
        printf '%-14s %-28s %10s %-12s %s\n' "$svc" "$name" "$pid" "-" "UNRESOLVED"
      done
    fi
    ;;
  shell)
    printf '%s' "$MAPPED" | while IFS=$'\t' read -r svc name pid veth method; do
      [ -n "${svc:-}" ] || continue
      u="$(printf '%s' "$svc" | tr '[:lower:]-' '[:upper:]_')"
      printf '%s_VETH=%s\n' "$u" "$veth"
      printf '%s_CONTAINER=%s\n' "$u" "$name"
    done
    ;;
  json)
    printf '%s' "$MAPPED" | python3 -c '
import json, sys, os
proj = sys.argv[1]
conts = {}
for line in sys.stdin.read().splitlines():
    if not line.strip():
        continue
    parts = line.split("\t")
    if len(parts) < 4:
        continue
    svc, name, pid, veth = parts[0], parts[1], parts[2], parts[3]
    method = parts[4] if len(parts) > 4 else ""
    conts[svc] = {
        "service": svc,
        "container": name,
        "pid": int(pid) if pid.isdigit() else None,
        "veth": veth,
        "method": method,
    }
veths = []
for d in sorted(os.listdir("/sys/class/net")):
    if d.startswith("veth"):
        veths.append(d)
print(json.dumps({
    "project": proj,
    "containers": conts,
    "all_veths": veths,
    "note": "host veth rx_bytes == container eth0 tx_bytes (bytes the container SENT)",
}, indent=2, sort_keys=True))
' "$PROJECT"
    ;;
esac

if [ -n "$UNRESOLVED" ]; then
  exit 2
fi
exit 0
