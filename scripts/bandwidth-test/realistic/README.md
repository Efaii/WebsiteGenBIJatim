# Realistic concurrent-visitor test (`scripts/bandwidth-test/realistic/`)

The load test that proves — or falsifies — the Cloudflare Cache Rule for
`/_next/image`. It simulates real visitors, not synthetic fetchers, and its most
important output is not a speed number: it is the **cache-poisoning counter**.

> **Read [`docs/optimization/06-panduan-cache-rule-cloudflare.md`](../../../docs/optimization/06-panduan-cache-rule-cloudflare.md)
> before installing anything.** The rule is only safe if the poisoning counter
> stays at 0.

---

## 1. Why this exists (and how it differs from `../harness/harness.mjs`)

`harness.mjs` is a synthetic fetcher: every request sends the same `Accept`
header. That is fine for measuring raw page weight, but it is **blind to the one
thing that makes caching `/_next/image` dangerous.**

Next.js negotiates the image format from the request's `Accept` header. Measured
live on this site (`w=640`, source `2c86e48e-….webp` = 773,698 B):

| Client `Accept` | Response | Bytes |
|---|---|---|
| `image/avif,image/webp,image/apng,image/svg+xml,*/*;q=0.8` | `200 image/webp` | 88,182 |
| `image/jpeg,image/png,image/*,*/*;q=0.8` | `200 image/jpeg` | 75,912 |

Both currently return `cf-cache-status: DYNAMIC` and `Vary: Accept`.

If a Cache Rule caches that response under a key that **ignores `Vary: Accept`**,
a JPEG-only client gets served `image/webp`. The browser asked for a format it may
not be able to decode and silently receives the wrong bytes. That is **cache
poisoning**: a correctness failure, not a performance regression — and it is
invisible to any generator that sends one fixed `Accept` header.

So this generator:

1. splits the population into Accept profiles (default `mixed` = 90% WebP-capable
   / 10% JPEG-only, deterministically interleaved),
2. sends each profile's real `Accept` header on every image request,
3. records the `Content-Type` that actually came back, per profile, and
4. counts every image response whose `Content-Type` does not match what that
   client's `Accept` should have produced.

**Speed numbers are worthless if the rule serves the wrong image format.**

### Bytes are wire bytes

Requests use `node:http`/`https` directly, never global `fetch`, so gzip/brotli
bodies are **not** transparently inflated: summed chunk lengths equal a browser's
`encodedDataLength`. This site's HTML is ~176 KB decoded but ~20 KB on the wire.
On a test whose subject is a ~20 Mbps VPS uplink, decoded bytes are the wrong unit.

### Connection model

Browser-like: each virtual visitor holds at most `--concurrency` (default 6)
parallel requests, exactly as Chrome does per host. All visitors share **one
keep-alive agent**, so sockets are reused across pageviews instead of being torn
down and rebuilt every wave. Without that, 300 visitors × 6 = 1800 fresh sockets
per wave exhausts the local ephemeral port range and the generator becomes the
error source. Any error that *is* local (`EADDRINUSE`/`EADDRNOTAVAIL`/`ENOBUFS`/
`EMFILE`) is classified as **`local_socket`** and reported separately, never
blamed on the origin.

---

## 2. Files

| File | Purpose |
|---|---|
| `realistic-load.mjs` | The load generator. Zero dependencies, plain `node`. |
| `selftest.mjs` | Proves the poisoning counter **fires**. Run this before trusting any `0`. |
| `headroom.mjs` | Measures local CPU + network ceilings, to show the generator is not the bottleneck. |
| `origin-egress.sh` | Read-only VPS sampler: brackets a run and reports ground-truth origin egress. |
| `results/` | Raw JSON + text transcripts for every run. |

### The poisoning counter is self-tested

A counter that always reads `0` is indistinguishable from a broken counter — so
`selftest.mjs` runs the **real** `runLoad()` against a local server that mimics a
Cloudflare edge with a deliberately broken cache rule (caches `/_next/image` by
URL only, ignoring `Vary: Accept`), then against a correct one:

```bash
MSYS_NO_PATHCONV=1 node scripts/bandwidth-test/realistic/selftest.mjs
```

