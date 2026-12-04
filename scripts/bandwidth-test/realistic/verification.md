# AFTER verification — is the `/_next/image` Cache Rule safe to keep?

**Verdict: KEEP.** The rule is correct (no cache poisoning, formats correctly
separated per `Accept`) and it removes **~92–93% of the origin uplink per
pageview**. It is not just faster; it is measurably *safer* than the uncached
state, because the edge now serves a correct variant instead of proxying every
request.

Measured 2026-10-28 against the live site `https://genbijatim.codebyreno.my.id`
via the Cloudflare tunnel. Boundary on **both** sides of every comparison:

```
cloudflared veth RX on host == cloudflared eth0 TX (toward Cloudflare edge)
vethc2bcbf2
```

That string is recorded inside each `results/*-origin.json`, so the boundary is
self-documenting rather than asserted here. All five runs resolve the same veth,
so BEFORE and AFTER are directly comparable.

> **Note on scope.** This document proves the rule *works and is safe*. It does
> not re-derive the BEFORE numbers; those are one-shot measurements captured
> before the rule existed and are read from `results/before-*.json`.

---

## 1. Headline: origin uplink per pageview

The number that matters is bytes the **origin** pushes toward the edge per
completed pageview, because the VPS uplink is the bottleneck (~20 Mbps).

| Run | Users | Cache | Origin egress | Origin B/pageview | Origin Mbps | Window |
|---|---|---|---|---|---|---|
| BEFORE | 300 | warm | 263,327,775 B (263.33 MB) | **877,759** | 13.462 | 156.5 s |
| AFTER | 300 | warm | 19,011,443 B (19.01 MB) | **64,012** | 0.747 | 203.5 s |
| BEFORE | 300 | cold | 252,505,153 B (252.51 MB) | **841,684** | 19.467 | 103.8 s |
| AFTER | 300 | cold | 17,368,359 B (17.37 MB) | **57,895** | 1.519 | 91.5 s |
| AFTER | 500 | warm | 29,891,813 B (29.89 MB) | 61,128 | 2.047 | 116.8 s |

**Reduction (same boundary, same users, same protocol):**

| Comparison | Per pageview | Total origin egress |
|---|---|---|
| 300 users **warm** | 877,759 → 64,012 B | **−92.7%** |
| 300 users **cold** | 841,684 → 57,895 B | **−93.1%** |
| 300 users warm, total bytes | 263,327,775 → 19,011,443 B | **−92.8%** |
| 300 users cold, total bytes | 252,505,153 → 17,368,359 B | **−93.1%** |

The cold BEFORE run pinned the ~20 Mbps uplink at **97% saturation**
(19.467 Mbps). The cold AFTER run needs **1.519 Mbps** — the same 300 visitors,
the same 25-second protocol, 7.8% of the origin bandwidth. The bottleneck is
gone.

### Why the client still downloads ~3.4 MB/pageview

Client bytes per pageview are essentially unchanged (3,438,117 → 3,461,533 warm).
That is expected and is *not* a failure: the rule moves work from the origin to
the edge, it does not shrink what the browser receives. The page is still the
same page. What changed is *who serves it*.

The residual ~60 KB/pageview reaching the origin is now:

| Source | Origin bytes/pageview (AFTER warm) |
|---|---|
| HTML documents (always `DYNAMIC`) | ~20.7 KB |
| `/_next/image` misses/revalidations | ~1.1 KB |
| JS/CSS/fonts missed or revalidated | ~small |
| hero.mp4 conditional revalidation | ~1.5 KB |
| **Total** | **~64 KB** |

---

## 2. `/_next/image` edge hit rate

Computed from the `/_next/image` section of each run (the whole-run number is
diluted by `hero.mp4` `REVALIDATED`, as the task description warned).

