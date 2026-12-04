#!/usr/bin/env bash
# ============================================================================
# run-edge.sh — start/stop/status/purge the emulated Cloudflare edge cache.
#
# Task-3 deliverable. Lives in scripts/bandwidth-test/edge/ and writes ONLY
# inside that directory (plus a throwaway container and its volume on the VPS).
#
# It does NOT touch the production stack. It never starts, stops, restarts,
# reconfigures or removes genbi-jatim-api-1 / -web-1 / -db-1 / -caddy-1 /
# -cloudflared-1, and it never edits the Caddyfile or the Cloudflare dashboard.
# It only ADDS one container ("edge-emulator") on the existing private network,
# in front of the production Caddy, and removes it again on `stop`.
#
# Usage
#   ./run-edge.sh start  [--image-mode safe|accept|url|off] [--port N]
#   ./run-edge.sh stop
#   ./run-edge.sh status
#   ./run-edge.sh purge
#   ./run-edge.sh test   [--image-mode ...]     # start, audit, stop
#
#   ./run-edge.sh audit  [--origin URL]         # audit whatever is running
#
# --image-mode selects how /_next/image is cached, so the A/B delta can be
# isolated (this is the whole point of question (b)):
#   safe   URL + normalized negotiated format  -> recommended, no format mixing
#   accept URL + raw Accept header             -> always correct, more entries
#   url    URL only                            -> UNSAFE: reproduces format poisoning
#   off    not cached                          -> reproduces today's behaviour
#
# Requires: ssh key auth to the VPS, docker + nginx:stable + curlimages/curl on
# the VPS, and node >= 20 on the VPS for the in-container audit.
# ============================================================================

set -euo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_genbijatim}"
VPS="${VPS:-root@43.156.68.148}"
NETWORK="${NETWORK:-genbi-jatim_private}"
CONTAINER="${CONTAINER:-edge-emulator}"
SITE_DOMAIN="${SITE_DOMAIN:-genbijatim.codebyreno.my.id}"
ORIGIN="${ORIGIN:-caddy:80}"
PORT="${PORT:-18081}"
STATUS_PORT="${STATUS_PORT:-18082}"
NGINX_IMAGE="${NGINX_IMAGE:-nginx:stable}"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:8.11.1}"

IMAGE_MODE="safe"
# HTML_MODE defaults to `off` because that is what rules.md recommends, so the
# default emulator configuration IS the recommended ruleset.
HTML_MODE="off"

# TTLs. These mirror the ORIGIN's own Cache-Control so the emulator does not
# silently invent a different freshness policy than production.
HTML_TTL="${HTML_TTL:-60s}"        # origin sends s-maxage=60
STATIC_TTL="${STATIC_TTL:-365d}"   # origin sends max-age=31536000, immutable
IMAGE_TTL="${IMAGE_TTL:-4h}"       # origin sends max-age=14400, must-revalidate
UPLOADS_TTL="${UPLOADS_TTL:-24h}"  # origin sends max-age=86400
# /assets/* and /favicon.ico: the origin sends `max-age=0`, yet Cloudflare still
# caches them and reports EXPIRED/REVALIDATED. Cloudflare's Browser Cache TTL
# defaults to 4h and overrides any lower origin value, and the Free-plan minimum
# Edge Cache TTL is 2h. nginx has no such override, so it is applied explicitly
# for that one location to avoid understating the AFTER result.
ASSET_TTL="${ASSET_TTL:-2h}"
DEFAULT_TTL="${DEFAULT_TTL:-120m}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$SCRIPT_DIR/edge-cache/edge.conf.template"
RENDERED="$SCRIPT_DIR/edge-cache/edge.conf"

die() { echo "run-edge: $*" >&2; exit 1; }
say() { echo "[edge] $*"; }

ssh_vps() { ssh -i "$SSH_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$VPS" "$@"; }