```
PASS  classifyImageFormat unit table (9 cases)
PASS  broken rule (ignores Vary)         poisoning_events= 283 (expected >0)  checked=2830  verdict=FAIL
      detected: client=jpeg got=image/webp cf=HIT x283
PASS  correct rule (honours Vary)        poisoning_events=   0 (expected 0)  checked=2720  verdict=PASS

SELFTEST OK — the poisoning counter detects poisoning and clears a correct rule.
```

**This is what makes the BEFORE baseline's `0` meaningful.** The counter
demonstrably catches a real poisoning event; therefore a `0` on the live site is
evidence, not an untested default.

---

## 3. THE MATCHED BEFORE/AFTER PROTOCOL

The human installs the Cache Rule **between** these two runs. The command lines
are byte-for-byte identical except for `--label` and `--out`. Nothing else may
change: not `--users`, not `--duration`, not `--think`, not `--accept-profile`,
not the graph file, not the time of day if avoidable.

### Step 0 — confirm the rule state before measuring (mandatory)

```bash
# BEFORE: expect DYNAMIC.  AFTER: expect HIT on the second request.
MSYS_NO_PATHCONV=1 curl -s -o /dev/null -D - \
  "https://genbijatim.codebyreno.my.id/_next/image?url=https%3A%2F%2Fgenbijatim.codebyreno.my.id%2Fuploads%2Fhome%2F2c86e48e-33d4-4adf-bbfb-f8011404677d.webp&w=640&q=75" \
  | grep -iE 'cf-cache-status|content-type|vary|cache-control'
```

If this still says `DYNAMIC` after the rule was installed, **stop** — the AFTER
run would measure nothing.

### Step 1 — BEFORE (already done; do not repeat)

> ⚠️ **The site is LIVE with no cache rule in BEFORE state. A high-concurrency
> BEFORE run is a real outage for real visitors.** The BEFORE bottleneck is
> already proven and the numbers are captured. Do not re-run these.

```bash
cd scripts/bandwidth-test/realistic

# BEFORE warm
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label before-300-warm --baseline 5 \
  --out results/before-300-warm-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --warm \
    --duration 25 --think 300 --label before-300-warm \
    --out results/before-300-warm.json

# BEFORE cold
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label before-300-cold --baseline 5 \
  --out results/before-300-cold-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --cold \
    --duration 25 --think 300 --label before-300-cold \
    --out results/before-300-cold.json
```

### Step 2 — AFTER (only after the rule is confirmed live)

The same two commands with `before` → `after` in `--label`/`--out`, **plus** the
500-user warm run, which is only safe once the rule is live:

```bash
cd scripts/bandwidth-test/realistic

# AFTER warm (300)
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-300-warm --baseline 5 \
  --out results/after-300-warm-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --warm \
    --duration 25 --think 300 --label after-300-warm \
    --out results/after-300-warm.json

# AFTER cold (300)
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-300-cold --baseline 5 \
  --out results/after-300-cold-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --cold \
    --duration 25 --think 300 --label after-300-cold \
    --out results/after-300-cold.json

# AFTER warm (500) — safe only with the rule live
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-500-warm --baseline 5 \
  --out results/after-500-warm-origin.json -- \
  node realistic-load.mjs --users 500 --accept-profile mixed --warm \
    --duration 25 --think 300 --label after-500-warm \
    --out results/after-500-warm.json
```

### Step 3 — re-print transcripts without re-running

The human summary is a pure function of the saved JSON, so transcripts can be
regenerated at any time — the irreplaceable BEFORE runs are never repeated just to
produce text:

```bash
MSYS_NO_PATHCONV=1 node realistic-load.mjs --render results/before-300-warm.json
```

### Step 4 — the poisoning control (the correctness gate)

```bash
cd scripts/bandwidth-test/realistic
MSYS_NO_PATHCONV=1 bash ../edge/probe-image-format.sh   # if present, else:
```

Assert, with raw headers, that a **JPEG-only** client receives `Content-Type:
image/jpeg` and a WebP-capable client receives `image/webp`, and that the two are
**separate cache entries** (different `cf-cache-status` transitions / `Age`).
If the JPEG client receives `image/webp`, the rule is **UNSAFE** — report it as a
failure and recommend reverting to the passthrough variant.

