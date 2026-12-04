#!/usr/bin/env bash
# validate.sh - prove the origin-egress instrument is correct, and calibrate the
# wire/payload overhead constant.
#
# WHAT THIS PROVES
#   We fetch a KNOWN byte count through the real origin path (public Cloudflare URL,
#   cache-busted so the edge must go to origin) and compare the payload the client
#   received against the cloudflared veth RX delta.
#
#   The veth counter itself is EXACT - it is a kernel interface counter, not an
#   estimate. What the comparison measures is the WIRE OVERHEAD: QUIC/tunnel framing
#   plus HTTP headers, which make wire bytes exceed payload bytes by a small constant
#   factor (~4.8% on this host).
#
#   So a result of about +5% is a PASS, not a failure: it is the expected physical
#   overhead, and it is the calibration factor to apply when converting a client-side
#   payload total into an origin-uplink estimate.
#
# A cache buster is REQUIRED. Without one, Cloudflare serves a HIT and the origin
# sees only a few KB of revalidation, which looks like a broken instrument.
#
# WHY PER-FETCH, NOT ONE AGGREGATE DELTA
#   The VPS is SHARED with other agents' load tests, whose bursts start and stop
#   unpredictably. A single before/after aggregate cannot distinguish a clean run from
#   a contaminated one: one mid-window burst inflates the total while the surrounding
#   idle probes still look quiet (observed: an aggregate of +13.6% when every
#   individual fetch measured 4.8%).
#   So each fetch is measured on its own. A fetch's own delta is a clean sample unless
#   background traffic lands inside that ~0.5 s window, in which case it shows up as an
#   outlier. The reported statistic is the MEDIAN per-fetch overhead, which is robust
#   to a minority of contaminated samples.
#
# Usage:
#   validate.sh [--fetches N] [--url URL] [--expect-overhead PCT] [--tolerance PCT]
#               [--project NAME] [--linearity] [--max-attempts N]
#
# Exit codes: 0 pass, 1 fatal, 2 measured but outside the expected band.

set -euo pipefail

N=10
URL="https://genbijatim.codebyreno.my.id/uploads/home/2c86e48e-33d4-4adf-bbfb-f8011404677d.webp"
EXPECT_OVERHEAD=4.85     # percent; measured constant on this host
TOLERANCE=2.5            # percent band around EXPECT_OVERHEAD
PROJECT=""
LINEARITY=0
MAX_ATTEMPTS="${MAX_ATTEMPTS:-6}"
NOISE_LIMIT="${NOISE_LIMIT:-30000}"    # B/s; above this the window is considered busy

while [ $# -gt 0 ]; do
  case "$1" in
    --fetches) N="${2:?}"; shift 2 ;;
    --url) URL="${2:?}"; shift 2 ;;
    --expect-overhead) EXPECT_OVERHEAD="${2:?}"; shift 2 ;;
    --tolerance) TOLERANCE="${2:?}"; shift 2 ;;
    --project) PROJECT="${2:?}"; shift 2 ;;
    --linearity) LINEARITY=1; shift ;;
    --max-attempts) MAX_ATTEMPTS="${2:?}"; shift 2 ;;
    --noise-limit) NOISE_LIMIT="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,45p' "$0"; exit 0 ;;
    *) echo "validate.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = "0" ] || { echo "validate.sh: must run as root" >&2; exit 1; }

WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

MAP_ARGS=(); [ -n "$PROJECT" ] && MAP_ARGS+=(--project "$PROJECT")
VETH="$("$SCRIPT_DIR/veth-map.sh" "${MAP_ARGS[@]}" --shell 2>/dev/null \
  | sed -n 's/^CLOUDFLARED_VETH=//p')"
[ -n "$VETH" ] && [ -d "/sys/class/net/$VETH" ] || {
  echo "validate.sh: could not resolve the cloudflared veth" >&2; exit 1; }

echo "validate.sh: cloudflared veth = $VETH"
echo "validate.sh: origin_egress counter = rx_bytes (host veth rx == container eth0 tx)"
echo "validate.sh: target = $URL"
echo

rd() { cat "/sys/class/net/$VETH/statistics/rx_bytes"; }
rp() { cat "/sys/class/net/$VETH/statistics/rx_packets"; }

