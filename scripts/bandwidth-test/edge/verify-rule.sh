#!/usr/bin/env bash
# Verify the /_next/image Cache Rule, before and after installing it in Cloudflare.
#
# WHY THIS EXISTS: /_next/image content-negotiates on the Accept header, so the
# same URL legitimately returns image/webp OR image/jpeg. If a Cache Rule makes
# it cacheable WITHOUT the Vary setting configured, the first visitor's format
# is stored and served to everyone. This script is the control that catches that.
#
# Usage:
#   bash scripts/bandwidth-test/edge/verify-rule.sh
#   bash scripts/bandwidth-test/edge/verify-rule.sh --host https://example.com
#
# Exit code 0 = safe, 1 = POISONING DETECTED (roll the rule back).
set -u

HOST='https://genbijatim.codebyreno.my.id'
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="$2"; shift 2 ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
done

# An absolute url= is required; a relative one makes the optimizer 404.
U="$HOST/_next/image?url=$HOST%2Fuploads%2Fhome%2F0eb3c158-6555-4af6-acc9-422bfe52a9f0.webp&w=640&q=75"
WEBP='image/avif,image/webp,image/apng,image/svg+xml,*/*;q=0.8'
JPEG='image/jpeg,image/png,image/*,*/*;q=0.8'

header() { printf '%s' "$1" | grep -i "^$2:" | tr -d '\r' | awk '{print $2}'; }

probe() {
  local label="$1" accept="$2" i="$3" h status ctype cfcs
  h=$(MSYS_NO_PATHCONV=1 curl -sS -o /dev/null -D - -H "Accept: $accept" "$U" 2>&1)
  status=$(printf '%s' "$h" | grep -i '^HTTP/' | tr -d '\r' | awk '{print $2}')
  ctype=$(header "$h" 'content-type')
  cfcs=$(header "$h" 'cf-cache-status')
  # Table row goes to stderr so callers can capture only the content type.
  printf '%-6s run%s  %-4s | %-11s | %s\n' "$label" "$i" "$status" "$ctype" "$cfcs" >&2
  printf '%s' "$ctype"
}

echo "URL: ${U:0:100}..."
echo
echo "--- WebP-capable client (Accept prefers webp) x3 ---"
for i in 1 2 3; do probe webp "$WEBP" "$i" >/dev/null; done
echo
echo "--- JPEG-only client (Accept excludes webp) x3 ---"
JPEG_TYPES=''
for i in 1 2 3; do JPEG_TYPES="$JPEG_TYPES $(probe jpeg "$JPEG" "$i")"; done
echo

echo "--- Verdict ---"
case "$JPEG_TYPES" in
  *image/webp*)
    echo "FAIL: a JPEG-only client received image/webp. The rule is UNSAFE."
    echo "      Roll back now: delete the rule, then Purge Everything."
    exit 1 ;;
  *image/jpeg*)
    echo "PASS: the JPEG-only client received image/jpeg."
    echo "      Check the cf-cache-status column above: it should reach HIT"
    echo "      once the rule is live (DYNAMIC means the rule is not applied)."
    exit 0 ;;
  *)
    echo "INCONCLUSIVE: could not read Content-Type. Inspect the raw output above."
    exit 2 ;;
esac