---

## 4. CLI reference

```
--base <url>              target (default https://genbijatim.codebyreno.my.id)
--graph <file.json>       asset graph (default ../harness/graphs/homepage-1920-wire.json)
--users <N>               concurrent visitors                     (default 50)
--duration <s>            run length / deadline for starting new pageviews (default 30)
--think <ms>              think time between pageviews per visitor (default 0)
--accept-profile <name>   webp | jpeg | mixed                      (default mixed)
--warm / --cold           warm = prime every distinct URL once first (default cold)
--concurrency <N>         parallel connections per visitor         (default 6)
--timeout <ms>            per-request timeout                      (default 20000)
--repeat / --once         reload until the deadline / one pageview (default repeat)
--no-video                drop hero.mp4 from the asset set
--out <file.json>         write machine-readable results
--label <name>            tag this run, e.g. before-300-warm
--render <file.json>      re-print the summary from a saved result; no load
--quiet / --json-only     suppress progress / suppress the human summary
```

`mixed` = 90% webp / 10% jpeg, assigned deterministically and evenly interleaved,
with **at least one** jpeg visitor even at `--users 2` — otherwise a smoke run
would never exercise the poisoning counter.

---

## 5. What `--warm` actually does

`--warm` requests every distinct URL once before the measured run: the steady
state a real site is in after a few visitors. `--cold` fires immediately: the
first visitors.

Image URLs are primed for **every profile present in the run**, not just one. A
rule that keys on `Vary: Accept` creates one cache entry per format; a warm-up
that primed only the WebP entry would leave the JPEG entry cold in *both* runs and
hide half the effect. The same warm-up is applied to BEFORE and AFTER, so the
comparison stays matched.

> ### ⚠️ `--cold` does NOT make Cloudflare's cache cold
>
> `--cold` only skips this harness's own warm-up pass (`realistic-load.mjs:128`
> sets `o.warm = false`). It has **no way** to evict entries already held at the
> edge — Cloudflare caches per POP and this script does not touch it.
>
> Consequence: a `--cold` run started shortly after a `--warm` run measures a
> **warm** edge. This actually happened — `after-300-cold` was launched 3.8 minutes
> after `after-300-warm` and reported `cache.next_image` MISS=0 / hit_rate 100.0%,
> which is impossible for a genuinely cold cache. Treat that run's `57,895 B` per
> pageview as a second warm measurement, not a cold one.
>
> The BEFORE cold run is unaffected: the cache rule did not exist yet, so every
> request was `DYNAMIC` regardless of edge state.
>
> To measure a real cold edge you must use URLs the edge has never seen (e.g.
> append a throwaway query parameter), and accept that the client may be routed to
> a POP that is already warm. Record the `cf-ray` colo per request.

---

## 6. Metric definitions (identical on both sides)

| Metric | Definition |
|---|---|
| `origin_egress_bytes` | `rx_delta(cloudflared veth)` on the VPS — bytes cloudflared sent toward Cloudflare's edge = the traffic competing for the ~20 Mbps uplink. **The ground truth.** |
| `bytes.total` | Client-side wire bytes downloaded by the generator. Bounded by the client's own internet link — **not** the same quantity as origin egress. |
| `cache.next_image.hit_rate` | `HIT / (HIT+MISS+EXPIRED+REVALIDATED)` over `/_next/image` requests. |
| `cache.next_image.origin_reaching_requests` | `DYNAMIC + MISS` — requests that reached the origin. |
| `poisoning.poisoning_events` | Image `200` responses whose `Content-Type` contradicts the client's `Accept` profile (jpeg-profile client receiving webp/avif). **Must be 0.** |
| `poisoning.downgrade_events` | WebP-capable client received jpeg/png. Not a failure; the optimisation was lost. |

### Why client speed does not bound the origin measurement

Origin egress is read at the VPS, an **independent boundary**. A slow client link
means fewer pageviews complete; it does not inflate or deflate the bytes the
origin had to push. Local headroom is measured by `headroom.mjs` and reported with
every run.

---

## 7. Known limitation: `--duration` is a start deadline, not a hard stop