# ---------------------------------------------------------------------------
# Render the nginx config locally, then copy it to the VPS.
# ---------------------------------------------------------------------------
render_conf() {
  [ -f "$TEMPLATE" ] || die "template not found: $TEMPLATE"

  local image_key image_block image_vary image_extra html_block html_extra
  # IMPORTANT — why Vary is ALWAYS ignored for /_next/image:
  #
  # nginx and Cloudflare disagree about `Vary`. nginx folds the listed request
  # headers into the cache key; Cloudflare does NOT, unless Vary handling is
  # explicitly configured in a Cache Rule. This was MEASURED on the live zone:
  # /uploads/news/*.webp sends `Vary: Origin`, yet alternating two different
  # Origin values produced normal HITs with no per-Origin split.
  #
  # To emulate a Cloudflare Cache Rule faithfully, the cache key must therefore
  # be EXACTLY what the rule configures and nothing more. `proxy_ignore_headers
  # Vary` removes nginx's extra key material. Without it the emulator would look
  # safe in every mode, because nginx would silently rescue the unsafe key by
  # appending `Accept` itself.
  image_vary="proxy_ignore_headers Vary;"

  case "$IMAGE_MODE" in
    safe)
      # SAFE: key on the URL plus the format the origin will actually pick.
      # Two visitors asking for different formats get different cache entries,
      # so a WebP body can never be handed to a JPEG-only client.
      image_key='edge:image:${edge_img_variant}:$http_accept_encoding$request_uri'
      image_block="proxy_cache edge;"
      image_extra=""
      ;;
    accept)
      # SAFEST, most conservative: key on the raw Accept header. Never wrong,
      # but creates more cache entries than necessary (one per distinct Accept
      # string) and therefore a lower hit ratio.
      image_key='edge:image:accept:$http_accept:$http_accept_encoding$request_uri'
      image_block="proxy_cache edge;"
      image_extra=""
      ;;
    url)
      # DELIBERATELY UNSAFE. Reproduces what a naive "cache /_next/image by
      # URL" Cache Rule would do, to demonstrate the format-poisoning bug.
      image_key='edge:image:url:$http_accept_encoding$request_uri'
      image_block="proxy_cache edge;"
      image_extra=""
      ;;
    off)
      # Not cached at all: reproduces the current Cloudflare behaviour, where
      # /_next/image is DYNAMIC and every request reaches the origin.
      image_key='edge:image:off$request_uri'
      image_block="proxy_cache off;"
      image_extra=""
      ;;
    *) die "unknown --image-mode '$IMAGE_MODE' (safe|accept|url|off)" ;;
  esac

  # HTML: nginx ignores s-maxage, so proxy_cache_valid governs. `must-revalidate`
  # and `no-store` from the origin are still honoured by nginx itself.
  case "$HTML_MODE" in
    off)
      # DEFAULT — the RECOMMENDED ruleset. rules.md section 3 advises leaving
      # HTML on Cloudflare's default behaviour, so the emulator must NOT cache
      # it here either, or the published AFTER number would describe a ruleset
      # we are not recommending.
      html_block="proxy_cache off;"
      ;;
    cache)
      # Optimistic variant, kept for the record. `proxy_no_cache` /
      # `proxy_cache_bypass` make the RSC-header requests (and non-GET) bypass.
      # NOTE: must stay a SINGLE line of `\n`-escaped text — this value is
      # substituted through `sed`, and a literal newline would terminate the
      # `s|...|...|` expression ("unterminated `s' command").
      html_block="proxy_cache edge;\n        proxy_cache_key \"edge:html:\$http_accept_encoding\$request_uri\";\n        proxy_cache_valid 200 $HTML_TTL;\n        proxy_no_cache \$edge_html_bypass;\n        proxy_cache_bypass \$edge_html_bypass;"
      ;;
    *) die "unknown --html-mode '$HTML_MODE' (cache|off)" ;;
  esac
  html_extra=""

  sed \
    -e "s|__LISTEN_PORT__|$PORT|g" \
    -e "s|__STATUS_PORT__|$STATUS_PORT|g" \
    -e "s|__SITE_DOMAIN__|$SITE_DOMAIN|g" \
    -e "s|__ORIGIN__|$ORIGIN|g" \
    -e "s|__DEFAULT_TTL__|$DEFAULT_TTL|g" \
    -e "s|__STATIC_TTL__|$STATIC_TTL|g" \
    -e "s|__IMAGE_TTL__|$IMAGE_TTL|g" \
    -e "s|__UPLOADS_TTL__|$UPLOADS_TTL|g" \
    -e "s|__HTML_TTL__|$HTML_TTL|g" \
    -e "s|__ASSET_TTL__|$ASSET_TTL|g" \
    -e "s|__IMAGE_KEY__|$image_key|g" \
    -e "s|__IMAGE_BLOCK__|$image_block|g" \
    -e "s|__IMAGE_VARY__|$image_vary|g" \
    -e "s|__IMAGE_EXTRA__|$image_extra|g" \
    -e "s|__HTML_BLOCK__|$html_block|g" \
    -e "s|__HTML_EXTRA__|$html_extra|g" \
    "$TEMPLATE" > "$RENDERED"

  # Fail loudly rather than shipping a config with an unreplaced placeholder.
  if grep -q '__[A-Z_]*__' "$RENDERED"; then
    echo "--- unreplaced placeholders in rendered config ---" >&2
    grep -n '__[A-Z_]*__' "$RENDERED" >&2
    die "rendering left placeholders behind"
  fi

  say "rendered $RENDERED (image-mode=$IMAGE_MODE html-mode=$HTML_MODE port=$PORT)"
}

# ---------------------------------------------------------------------------
# Validate the config with nginx itself before we try to run it.
# ---------------------------------------------------------------------------
validate_conf() {
  say "validating config with nginx -t ..."
  ssh_vps "cat > /tmp/edge.conf" < "$RENDERED"
  # The validation container must join the private network, otherwise nginx
  # cannot resolve the upstream name (`caddy`) and fails with
  # "host not found in upstream".
  ssh_vps "docker run --rm --network $NETWORK \
    -v /tmp/edge.conf:/etc/nginx/conf.d/default.conf:ro \
    $NGINX_IMAGE nginx -t" \
    || die "nginx rejected the rendered config"
  say "config is valid"
}