# ---------------------------------------------------------------- payload size
SIZE="$(curl -sS -o /dev/null -w '%{size_download}' "$URL?cb=size-probe-$$" 2>/dev/null || echo 0)"
[ "$SIZE" -gt 0 ] 2>/dev/null || { echo "validate.sh: could not fetch the asset (size 0)" >&2; exit 1; }
echo "validate.sh: single-fetch payload size = $SIZE bytes"

# ---------------------------------------------------------------- linearity sweep
if [ "$LINEARITY" = "1" ]; then
  echo
  printf '%4s %14s %14s %12s %9s\n' N payload wire overhead oh_pct
  for LN in 5 10 20; do
    x="$(rd)"; tot=0
    for i in $(seq 1 "$LN"); do
      sz="$(curl -sS -o /dev/null -w '%{size_download}' "$URL?cb=lin-$LN-$i-$$-$RANDOM")"
      tot=$(( tot + sz ))
    done
    y="$(rd)"; w=$(( y - x ))
    awk -v n="$LN" -v t="$tot" -v wv="$w" \
      'BEGIN{printf "%4d %14d %14d %12d %8.2f%%\n", n, t, wv, wv-t, (wv-t)/t*100}'
  done
  echo
fi

# ---------------------------------------------------------------- per-fetch measurement
measure_noise() {   # bytes/sec over N seconds
  local secs="$1" a b
  a="$(rd)"; sleep "$secs"; b="$(rd)"
  echo $(( (b - a) / secs ))
}

attempt=0
chosen=0
BEST="$WORK/best.tsv"; : > "$BEST"
BEST_META="$WORK/best.meta"

while [ "$attempt" -lt "$MAX_ATTEMPTS" ]; do
  attempt=$(( attempt + 1 ))
  echo
  echo "validate.sh: --- attempt $attempt/$MAX_ATTEMPTS ---"

  noise_before="$(measure_noise 5)"
  echo "validate.sh: idle egress BEFORE = ${noise_before} B/s"
  if [ "$noise_before" -gt "$NOISE_LIMIT" ] && [ "$attempt" -lt "$MAX_ATTEMPTS" ]; then
    echo "validate.sh: origin is busy (${noise_before} B/s > ${NOISE_LIMIT}); waiting 10s and retrying"
    sleep 10
    continue
  fi

  SERIES="$WORK/series.tsv"; : > "$SERIES"
  t0="$(date +%s%N)"
  for i in $(seq 1 "$N"); do
    x="$(rd)"; xp="$(rp)"; f0="$(date +%s%N)"
    sz="$(curl -sS -o /dev/null -w '%{size_download}' "$URL?cb=valid-$i-$$-$RANDOM")"
    f1="$(date +%s%N)"
    y="$(rd)"; yp="$(rp)"
    printf '%d\t%d\t%d\t%d\t%d\n' "$i" "$sz" "$(( y - x ))" "$(( yp - xp ))" "$(( (f1 - f0) / 1000000 ))" >> "$SERIES"
    printf '  fetch %2d/%d  payload=%s  origin_delta=%s  overhead=%s\n' "$i" "$N" "$sz" "$(( y - x ))" \
      "$(awk -v a="$(( y - x ))" -v b="$sz" 'BEGIN{printf "%+.2f%%", (a-b)/b*100}')"
  done
  t1="$(date +%s%N)"
  burst_s=$(awk -v a="$t0" -v b="$t1" 'BEGIN{printf "%.3f", (b-a)/1e9}')
  noise_after="$(measure_noise 5)"
  echo "validate.sh: idle egress AFTER  = ${noise_after} B/s"

  STATS="$(python3 - "$SERIES" "$EXPECT_OVERHEAD" "$TOLERANCE" <<'PY'
import sys
rows=[]
for line in open(sys.argv[1]):
    p=line.rstrip("\n").split("\t")
    if len(p)>=3:
        try: rows.append((int(p[0]),int(p[1]),int(p[2])))
        except ValueError: pass
xoh=float(sys.argv[2]); tol=float(sys.argv[3])
pcts=[(d-s)/s*100 for _,s,d in rows]
sp=sum(s for _,s,_ in rows); sw=sum(d for _,_,d in rows)
ok=sum(1 for v in pcts if xoh-tol<=v<=xoh+tol); out=len(pcts)-ok
sv=sorted(pcts)
def q(f):
    if not sv: return 0.0
    i=min(len(sv)-1,max(0,int(len(sv)*f)))
    return sv[i]