`--duration` stops *starting new pageviews* at the deadline; pageviews already in
flight run to completion (bounded by `--timeout`). This is deliberate:

- A hard cutoff would abort every in-flight pageview, leaving **zero completed
  pageviews** and destroying the per-pageview origin-uplink metric.
- Under BEFORE saturation a pageview takes ~84–127 s, so a nominal 25 s run
  actually runs ~103–153 s.

**Consequence for interpretation:** wall clock and `requests/sec` are *not*
comparable across BEFORE/AFTER when the origin is saturated — the saturated side
runs longer because its pageviews are slower. Compare **per-pageview bytes**,
**origin egress**, **hit rate**, and the **poisoning counter**. When reading
`origin_egress_mbps`, note it is total bytes ÷ the *actual* window, so a longer
window dilutes the instantaneous rate.

The AFTER runs use the identical semantics, so the comparison is matched.

---

## 8. BEFORE baseline — measured 2026-10-28

Origin: `https://genbijatim.codebyreno.my.id`. Graph:
`../harness/graphs/homepage-1920-wire.json` (54 assets, 3.47 MB wire/page).
Rule state at capture: **`/_next/image` = `DYNAMIC`** (no cache rule installed).

### Origin egress (ground truth, read-only)

| Run | Window | Origin egress | Rate | Idle noise floor |
|---|---|---|---|---|
| `before-300-warm` | 156.5 s | 263,327,775 B (263.3 MB) | 13.462 Mbps | 2,416 B / 5 s |
| `before-300-cold` | 103.8 s | 252,505,153 B (252.5 MB) | **19.467 Mbps** | 1,911 B / 5 s |

The cold run pins the **~20 Mbps uplink at 97% saturation** — the bottleneck, proven.

### Origin uplink per pageview (the BEFORE/AFTER comparison metric)

Raw egress totals are diluted by the long windows, so the comparable figure is
**origin bytes per completed pageview**:

| Metric | `before-300-warm` | `before-300-cold` |
|---|---|---|
| Origin egress / pageviews | 263,327,775 B / 300 | 252,505,153 B / 300 |
| **ORIGIN BYTES PER PAGEVIEW** | **877,759 B (857 KiB)** | **841,684 B (822 KiB)** |
| Client bytes per pageview | 3,438,117 B | 3,448,556 B |
| `/_next/image` origin-reaching bytes | 163,439,092 B (163.44 MB) | 163,775,418 B (163.78 MB) |
| `/_next/image` origin bytes per pageview | 544,797 B (532 KiB) | 545,918 B (533 KiB) |

Read this carefully, because it explains why the fix matters:

- The **client** downloads ~3.4 MB per pageview, but the **origin** pushes only
  ~850 KB. The difference is Cloudflare's edge already absorbing `/uploads/*.webp`,
  `/_next/static/*` and the `hero.mp4` revalidation.
- Of that ~850 KB reaching the origin, **~545 KB (65%) is `/_next/image`** — the one
  class that is 100% `DYNAMIC` and therefore never edge-cached.
- `/_next/image` is only ~558 KB of the client-side graph, yet costs ~545 KB *at
  the origin*: essentially **every byte of it is proxied through**, because
  `cf-cache-status` is `DYNAMIC` for all 9,216/9,237 requests (hit rate **0%**).

So the expected AFTER effect is bounded and measurable: caching `/_next/image`
should remove up to ~545 KB/pageview from the origin uplink, i.e. roughly a **64%
reduction in origin egress per pageview** — *if* the rule is correct. The poisoning
counter is what decides whether that reduction is legitimate.

### Client-side results

