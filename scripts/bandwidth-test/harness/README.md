# Bandwidth load-test harness

Zero-dependency Node instruments for answering one question: **can a 2 vCPU / 2 GB /
~20 Mbps VPS serve hundreds of concurrent visitors, and how much does Cloudflare cache
help?**

Everything here runs on plain `node` (tested on Node v24.17.0). No npm packages.

| File | Purpose |
|------|---------|
| `extract-graph.mjs` | Fetch a page and emit a JSON "asset graph" of everything a desktop browser downloads |
| `harness.mjs` | Replay that graph with N concurrent simulated visitors |
| `wire.mjs` | Raw `node:http(s)` fetcher that counts **true on-the-wire bytes** (no auto-decompress) |
| `selftest.mjs` | Proves timeouts / 500s / 404s / connection errors are counted, not crashes |
| `verify-base.mjs` | Proves one graph replays correctly against a swapped `--base` |

## Quick start

```bash
# 1. capture the asset graph once, from whichever origin you trust
node scripts/bandwidth-test/harness/extract-graph.mjs \
  https://genbijatim.codebyreno.my.id/ 1920 \
  --wire --out graph.json

# 2. replay it against a target
node scripts/bandwidth-test/harness/harness.mjs \
  --graph graph.json --base https://genbijatim.codebyreno.my.id \
  --users 50 --duration 30 --wire --range-video --out before.json
```

`--wire` matters. Node's global `fetch` transparently gunzips/brotli-decodes, so its
`byteLength` is the **decoded** size. On this site the HTML is ~176 KB decoded but
~20 KB on the wire. For a test about a 20 Mbps uplink, decoded size is the wrong unit.
`--wire` uses `node:http(s)`, which does not auto-decompress, so the byte counts match a
browser's `Network.loadingFinished.encodedDataLength`.

## The three targets

The same `graph.json` works for all three — asset paths are stored relative
(`/_next/...`), so they re-resolve against whatever `--base` you pass. Nothing is
hard-coded to the production hostname. Verified by `verify-base.mjs`.

### 1. Live site (through Cloudflare)

```bash
node scripts/bandwidth-test/harness/harness.mjs \
  --graph graph.json \
  --base https://genbijatim.codebyreno.my.id \
  --users 50 --duration 30 --wire --range-video \
  --label live-cf --out results-live-cf.json
```

### 2. SSH-tunnelled origin (bypasses Cloudflare entirely)

Keep the tunnel in one terminal, run the test in another:

```bash
# terminal 1 — tunnel VPS:80 to local 18080
ssh -N -L 18080:127.0.0.1:80 <user>@<vps-host>

# terminal 2
node scripts/bandwidth-test/harness/harness.mjs \
  --graph graph.json \
  --base http://127.0.0.1:18080 \
  --users 50 --duration 30 --wire --range-video \
  --label origin-direct --out results-origin.json
```

Note that the tunnelled origin returns no `cf-cache-status` header, so that
distribution will collapse to `-`. That is expected and is itself the signal.

### 3. Local edge-cache emulator on the VPS

Point `--base` at the emulator's listener (owned by the `edge-cache` teammate,
`scripts/bandwidth-test/edge/run-edge.sh`, default `PORT=18081`):

```bash
node scripts/bandwidth-test/harness/harness.mjs \
  --graph graph.json \
  --base http://127.0.0.1:18081 \
  --users 50 --duration 30 --wire --range-video \
  --label edge-emulator --out results-edge.json
```

If the emulator runs on a different host or port, use that origin instead (`PORT` is
overridable in `run-edge.sh`). `--base` is a full origin (`scheme://host:port`), not
just a hostname. The emulator mirrors `cf-cache-status` in an `X-Edge-Cache` header
rather than `cf-cache-status`, so the `cf-cache-status` distribution will read `-`
against this target; use `cf-audit.mjs` in `scripts/bandwidth-test/edge/` for
HIT/MISS/EXPIRED accounting there.