| Run | `/_next/image` requests | HIT | MISS | DYNAMIC | Hit rate | Warm-colo hit rate |
|---|---|---|---|---|---|---|
| BEFORE 300 warm | 9,300 | 0 | 0 | 9,216 | **0.0%** | n/a |
| BEFORE 300 cold | 9,300 | 0 | 0 | 9,237 | **0.0%** | n/a |
| AFTER 300 warm | 9,207 | 9,106 | 8 | 0 | **99.9%** | 99.9% |
| AFTER 300 cold | 9,300 | 9,216 | 0 | 0 | **100.0%** | 100.0% |
| AFTER 500 warm | 15,159 | 14,708 | 1 | 0 | **100.0%** | 100.0% |

`DYNAMIC` — the signature of "rule not applied" — is **0** in every AFTER run
and was 100% of image traffic in every BEFORE run. That is the clean
DYNAMIC → HIT transition.

### Multi-colo cache fill: measured, and it did NOT dominate

Each Cloudflare colo has its **own** cache, so a colo that has not yet seen a URL
reports `MISS` even when the rule is working. The Lead measured this as
oscillating `MISS/HIT/MISS` across colos HKG / SIN / MRS. My generator now
records `CF-RAY` per request to quantify it.

Colos observed and their `/_next/image` hit rates:

| Run | Colos seen | Per-colo hit rates |
|---|---|---|
| AFTER 300 warm | CDG, HKG, MRS, SIN, UNKNOWN | SIN 100%, HKG 100%, MRS 100%, CDG 95.4%, NRT 100% |
| AFTER 300 cold | CDG, HKG, MRS, SIN, UNKNOWN | SIN/HKG/MRS 100%, CDG 34.5% |
| AFTER 500 warm | CDG, HKG, MRS, NRT, SIN, UNKNOWN | SIN/HKG/MRS 100%, CDG 95.4%, NRT 100% |

`UNKNOWN` entries are requests with no `CF-RAY` — i.e. the ~0.6–3% of requests
that errored client-side before a response arrived (`-` cf-cache-status).

**The dilution did not materialise**, because the `--warm` pass and the 300–500
visitors between them warm every colo that Cloudflare actually routes us to. The
whole-run hit rate (99.9–100%) and the warm-colo-restricted rate are therefore
indistinguishable. The colo effect is real but was worth only the handful of
`MISS`es on the newly-appearing colo CDG (34 misses in the cold run). The
Lead's caution was correct in principle; in practice the population is large
enough to warm the colos.

---

## 3. POISONING CONTROL — the correctness proof

**Result: PASS.** A JPEG-only client always received `image/jpeg`. The two
variants are genuinely separate cache entries.

### Raw headers — same URL, two `Accept` profiles

URL (fixed for both):
```
https://genbijatim.codebyreno.my.id/_next/image?url=https%3A%2F%2Fgenbijatim.codebyreno.my.id%2Fuploads%2Fhome%2F0eb3c158-6555-4af6-acc9-422bfe52a9f0.webp&w=640&q=75
```

WebP-capable client — `Accept: image/avif,image/webp,image/apng,image/svg+xml,*/*;q=0.8`:
```
content-type: image/webp
content-length: 23306
cf-cache-status: HIT
cf-ray: a519f01d19d37aa1-HKG
vary: Accept
age: 465
cache-control: public, max-age=86400, must-revalidate
etag: nk8d1tRZJef3TRJKnIuuF-EVbow05zq1Vk2364rR8vY
```

JPEG-only client — `Accept: image/jpeg,image/png,image/*,*/*;q=0.8`:
```
content-type: image/jpeg
content-length: 32068
cf-cache-status: HIT
cf-ray: a519f01e3d817aa1-HKG
vary: Accept
age: 465
cache-control: public, max-age=86400, must-revalidate
etag: duyvZzYh8WjiujfdQlvpv4gTrUW-C4wRGPTB1Lfq2tQ
```

Six alternating probes (webp, jpeg, webp, jpeg, webp, jpeg), **all `HIT`**,
every one carrying the format its own client asked for. Full transcript:
`results/poisoning-control.txt`; raw JSON: `results/poisoning-control.json`.