cmd_start() {
  render_conf
  validate_conf

  ssh_vps "docker rm -f $CONTAINER >/dev/null 2>&1 || true"

  say "starting $CONTAINER on $NETWORK ($PORT -> $ORIGIN) ..."
  ssh_vps "docker run -d \
    --name $CONTAINER \
    --network $NETWORK \
    --restart unless-stopped \
    -p 127.0.0.1:$PORT:$PORT \
    -p 127.0.0.1:$STATUS_PORT:$STATUS_PORT \
    -v /tmp/edge.conf:/etc/nginx/conf.d/default.conf:ro \
    $NGINX_IMAGE" >/dev/null

  # Wait for it to actually answer, so a caller never audits a dead emulator.
  local i
  for i in $(seq 1 30); do
    if ssh_vps "docker exec $CONTAINER curl -fsS -o /dev/null http://127.0.0.1:$PORT/edge-stats" 2>/dev/null \
       || ssh_vps "docker run --rm --network $NETWORK $CURL_IMAGE -fsS -o /dev/null http://$CONTAINER:$PORT/edge-stats" 2>/dev/null; then
      say "up: http://127.0.0.1:$PORT  (image-mode=$IMAGE_MODE html-mode=$HTML_MODE)"
      return 0
    fi
    sleep 1
  done

  echo "--- container logs ---" >&2
  ssh_vps "docker logs --tail 40 $CONTAINER" >&2 || true
  die "emulator did not become ready within 30s"
}

cmd_stop() {
  say "removing $CONTAINER ..."
  ssh_vps "docker rm -f $CONTAINER >/dev/null 2>&1 || true"
  ssh_vps "rm -f /tmp/edge.conf"
  say "stopped. production stack untouched:"
  ssh_vps "docker ps --format '{{.Names}}\t{{.Status}}' | grep '^genbi-jatim-' || true"
}

cmd_status() {
  echo "=== emulator container ==="
  ssh_vps "docker ps -a --filter name=^/$CONTAINER\$ --format '{{.Names}}\t{{.Status}}\t{{.Ports}}'" || true
  echo
  echo "=== edge cache counters (stub_status) ==="
  # The status server listens on the container's loopback, so it is only
  # reachable from inside the container.
  ssh_vps "docker exec $CONTAINER curl -sS http://127.0.0.1:$STATUS_PORT/stats" 2>/dev/null \
    || echo "(emulator not running)"
  echo
  echo "=== production stack (must be untouched) ==="
  ssh_vps "docker ps --format '{{.Names}}\t{{.Status}}' | grep '^genbi-jatim-' || true"
}

# Purge = drop the cache volume and restart, so every asset is cold again.
# A "purge" is what makes the next audit a genuine cold-start measurement.
cmd_purge() {
  say "purging cache (recreating $CONTAINER) ..."
  local mode="$IMAGE_MODE"
  cmd_stop
  IMAGE_MODE="$mode" cmd_start
}

cmd_audit() {
  local origin="${1:-http://127.0.0.1:$PORT}"
  say "auditing $origin ..."
  # The audit runs ON the VPS (node 20 is present there) and is piped back.
  ssh_vps "cat > /tmp/cf-audit.mjs" < "$SCRIPT_DIR/cf-audit.mjs"
  ssh_vps "cd /tmp && node cf-audit.mjs --origin '$origin' --json /tmp/edge-audit.json" \
    || die "audit failed"
  scp -i "$SSH_KEY" -o BatchMode=yes "$VPS:/tmp/edge-audit.json" \
    "$SCRIPT_DIR/edge-audit-after.json" >/dev/null 2>&1 || true
  say "wrote $SCRIPT_DIR/edge-audit-after.json"
}

cmd_test() {
  cmd_start
  # Warm the cache the way a returning visitor would, then audit.
  say "warming ..."
  ssh_vps "docker run --rm --network $NETWORK $CURL_IMAGE -sS -o /dev/null -H 'Host: $SITE_DOMAIN' http://$CONTAINER:$PORT/ || true"
  cmd_audit "http://127.0.0.1:$PORT"
}

usage() {
  sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

# ---------------------------------------------------------------------------
# Argument parsing: global flags may appear before or after the subcommand.
# ---------------------------------------------------------------------------
CMD=""
POSITIONAL=()
while [ $# -gt 0 ]; do
  case "$1" in
    start|stop|status|purge|test|audit) CMD="$1"; shift ;;
    --image-mode) IMAGE_MODE="$2"; shift 2 ;;
    --html-mode) HTML_MODE="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --status-port) STATUS_PORT="$2"; shift 2 ;;
    --origin) ORIGIN="$2"; shift 2 ;;
    -h|--help) usage ;;
    *) POSITIONAL+=("$1"); shift ;;
  esac
done

[ -n "$CMD" ] || usage

case "$CMD" in
  start)  cmd_start ;;
  stop)   cmd_stop ;;
  status) cmd_status ;;
  purge)  cmd_purge ;;
  audit)  cmd_audit "${POSITIONAL[0]:-http://127.0.0.1:$PORT}" ;;
  test)   cmd_test ;;
esac