### BEFORE vs AFTER

Use the same graph, same flags, same `--users`/`--duration`, and only change `--label`
and `--out`. The interesting deltas are `throughput_mbps`, `latency_ms.p95/p99`,
`pageviews.per_second`, and the `cf_cache_status_distribution` shift from
`DYNAMIC`/`MISS` toward `HIT`.

## extract-graph.mjs

```
node extract-graph.mjs <url> [viewportWidth] [options]
```

| Option | Default | Meaning |
|--------|---------|---------|
| `--out <file>` | stdout | write the graph JSON here |
| `--srcset-mode <m>` | `spec` | `spec` \| `nearest` \| `all` — see below |
| `--wire` | off | count raw compressed bytes instead of decoded |
| `--fonts <m>` | `preload` | `preload` counts only HTML-preloaded fonts; `all` counts every `@font-face` |
| `--eager-only` | off | skip `<img loading="lazy">` |
| `--no-css-scan` | off | don't fetch CSS to discover `url()` refs |
| `--concurrency <n>` | 6 | parallel asset fetches |
| `--timeout <ms>` | 20000 | per-request timeout |
| `--quiet` | off | suppress the human summary |

What it collects: `<script src>`, `<link href>` (stylesheet / preload font / preload
image / icon), `<link rel=preload as=image imageSrcSet>`, `<img src>`, `<img srcSet>`,
`<video src>` / `<video poster>`, `<source src>` / `<source srcSet>`, inline `<style>`
`url()`, and `url()` inside fetched CSS files. Third-party origins, `data:`, `blob:`,
`mailto:`, `tel:` and `javascript:` are skipped. Attribute matching is
**case-insensitive** because Next.js emits `srcSet` and `imageSrcSet`.

Output shape:

```jsonc
{
  "page_url": "...", "viewport": 1920, "srcset_mode": "spec", "wire_mode": true,
  "html_bytes": 20200, "html_transfer_bytes": 20200,
  "assets": [
    { "path": "/_next/static/chunks/x.js", "kind": "js", "status": 200,
      "bytes": 5584, "transfer_bytes": 5584, "cf_cache_status": "HIT",
      "cache_control": "...", "content_type": "application/javascript",
      "content_encoding": "gzip", "latency_ms": 41.2, "error": null }
  ],
  "assertions": { "all_paths_relative": true, "all_paths_start_with_slash": true,
                  "no_hostname_in_paths": true, "subresource_count": 54 },
  "malformed_paths": [],
  "totals": { "page_total_bytes": 3485463, "page_total_mb": 3.485,
              "subresource_count": 54, "distinct_photo_assets": 31,
              "by_kind": {}, "by_cf_cache_status": {}, "by_extension": {},
              "errors": 0, "non_200": 0 }
}
```

Exit code is `1` if any malformed path is found, else `0`.

### `--srcset-mode` — why this default matters

When an `<img>` has `srcSet`, a browser downloads **only the chosen candidate**, never
the `src` fallback (Next.js points `src` at the largest 3840w variant, so counting both
roughly doubles image weight).

Which candidate it chooses is governed by **`sizes`**, not by the viewport alone:

```
sizes="(max-width: 1024px) 50vw, 25vw"
srcSet="...w=256 256w, ...w=3840 3840w"
```

At a 1920px viewport the layout slot is `25vw` = 480px, so the browser picks **w=640**.
Picking the candidate nearest 1920px would pick **w=3840** — about 2.4× too much.

| Mode | Rule | Use for |
|------|------|---------|
| `spec` (default) | resolve `sizes` → smallest candidate `>=` that width | browser-accurate |
| `nearest` | candidate nearest the viewport width | reproducing the original over-estimate |
| `all` | every candidate | worst-case upper bound |

On this site at 1920px, `spec` selects w=96/256/640 and `nearest` selects w=1920 for all
31 images.

## harness.mjs