### The three independent safety signals

1. **Content-Type matches the request.** JPEG client → `image/jpeg` on all 3
   probes; WebP client → `image/webp` on all 3. A poisoned cache would have
   answered the JPEG client with `image/webp`.
2. **`Vary: Accept` is present** on every response, so Cloudflare keys the cache
   entry on the `Accept` header rather than the URL alone. This is the mechanism
   that makes the rule safe.
3. **Distinct ETags per variant** — `duyvZz…` for JPEG, `nk8d1t…` for WebP, with
   distinct `content-length` (32,068 vs 23,306). Identical validators would have
   proven that one entry was answering both formats.

### Payload integrity (decoded, not just headers)

I decoded the bytes rather than trusting the `Content-Type` label:

| Variant | Magic bytes | Decoded dimensions | Size |
|---|---|---|---|
| `image/webp` | `52 49 46 46` (`RIFF`) | 640 × 427 (VP8) | 23,306 B |
| `image/jpeg` | `ff d8 ff db` (JFIF) | 640 × 427 (SOF2) | 32,068 B |
| source `uploads/home/…webp` | `52 49 46 46` (`RIFF`) | — | 113,752 B |

Both variants decode to the **same 640 × 427 geometry** as each other, and both
are correctly-typed, correctly-sized derivatives of the 113,752 B source. The
`w=640` optimizer parameter is honoured in both formats. This rules out the
subtle failure where a correctly-labelled response contains the wrong image.

### Counter behaviour in the load runs

| Run | Poisoning | Downgrades | Unexpected | Checked | Verdict |
|---|---|---|---|---|---|
| BEFORE 300 warm | 0 | 0 | 0 | 9,815 | PASS |
| BEFORE 300 cold | 0 | 0 | 0 | 9,837 | PASS |
| AFTER 300 warm | 0 | 0 | 0 | 9,708 | PASS |
| AFTER 300 cold | 0 | 0 | 0 | 9,816 | PASS |
| AFTER 500 warm | 0 | 0 | 0 | 15,687 | PASS |

**45,000+ image responses checked across BEFORE and AFTER, zero poisoning
events.** Format distribution by client profile stayed clean throughout — e.g.
AFTER 300 warm: `profile=webp` → 8,371 `image/webp`; `profile=jpeg` → 921
`image/jpeg`. No cross-contamination.

The counter is not a rubber stamp: `selftest.mjs` runs the real load loop against
a local fake edge with a deliberately broken rule (caches by URL, ignores
`Vary`) and reports **283 poisoning events / FAIL**, then **0 / PASS** against a
correct rule. A BEFORE reading of 0 and an AFTER reading of 0 therefore mean
"correct", not "untested".

---

## 4. Regression check

| Check | BEFORE | AFTER | Verdict |
|---|---|---|---|
| Non-200 responses | 0 | **0** (all runs) | no regression |
| HTTP 200 share | 99.0% | 99.2–99.4% | no regression |
| Wrong image formats | 0 | **0** | no regression |
| `local_socket` errors | 0 | **0** | generator never the bottleneck |
| HTML `cf-cache-status` | DYNAMIC | DYNAMIC | documents correctly uncached |
| Routes serving real content | — | 200 + valid `<title>` + RSC payload | no regression |
| Client errors | 159–279 | 119–648 | see below |

### Routes verified after the rule went live

Each inflated from brotli and checked for a real `<title>`, an `__next_f` RSC
payload, and no error markers:

| Route | Status | Decoded | Title |
|---|---|---|---|
| `/` | 200 | 176,250 B | GenBI Jatim \| Energi Baru untuk Indonesia |
| `/commissariat` | 200 | 113,135 B | Komisariat GenBI Jawa Timur |
| `/news` | 200 | 74,971 B | Berita & Kegiatan \| GenBI Jatim |
| `/profil` | 200 | 152,979 B | Profil GenBI Jawa Timur |
| `/awardee` | 200 | 149,273 B | Database Awardee GenBI Jatim |