| Metric | `before-300-warm` | `before-300-cold` |
|---|---|---|
| Pageviews completed / failed | 300 / 0 | 300 / 0 |
| Requests (ok / non-200 / errored) | 16,500 (16,341 / 0 / 159) | 16,500 (16,221 / 0 / 279) |
| Errors — timeouts / connection | 115 / 44 | 205 / 74 |
| **`local_socket` errors** | **0** | **0** |
| Bytes on the wire | 1,031.44 MB | 1,034.57 MB |
| Throughput (client-side) | 53.796 Mbps | 80.177 Mbps |
| Latency p50 / p90 / p99 / max (ms) | 3,832 / 24,526 / 134,113 / 152,006 | 4,091 / 22,737 / 60,561 / 97,763 |
| `/_next/image` requests | 9,300 | 9,300 |
| — `DYNAMIC` / `HIT` | 9,216 / 0 | 9,237 / 0 |
| — edge hit rate | **0%** | **0%** |
| HTML `cf-cache-status` | `DYNAMIC` × 300 | `DYNAMIC` × 300 |
| **POISONING EVENTS** | **0** | **0** |
| Downgrade / unexpected formats | 0 / 0 | 0 / 0 |
| Image responses format-checked | 9,815 | 9,837 |
| by profile (webp / jpeg) | 8,829 / 986 | 8,852 / 985 |

**The poisoning counter control reads 0**, which is the expected BEFORE value:
nothing is cached, so no response can be served to the wrong client. Combined with
`selftest.mjs` (which shows the counter firing at 283 events on a broken rule),
this establishes both that the detector works and that BEFORE is clean.

### Generator-is-not-the-bottleneck evidence

`headroom.mjs` on the test machine (8 × i5-1145G7, 16.9 GB RAM, Node v24.17.0):

- CPU busy while idle: 41.4% of 8 cores; **36.8% during a 100 MB network probe**
- Local download ceiling: **~52.3 Mbps**
- `local_socket` errors across both 300-user runs: **0**

The client ceiling (~52 Mbps) exceeds the origin's ~20 Mbps link, so the client is
not the limiting half. Zero local-socket errors confirms 1800 concurrent sockets
were handled without client-side exhaustion. Origin egress is measured at the VPS
regardless, and is unaffected by client speed.

---

## 9. Constraints honoured

- **No new npm packages.** Plain `node` only (Node 24).
- **Read-only against production.** `origin-egress.sh` reads
  `/sys/class/net/*/statistics` and runs `docker exec … cat` inside containers. It
  never writes, restarts, or reconfigures anything.
