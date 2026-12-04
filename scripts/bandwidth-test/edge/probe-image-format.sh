#!/usr/bin/env bash
# ============================================================================
# probe-image-format.sh — question (b) proof.
#
# Demonstrates that caching /_next/image under a URL-only cache key serves the
# WRONG image format to some visitors, and that the `safe` key does not.
#
# Runs the probes ON THE VPS, because the emulator only listens on the VPS's
# loopback / private docker network. Requires the emulator to be running
# (`run-edge.sh start --image-mode <mode>`).
#
# Usage: ./probe-image-format.sh [url-encoded-image-path]
# ============================================================================
set -uo pipefail
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519_genbijatim}"
VPS="${VPS:-root@43.156.68.148}"
PORT="${PORT:-18081}"
HOST_HDR="${HOST_HDR:-genbijatim.codebyreno.my.id}"
NET="${NET:-genbi-jatim_private}"
CURL_IMAGE="${CURL_IMAGE:-curlimages/curl:8.11.1}"
CONTAINER="${CONTAINER:-edge-emulator}"

IMG="${1:-/_next/image?url=https%3A%2F%2Fgenbijatim.codebyreno.my.id%2Fuploads%2Fhome%2F0eb3c158-6555-4af6-acc9-422bfe52a9f0.webp&w=640&q=75}"

WEBP_ACCEPT='image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
JPEG_ACCEPT='image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5'

# Remote probe helper. Written to the VPS once, then invoked with an Accept
# header. Emits one compact line per probe.
read -r -d '' REMOTE <<'REMOTE_EOF' || true
#!/bin/sh
# args: ACCEPT IMGPATH
ACC="$1"; IMGP="$2"
docker run --rm --network "$NET" "$CURL_IMAGE" \
  curl -sS -o /dev/null -D - --compressed \
  -H "Host: $HOST_HDR" -H "Accept: $ACC" \
  "http://$CONTAINER:$PORT$IMGP" 2>&1 \
| tr -d '\r' | awk 'BEGIN{IGNORECASE=1}
    /^HTTP\//{s=$2}
    /^x-edge-cache:/{c=$2}
    /^content-type:/{t=$2}
    /^content-length:/{l=$2}
    /^etag:/{e=$2}
    END{printf "HTTP %-3s  %-11s  %-11s  %7s bytes  etag=%s\n", s, t, c, l, substr(e,1,16)}'
REMOTE_EOF

ssh -i "$SSH_KEY" -o BatchMode=yes "$VPS" \
  "cat > /tmp/probe-img.sh && chmod +x /tmp/probe-img.sh" <<REMOTE_INNER
export NET='$NET' CURL_IMAGE='$CURL_IMAGE' CONTAINER='$CONTAINER'
export HOST_HDR='$HOST_HDR' PORT='$PORT'
$REMOTE
REMOTE_INNER

echo "URL: $IMG"
echo
echo "--- A: WebP-capable client (Chrome / Edge / Firefox) ---"
ssh -i "$SSH_KEY" -o BatchMode=yes "$VPS" "/tmp/probe-img.sh '$WEBP_ACCEPT' '$IMG'"
echo "--- B: JPEG-only client, SAME URL ---"
ssh -i "$SSH_KEY" -o BatchMode=yes "$VPS" "/tmp/probe-img.sh '$JPEG_ACCEPT' '$IMG'"