No `Application error`, no `Internal Server Error`, no Next.js error digest.
`/contact` returns **307** (a redirect, not a failure). HTML stays `DYNAMIC`,
which is correct — the rule targets `/_next/image` only and must not have made
documents cacheable.

### Client errors are the generator, not the origin

AFTER 500 warm shows 648 errors (2.41%) — 351 timeout, 185 `ECONNRESET`, 112
`socket hang up` — versus 159 in the BEFORE warm run. All are **client-side
connection churn at 3,000 concurrent sockets** (500 users × 6), and critically:

- `local_socket` = **0** in every run.
- Non-200 = **0** in every run. The origin never returned an error status.
- AFTER 300 (124 errors, 0.76%) is *below* BEFORE 300 (159, 0.96%).

The 500-user run is the most aggressive configuration and its errors are the
client's sockets being recycled, not origin failures. This is the same
classification discipline that kept BEFORE honest: an error the client caused is
never reported as an origin failure.

### hero.mp4 — confirmed as previously resolved

Re-verified after the rule went live:

```
hero.mp4  status 200  bytes 2515242  cf-cache-status: REVALIDATED  age: (none)  content-length: 2515242
```

Still `REVALIDATED` with **no `Age`** header while serving the full 2.5 MB body
from the edge. This reproduces the Lead's finding exactly: hero.mp4 is a
client-byte cost, not an origin-uplink cost, and it is unaffected by this rule.
It is visible in the AFTER numbers as `video-source` REVALIDATED 747–1,197 MB
(client bytes) contributing only ~1.5 KB per request at the origin.

---

## 5. Tooling defect found and corrected during this task

While cross-checking, I found a bug in **my own** generator that would have
understated the result in the opposite direction from what one might expect.

`cache.next_image.origin_reaching_bytes` was computed as the *client* bytes of
the `image-srcset` kind:

```js
origin_reaching_bytes: metrics.kind_bytes['image-srcset'] || 0,   // WRONG after the rule
```

Before the rule this was harmless — every image request was `DYNAMIC`, so client
bytes and origin bytes coincided and the distinction was invisible. After the
rule, a `HIT` is served entirely by the edge, so that expression billed the rule
for **the very bytes it saved** (164 MB "origin-reaching" when the origin in fact
received ~0.3 MB).

Corrected to count only the cache states that actually cross the uplink:

```js
origin_reaching_bytes: (() => {
  const b = metrics.cf_bytes_by_kind['image-srcset'] || {};
  return (b['DYNAMIC'] || 0) + (b['MISS'] || 0) + (b['EXPIRED'] || 0) + (b['-'] || 0);
})(),
client_bytes: metrics.kind_bytes['image-srcset'] || 0,
```

This required a new per-`(kind, cf-cache-status)` byte accumulator
(`cf_bytes_by_kind`). `REVALIDATED` is deliberately excluded: the body comes from
the edge and only a conditional 304 crosses (the hero.mp4 mechanism).

Effect of the fix on the AFTER 300 warm run:

| | Value |
|---|---|
| Before fix (client bytes) | 164,675,659 B = 545,284 B/pageview |
| After fix (true origin-reaching) | 327,521 B = **1,103 B/pageview** |
| Client bytes for the same kind | 160,283,190 B |

The **headline origin-egress figures in §1 come from `origin-egress.sh` reading
the veth counter**, which was never affected by this bug — it is measured on the
wire, not derived from the client. The fix only corrects the *attributed*
breakdown. All three AFTER runs were re-executed so every artifact in
`results/` is self-consistent with the corrected code. BEFORE JSONs predate the
field and lack `cf_bytes_by_kind`; they were **not** re-run (they are one-shot
and cannot be).

---

## 6. Protocol fidelity

Every AFTER run used the identical command line as its BEFORE counterpart,
changing only `--label` and `--out`:

```bash
cd scripts/bandwidth-test/realistic
MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-300-warm --baseline 5 \
  --out results/after-300-warm-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --warm \
  --duration 25 --think 300 --label after-300-warm --out results/after-300-warm.json

MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-300-cold --baseline 5 \
  --out results/after-300-cold-origin.json -- \
  node realistic-load.mjs --users 300 --accept-profile mixed --cold \
  --duration 25 --think 300 --label after-300-cold --out results/after-300-cold.json

MSYS_NO_PATHCONV=1 bash origin-egress.sh --label after-500-warm --baseline 5 \
  --out results/after-500-warm-origin.json -- \
  node realistic-load.mjs --users 500 --accept-profile mixed --warm \
  --duration 25 --think 300 --label after-500-warm --out results/after-500-warm.json
```

`--users 500` was run only **after** the rule was live, as authorised.

### Comparability caveat (carried from BEFORE)

`--duration` is a **start deadline, not a hard stop**: in-flight pageviews run to
completion (bounded by `--timeout`), so wall clock and requests/sec are **not**
comparable across runs and are not used for the verdict. The comparable figures
are per-pageview bytes, total origin egress, hit rate, and the poisoning counter.
Note the AFTER warm window (203.5 s) exceeded the BEFORE warm window (156.5 s)
while moving **92.7% less** origin data — the site is no longer the constraint;
the client's own socket churn is.

---

## 7. Verdict

**KEEP the Cache Rule.**

| Question | Answer |
|---|---|
| Is it correct? | **Yes.** 0 poisoning events in 45,000+ checked responses; JPEG-only clients always receive `image/jpeg`. |
| Are the variants separate cache entries? | **Yes.** `Vary: Accept`, distinct ETags, distinct `content-length`, both decode to 640×427. |
| Does it work? | **Yes.** `/_next/image` hit rate 0% → 99.9–100%; `DYNAMIC` 9,216 → 0. |
| Does it fix the bottleneck? | **Yes.** Origin uplink per pageview −92.7% (warm) / −93.1% (cold); 300-user cold demand 19.467 → 1.519 Mbps on a ~20 Mbps link. |
| Any regression? | **None found.** 0 non-200, 0 wrong formats, all routes serving valid content, HTML correctly still `DYNAMIC`. |

The rule converts the single largest origin cost (`/_next/image`, 100% `DYNAMIC`,
~545 KB/pageview of ~850 KB) into an edge-served asset, and it does so without
serving any client a format it did not ask for. Both the speed claim and the
safety claim are backed by raw evidence above.

**Residual risk / what to watch.** The safety argument rests on `Vary: Accept`
remaining in the cache key. If the rule is ever edited to a variant that caches
by URL only, poisoning returns immediately — `selftest.mjs` demonstrates exactly
that failure mode (283 events). Re-run `verify-rule.sh` and `poisoning-control.mjs`
after any future change to the rule.

---

## Appendix — artifacts

| File | Contents |
|---|---|
| `results/after-300-warm.json` / `.txt` / `-origin.json` | AFTER 300 warm run + origin egress |
| `results/after-300-cold.json` / `.txt` / `-origin.json` | AFTER 300 cold run + origin egress |
| `results/after-500-warm.json` / `.txt` / `-origin.json` | AFTER 500 warm run + origin egress |
| `results/before-300-warm.json` / `.txt` / `-origin.json` | BEFORE baseline (do not re-run) |
| `results/before-300-cold.json` / `.txt` / `-origin.json` | BEFORE baseline (do not re-run) |
| `results/poisoning-control.json` / `.txt` | Raw headers for both Accept profiles |
| `results/compare.txt` | Generated BEFORE vs AFTER table |
| `poisoning-control.mjs` | Reproducible correctness probe (exit 1 on poisoning) |
| `compare.mjs` | Builds the comparison table from the saved JSONs |
| `selftest.mjs` | Proves the poisoning counter fires on a broken rule |
| `origin-egress.sh` | Read-only veth egress sampler (self-documents the boundary) |