```
node harness.mjs [--graph <file.json>] --base <url> [options]
```

| Option | Default | Meaning |
|--------|---------|---------|
| `--base <url>` | `https://genbijatim.codebyreno.my.id` | target origin |
| `--graph <file>` | auto-extract from `--base` | asset graph to replay |
| `--users <N>` | 50 | concurrent simulated visitors |
| `--duration <s>` | 30 | run length / hard cap |
| `--think <ms>` | 0 | think time between pageviews per user |
| `--repeat` | off | each user reloads until the deadline (default: one pageview each) |
| `--concurrency <N>` | 6 | parallel connections **per user** (browser-like) |
| `--timeout <ms>` | 20000 | per-request timeout |
| `--wire` | off | count raw on-the-wire bytes |
| `--range-video` | off | fetch `<video>` with `Range: bytes=0-` (browser behaviour, 206) |
| `--warmup <n>` | 0 | discarded pageviews before measuring (primes caches) |
| `--label <name>` | none | tag the run, e.g. `before` / `after` |
| `--out <file>` | none | write machine-readable results |
| `--quiet` | off | suppress the human summary |

Omitting `--graph` extracts one from `--base` first — convenient, but for a fair
BEFORE/AFTER comparison **always pass the same frozen `--graph`**.

Each simulated user fetches the HTML, then the graph's subresources with
`--concurrency` parallel connections, honouring the asset graph. With `--repeat` it
loops (plus `--think`) until the deadline. `--duration` is a hard cap: a run stops when
every user finishes their current pageview, so a slow target can overrun it slightly —
check `wall_clock_s` in the output.

Results JSON includes: `requests` (total / ok / errors / timeouts / connection_errors /
non_200 / per_second, status + cf-cache-status distributions, kind distribution, error
messages), `bytes` (total, transfer_total, per_pageview_avg), `throughput_mbps`,
`latency_ms` (min/p50/p90/p95/p99/max/mean), `pageviews` (completed/failed/per_second/
avg_ms), `wall_clock_s`, `per_user`, and `per_pageview_sample`.

Latency samples are reservoir-capped at 500k; beyond that `latency_ms.sampled` is `true`
and the percentiles are estimates.

Exit code is **0 even when requests fail** — failures are counted, never thrown.

## Verifying the instruments

```bash
node scripts/bandwidth-test/harness/selftest.mjs                       # 17 checks
node scripts/bandwidth-test/harness/verify-base.mjs graph.json         # 11 checks
```

`selftest.mjs` spins up a fault-injecting local server and asserts that 200/500/404,
hangs (timeout), connection-refused, and DNS failures are all counted without throwing.
`verify-base.mjs` serves the graph locally and asserts 100% of requests hit the swapped
`--base` with no production hostname leaking into any request path.

## Measurement notes and caveats

**Decoded vs wire bytes.** Default mode reports decoded bytes; `--wire` reports
compressed bytes. Quote `--wire` numbers for bandwidth/uplink claims.

**Lazy images.** 33 of 34 `<img>` tags on the homepage are `loading="lazy"`. The graph
includes them (they load when scrolled into view, which is what a real visitor does).
Use `--eager-only` for an above-the-fold-only graph.

**Fonts.** `--fonts preload` (default) counts only HTML-preloaded faces. A CSS
`@font-face` block declares many faces the page never renders; counting all of them
over-states font weight by ~3×.

**Client bytes ≠ origin cost.** The byte weight a client downloads is not the byte cost
at the origin — Cloudflare absorbs a cache HIT without touching the VPS. This harness
measures the client side. Pair it with the VPS egress instrumentation
(`scripts/bandwidth-test/vps/`) to see both sides.

**`cf-cache-status` on non-Cloudflare targets.** A tunnelled origin or a local emulator
will not send it, so the distribution collapses to `-`. That is expected.

**Smoke tests only against production.** Keep live runs short (a few users, a few
seconds) until the team is ready to run the real load test.