med = sv[len(sv)//2] if len(sv)%2 else (sv[len(sv)//2-1]+sv[len(sv)//2])/2
print("%d %d %.3f %.3f %.3f %d %d" % (ok,out,med,q(0.10),q(0.90),sp,sw))
PY
)"
  read -r n_ok n_out med p10 p90 sum_payload sum_wire <<< "$STATS"
  echo "validate.sh: burst ${burst_s}s; per-fetch overhead median=${med}% p10=${p10}% p90=${p90}%; in-band ${n_ok}/${N}, outliers ${n_out}"

  prev_out="$(sed -n 's/^out=//p' "$BEST_META" 2>/dev/null || echo '')"
  if [ -z "$prev_out" ] || [ "$n_out" -lt "$prev_out" ]; then
    cp "$SERIES" "$BEST"
    { echo "out=$n_out"; echo "ok=$n_ok"; echo "med=$med"; echo "p10=$p10"; echo "p90=$p90"
      echo "sum_payload=$sum_payload"; echo "sum_wire=$sum_wire"
      echo "noise_b=$noise_before"; echo "noise_a=$noise_after"; echo "burst_s=$burst_s"
    } > "$BEST_META"
  fi

  if [ "$n_out" = "0" ] && [ "$noise_before" -le "$NOISE_LIMIT" ] && [ "$noise_after" -le "$NOISE_LIMIT" ]; then
    echo "validate.sh: clean window - all $N per-fetch samples in band"
    chosen=1
    break
  fi
  [ "$attempt" -lt "$MAX_ATTEMPTS" ] && { echo "validate.sh: ${n_out} outlier sample(s); retrying for a cleaner window"; sleep 5; }
done

# shellcheck disable=SC1090
. "$BEST_META"

echo
echo "  ============================================================"
echo "  payload per fetch         : $SIZE"
echo "  fetches                   : $N"
echo "  measured payload total    : $sum_payload"
echo "  burst duration            : ${burst_s}s"
echo "  background BEFORE/AFTER   : ${noise_b} / ${noise_a} B/s"
echo "  MEASURED origin_egress    : $sum_wire   (sum of per-fetch cloudflared veth rx_bytes deltas)"
echo "  per-fetch samples in band : ${ok}/$N   (outliers: ${out})"
echo "  per-fetch overhead        : median ${med}%  p10 ${p10}%  p90 ${p90}%"
echo "  ============================================================"

python3 - "$sum_wire" "$sum_payload" "$med" "$p10" "$p90" "$EXPECT_OVERHEAD" "$TOLERANCE" "$out" <<'PY'
import sys
w,p,med,p10,p90,xoh,tol,out = (float(sys.argv[1]),float(sys.argv[2]),float(sys.argv[3]),
                               float(sys.argv[4]),float(sys.argv[5]),float(sys.argv[6]),
                               float(sys.argv[7]),int(sys.argv[8]))
agg=(w-p)/p*100
print("  aggregate error vs payload        : %+.2f%%" % agg)
print("  median per-fetch error vs payload : %+.2f%%  (p10 %+.2f%%, p90 %+.2f%%)" % (med,p10,p90))
print("  expected overhead                 : ~%.2f%% (QUIC/tunnel + HTTP framing)" % xoh)
print()
if xoh-tol <= med <= xoh+tol:
    print("  RESULT: PASS - per-fetch wire/payload overhead matches the measured constant.")
else:
    print("  RESULT: OUT OF BAND - investigate (contamination or wrong counter).")
if out>0:
    print("  NOTE: %d/%d sample(s) were outliers (background traffic landed inside them)." % (out,out+int(round(out/(1-out/10.0))) if out<10 else out))
    print("        The median is robust to these; the aggregate is not.")
print()
print("  INTERPRETATION: the kernel counter is exact; the gap vs payload IS the wire")
print("  overhead. To convert any client-side payload total to origin uplink bytes,")
print("  multiply by %.3f." % (1+xoh/100))
PY

[ "$chosen" = "1" ] || echo "  NOTE: never obtained a fully clean window; the median above is the best estimate."

awk -v m="$med" -v x="$EXPECT_OVERHEAD" -v t="$TOLERANCE" \
  'BEGIN{ exit (m>=x-t && m<=x+t) ? 0 : 2 }'