- **No Cloudflare configuration was changed.** The rule is installed by the human.
- **`--users 500` was NOT run against BEFORE** (per the task's scope limit). The
  existing 500 BEFORE case is already measured and was not repeated.
- After both runs, all five containers were verified healthy with no restarts, and
  the site returned `200`.

### Environment gotchas

- **MSYS path mangling** breaks arguments starting with `/` in Git-Bash: always
  prefix `MSYS_NO_PATHCONV=1`.
- Use `node`, **not** `python3` (broken Windows Store alias on this machine).

---

## 10. Post-publication corrections (measured 2026-10-28, after the AFTER suite)

Two origin-uplink costs were missed by the run model above. Both were found by
direct measurement at the cloudflared veth boundary and are **not** reflected in
the per-pageview figures in §8.

### 10.1 `/favicon.ico` never caches at the edge

The graph lists it as `"cf_cache_status": "EXPIRED"`, and that is what it does on
**every** request, on every colo — never `HIT`:

| Measurement | Result |
|---|---|
| 50 × `/favicon.ico` | 1,651,298 B egress = **33,025 B/request** |
| 20 × `/favicon.ico?favicon.008be72t76edd.ico` | 676,650 B = **33,832 B/request** |
| Control: 50 × `/assets/logos/genbi.svg` | 70,265 B = **1,405 B/request** (`REVALIDATED`) |

The response carries `cache-control: public, max-age=14400, must-revalidate` and
`x-nextjs-cache: HIT`, but **no `ETag`**, and its `last-modified` tracks the wall
clock (`14:24:17` → `last-modified 14:24:19`). Next regenerates the validator as
"now" on every response, so no conditional request can ever match. Asked directly
at the origin, the response has no `Last-Modified` and no `ETag` at all, and
`If-Modified-Since` returns **200 with the full 30,481 B body**, never 304.

Source file: `apps/web/app/favicon.ico` (30,481 B). There is no
`apps/web/public/favicon.ico`.

**Consequence for these numbers:** at 297 pageviews, the favicon alone accounts for
33,025 × 297 = **9,808,425 B**, i.e. **51.6%** of the `after-300-warm` origin
egress of 19,011,443 B.

**But read §10.3 before quoting that as "per pageview".** The harness replays all
54 assets on every pageview and emulates no browser HTTP cache, so this figure
describes a **new visitor**, not a pageview in general.

### 10.2 The Next optimizer "trombones" API-hosted sources

`apps/web/lib/utils.ts:18-20` derives `API_ORIGIN` from `NEXT_PUBLIC_API_URL`, and
`docker-compose.yml:101` sets that to the **public** hostname. So when the
optimizer needs a source file that lives in the `api` volume (not on the `web`
container's disk — `web` has only `proker`), it fetches it over HTTP through
Cloudflare back to `caddy` → `api`.

Proof method: send the **inbound** request to `http://127.0.0.1:80` on the VPS so
it never crosses the tunnel; any cloudflared-veth egress is then necessarily a
self-fetch by the web container.

| Scenario | Origin egress |
|---|---|
| Cold source (397,204 B), `w=640` | **418,175 B** |
| Same, source already warm at edge | **374 B**, then **90 B** |

One pass over the homepage's 31 distinct `/_next/image` URLs with the inner `url=`
cache-busted (source **and** derivative cold) cost **5,576,351 B** and
**5,561,795 B** across two runs, while delivering only 511,388 B / 500,242 B to the
client — a **10.9–11.1×** amplification. The 31 URLs split into 22 absolute
(API-hosted, 4,687,466 B of source) and 9 relative (web-local `/assets/logos/*`,
194,044 B); 4,881,510 + 558,360 = 5,439,870 predicted vs 5,576,351 measured
(ratio 1.025).

Cloudflare does **not** coalesce simultaneous cold misses: 30 concurrent requests
for one cold derivative cost 2,278,395 B total.

**Consequence for `--warm`:** priming only `/_next/image` is not enough. The
sources under `/uploads/*` must be warm too, or each new derivative still pulls its
full source.

> **Verification status.** Both findings were re-verified adversarially
> (`task-8`; report at `.scratch/verify/findings-verification.md`). All
> measurements were **CONFIRMED** by an independent operator (two extra cold
> passes: 5,641,353 B and 5,636,155 B — within 1.2%). Two corrections were made:
>
> 1. **The per-pageview unit is wrong for the favicon.** `realistic-load.mjs:588`
>    replays all 54 assets on *every* pageview and the harness emulates no browser
>    HTTP cache, so it models a visitor whose browser cache is always empty. A real
>    browser honours `max-age=14400` and refetches `/favicon.ico` about once per
>    4 hours. The honest unit is **per new visitor**, not per pageview. Measured
>    HTML-only origin cost is **27,540 B/request**, so a returning visitor costs
>    ~27.4 KB/pageview and a new visitor ~61–64 KB. See §10.3.
> 2. **Amplification is 3.36×**, against total page client bytes — not 10.9×
>    against image bytes alone. The 10.9× figure is arithmetically valid but uses
>    the wrong denominator.

### 10.3 Browser cache: why "per pageview" overstates a returning visitor

`realistic-load.mjs:588` fetches every asset in the graph on every pageview:

```js
const results = await mapLimit(plan.assets, plan.concurrency, async (asset) => {
  const r = await requestOnce(asset.url, headersForRequest(asset.kind, profile), plan.timeout, plan.agent);
```

There is no HTTP-cache emulation anywhere in the harness — no `If-None-Match`, no
`max-age` handling. That is a deliberate simplification (it makes BEFORE and AFTER
comparable), but it means every per-pageview figure here describes a **new
visitor**.

Measured origin uplink for the HTML document alone, 10 requests per variant:

| Request headers | Origin uplink / request |
|---|---|
| none | 27,230 B |
| browser UA | 27,377 B |
| UA + `Accept-Encoding: gzip, deflate, br` | 27,405 B |
| full browser header set | 27,540 B |
| `Accept-Encoding: identity` | 27,449 B |

So a returning visitor (warm browser cache) costs the origin **~27.4 KB/pageview**
and a new visitor **~61–64 KB/pageview**. The AFTER capacity numbers should be
quoted as that range.

> ⚠️ When measuring this, issue **one** curl per iteration. A helper that calls
> curl twice per loop (once for `%{size_download}`, once for a header probe)
> doubles the apparent per-request uplink — that mistake produced a 55,057 B
> figure before being caught.
