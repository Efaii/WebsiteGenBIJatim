# Cloudflare Cache Rules for genbijatim.codebyreno.my.id

**Task-3 deliverable.** Author: teammate `edge-cache`.
Everything below is grounded in raw header evidence collected against the live
zone and against a faithful local emulator. Commands to reproduce are at the end.

---

## 0. TL;DR

Today the site caches only what Cloudflare caches **by file extension**:
`/_next/static/*`, `/uploads/*.webp`, `/assets/*.webp`, `/favicon.ico`.

The single class that costs real origin bandwidth — **`/_next/image`** — is
reported `cf-cache-status: DYNAMIC` on every request and is passed through
byte-for-byte, because its path has **no file extension** (the extension lives
in the `?url=` query string).

Three Cache Rules fix that. Rule 2 is the important one, and it is only safe
because of the specific ordering chosen here.

| # | Match | Action | Why |
|---|-------|--------|-----|
| 1 | `starts_with(http.request.uri.path, "/admin")` | Bypass cache | Origin already sends `no-store`; make it explicit |
| 2 | `http.request.uri.path eq "/_next/image"` | Eligible; Edge TTL `override_origin` 1 month; **Vary setting: `headers.accept` = `normalize`, `default` = `bypass`** | The bottleneck. See §2 |
| 3 | `starts_with(http.request.uri.path, "/_next/static/")` | Eligible; Edge TTL `override_origin` 1 year | Already cached; pins it against a future default change |

> **The published recommendation is Rule 2 ONLY — HTML is left alone.**
> Rule 1 is a safety guard, Rule 3 is a pin against future drift; neither moves
> the number. The headline AFTER figure in §4 (**26,303 B/pageview**, ~96% below
> the 690 KiB before) is measured with HTML on **default behaviour**, exactly as
> recommended here. §3 explains why caching HTML is *not* recommended: the `RSC`
> request header makes one URL return two different bodies.

---

## 1. Question (a) — why `/_next/image` is not cached, and the exact fix

### The finding

Cloudflare's default cache is **extension-based**, not MIME-based. The official
documentation states: *"Cloudflare only caches based on file extension and not
by MIME type."*

`/_next/image?url=%2Fassets%2Flogos%2Fits.webp&w=256&q=75` ends in `q=75` —
there is no extension on the **path**, so the default cache never considers it.

### Airtight discriminator

I probed two URLs on the same origin with the same 404 status and the same
Next.js 404 headers. Only the path extension differs:

| URL | Status | `cf-cache-status` |
|-----|--------|-------------------|
| `/_next/image/nonexistent-probe.webp` | 404 | **`BYPASS`** |
| `/_next/image/nonexistent-probe` | 404 | **`DYNAMIC`** |

`BYPASS` vs `DYNAMIC` is Cloudflare's own verdict: `.webp` on the path makes it
a cache **candidate** (which then bypasses for other reasons), while an
extensionless path is never a candidate at all. Same status code, same origin,
same headers — the extension is the only variable.

Confirmed a second way: `/assets/logos/its.webp` returns 200 and is cached;
`/assets/logos/its` (extensionless) returns 404 and is `DYNAMIC`.

### The fix

Cache Rules match on `http.request.uri.path`, which is a **path string match and
does not care about file extensions**. Matching `http.request.uri.path eq
"/_next/image"` makes the optimizer responses cache-eligible for the first time.

---

## 2. Question (b) — is caching `/_next/image` safe? **This is a real bug risk.**

### The hazard, stated plainly

`/_next/image` **content-negotiates on the `Accept` request header**. The same
URL legitimately returns two different bodies:

```
GET /_next/image?url=...0eb3c158...webp&w=640&q=75
  Accept: image/avif,image/webp,image/apng,image/*,*/*;q=0.8
  -> 200  Content-Type: image/webp  Content-Length: 23306  etag nk8d1tRZJef3TRJK...

  Accept: image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5
  -> 200  Content-Type: image/jpeg  Content-Length: 32068  etag duyvZzYh8Wjiujfd...
```

The response advertises this with **`Vary: Accept`**.

**But Cloudflare's Vary *cache-rule setting* is off by default.** The
documentation is explicit: *"If the `vary` object is omitted, this Cache Rules
Vary setting is turned off."* Nothing else in the default configuration adds
`Accept` to the cache key. Cloudflare's documented **default cache key** is the
full URL plus a fixed list of headers:

> `origin`, `x-http-method-override`, `x-http-method`, `x-method-override`,
> `x-forwarded-host`, `x-host`, `x-forwarded-scheme`, `x-original-url`,
> `x-rewrite-url`, `forwarded`

`accept` is **not** in that list. So unless Vary handling is configured, an
origin `Vary: Accept` does not participate in cache selection.

**Therefore:** if you add a Cache Rule that makes `/_next/image` eligible and
leave the cache key alone, the cache key is **the URL only**. The first visitor
to request that URL stores *their* format, and every subsequent visitor — no
matter what they asked for — receives it.

> **Correction (this revision).** An earlier draft of this section justified the
> claim with an experiment on `/uploads/news/*.webp` (`Vary: Origin`) that
> reportedly showed *no* cache split. That experiment was **confounded and its
> stated result does not reproduce**: `origin` is itself one of the ten headers
> in Cloudflare's default cache key, so a changing `Origin` splits the cache
> whether or not `Vary` is honoured. Re-measured, `Origin` **does** split the
> cache on an asset that sends only `Vary: Accept-Encoding` — proof that the
> split came from the default key, not from `Vary`.
>
> The conclusion is unchanged, but the evidence is now the documentation plus
> this clean control pair (see §2.1), not the confounded probe.

### 2.1 The clean control pair (why the default key, not `Vary`, is the mechanism)

The detector must be able to tell "cache split" from "no split". Two runs on the
**same** asset (`/uploads/home/2c86e48e-…webp`, which sends only `Vary: Origin`),
each on a fresh unique URL so the round starts cold, varying **one** header:

| Run | Header varied | In origin `Vary`? | In default cache key? | Result | Verdict |
|-----|---------------|-------------------|-----------------------|--------|---------|
| A | `Accept` | no | **no** | `MISS HIT HIT HIT HIT` | **no split** — detector can see "no split" |
| B | `Origin` | yes | **yes** | `MISS HIT MISS HIT HIT` | **split** — positive control fires |

Run A is the load-bearing one: changing `Accept` between `image/webp,…` and
`image/jpeg,…` does **not** create a second cache entry on an asset that does
not list `Accept` in `Vary`. So the detector is not merely always reporting
"splits". Run B proves the detector fires when a header genuinely does affect
selection — and `Origin` does so because it is in the **default cache key**, not
because of `Vary`.

Decisive cross-check: the same `Origin` split appears on
`/_next/static/chunks/2hd1w4ffak3yq.js`, which sends only
`Vary: Accept-Encoding` and **not** `Vary: Origin`. A split on an asset whose
`Vary` does not mention `Origin` can only come from the default cache key.

A negative control also behaves correctly: varying a header that is in *neither*
`Vary` *nor* the default key (`X-Zzz`) never splits the cache.

### Proven, not asserted

I built an emulator that reproduces Cloudflare's default (no Vary handling)
behaviour exactly (`proxy_ignore_headers Vary`), and ran the same URL twice:

```
MODE = url-only cache key   (the naive rule)
  A: Accept: ...image/webp...        -> 200  image/webp   MISS   23306 B
  B: Accept: image/jpeg,image/png... -> 200  image/webp   HIT    23306 B   <-- WRONG FORMAT
```

Visitor B asked for JPEG and was served **WebP**, from cache, with the WebP
ETag. A client that cannot decode WebP renders a broken image. This is silent:
the status is 200, the bytes are valid WebP, and the origin is never consulted
again for a month.

```
MODE = safe cache key
  A: Accept: ...image/webp...        -> 200  image/webp   MISS   23306 B
  B: Accept: image/jpeg,image/png... -> 200  image/jpeg   MISS   32068 B   <-- correct
```

### Important: this is NOT a theoretical risk on this site

- The origin **already** has WebP enabled (`next.config.ts` sets no
  `images.formats`, so Next.js defaults to `['image/webp']`).
- `image/avif` alone does **not** yield AVIF — AVIF is not enabled. So there are
  currently exactly **two** variants. That is *less* dangerous than three, but it
  still breaks every client that does not accept WebP.
- Roughly **31 `<img>` elements** on the homepage go through the optimizer, each
  with a 10-entry `srcSet`. A poisoned entry is served to every subsequent
  visitor of that exact `w=` variant.

### The safe alternative — and why `Vary for images` does NOT solve it

Cloudflare has a feature called **Vary for images**, and it is tempting. It does
not work here, for two independent reasons:

1. **It is Pro/Business/Enterprise only.** This zone is on Free.
2. **It requires the file extension in the PATH, not the query string.** The
   documentation is explicit: *"your image URLs must include the file extension
   in the path and not the query string. For example
   `https://example.com/image.jpg` is compatible but
   `https://example.com/index.php?file=image.jpg` is not."*

`/_next/image?url=...webp&w=640&q=75` is precisely the incompatible shape — the
extension is in the query string. **Vary for images cannot be used.**

The docs also warn: *"If the origin server sends `Vary: Accept` but does not
serve the set variant, the response is not cached and displays `BYPASS`."*

### Recommended fix, in order of preference

> **Correction (this revision) — plan availability.** An earlier draft of this
> section recommended a **custom Cache Key** with `accept` as a key component.
> That is **not executable on this zone**: custom Cache Key *Headers* are
> **Enterprise-only** (Cloudflare's cache-keys availability table: `Headers` =
> No / No / No / Yes for Free / Pro / Business / Enterprise). The zone
> `codebyreno.my.id` is on **Free**.
>
> The mechanism that *is* available on Free is the **`vary` setting on the Cache
> Rule itself**, which is a **separate** feature from custom cache keys.
> Cloudflare's Vary availability table is explicit: **Availability = Yes / Yes /
> Yes / Yes** for Free / Pro / Business / Enterprise.
>
> So Option A below is restated in terms of the `vary` object, not a custom cache
> key. Everything else is unchanged.

**Option A (recommended, and available on Free) — configure the Cache Rule's `vary` setting.**

Add a Cache Rule on `/_next/image` that is **Eligible for cache**, then set its
**Vary** setting to:

```json
"vary": {
  "default": { "action": "bypass" },
  "headers": {
    "accept": {
      "action": "normalize",
      "media_types": ["image/webp", "image/jpeg", "image/avif"]
    }
  }
}
```

Mechanics, from Cloudflare's own docs:

- The Vary setting is **off by default** — *"If the `vary` object is omitted,
  this Cache Rules Vary setting is turned off."* That is precisely why a bare
  URL-only rule is unsafe.
- Once configured, the origin's `Vary: Accept` **does** participate: *"Cloudflare
  does not vary every cached response just because Vary is configured in a Cache
  Rule. The origin response must include a `Vary` header."* `/_next/image`
  already sends `Vary: Accept`, so this is satisfied.
- `normalize` collapses the many real-world `Accept` strings into a small number
  of buckets (lowercase → strip whitespace → sort by q → strip parameters →
  drop anything not in `media_types`). A WebP-capable browser and a JPEG-only
  browser land in **different** buckets, so neither can ever be served the
  other's body.
- `default: bypass` is the fail-safe: any *other* header the origin ever adds to
  `Vary` will bypass cache instead of silently creating an unsafe variant.

`media_types` is an allowlist of at most 10 entries; the three above cover every
format Next.js's optimizer can emit. **If `images.formats` is ever changed to add
AVIF, add `image/avif` here** (it is already included above, so this is safe as
written).

Why this is safe: normalization preserves the *relative preference* among the
allowlisted media types. Two requests whose `Accept` values normalize to the same
string therefore express the same format preference, so the origin returns the
same body for both — sharing one cache entry is correct. Two requests that prefer
different formats normalize to different strings and land in different entries.
(The docs note Cloudflare may also *forward* the normalized value to the origin,
which makes the two agree by construction; that rewrite is tied to the
**Respect Strong ETags** setting. The safety argument above does not depend on
it.)

> **Caveat — not yet validated against real Cloudflare.** The `vary` semantics
> above are read from Cloudflare's documentation and mirrored by the local
> emulator's format-variant map; they have **not** been exercised on the live
> zone, because no Cache Rule has been installed there. When you install Rule 2,
> verify it the same way this project verified everything else: request the same
> `/_next/image` URL twice with a WebP-capable and a JPEG-only `Accept` and
> confirm you get `image/webp` and `image/jpeg` respectively with **different**
> `cf-cache-status` transitions. If you would rather not reason about
> normalization at all, use Option B.

**Option B (also available on Free, zero ambiguity) — key on the raw `Accept` header.**

Same Cache Rule, but `"accept": { "action": "passthrough" }` with
`default: bypass`. This uses the raw header value to select the cached version,
so it is **provably correct** — two different `Accept` strings can never collide.
The cost is more cache entries (one per distinct `Accept` string), so the hit
ratio is lower. On a Free plan this is still a large win, and it cannot be wrong.
Prefer this if you want the least reasoning about normalization semantics.

**Option C (best long-term, no cache-key cleverness) — remove the negotiation.**

Make the origin serve **one** format for a given URL, so `Vary: Accept` becomes
meaningless and the URL fully determines the body. Two ways:

1. Set `images.formats` explicitly and/or serve a fixed format, so the optimizer
   always returns WebP; then non-WebP clients are handled by the *page* markup
   (`<picture>` with a JPEG fallback) rather than by content negotiation.
2. Or bypass the optimizer for these assets — serve `/uploads/*.webp` and
   `/assets/*.webp` directly, which are already cached by extension and already
   cost ~0 origin uplink (measured 422 B/pageview). The optimizer is doing work
   the edge could do for free.

Option C is the most robust because it removes the fragile coupling entirely:
the current safe key depends on Next.js's negotiation matching the emulated
`map` exactly, and **if AVIF is ever enabled via `images.formats`, the
`map`-based key silently becomes wrong** and the poisoning returns.

**Do not ship a bare URL-only rule for `/_next/image`.** That is the failure
mode demonstrated above.

### Also note: `must-revalidate` and the TTL question

Next.js sends `Cache-Control: public, max-age=14400, must-revalidate` on
optimizer responses. Two interactions matter:

- **`must-revalidate`** does not prevent Cloudflare from caching. It requires
  revalidation once *stale*. With an Edge TTL of 4h it means the edge will
  revalidate after 4h rather than serving stale.
- **TTL precedence:** the origin's `max-age` and a Cache Rule TTL are not equal
  partners. A Cache Rule with Edge TTL **`override_origin`** *wins* — it ignores
  the origin's `Cache-Control` entirely. **`respect_origin`** defers to the
  origin's `max-age` when present. So:
  - Leave it on `respect_origin` → you get the origin's 4h.
  - Set `override_origin` to 1 month → you get 1 month, and the origin's
    `max-age=14400` is ignored.
  - The origin's `max-age` never *loses* to the default Browser Cache TTL in a
    way that shortens caching; rather, Cloudflare's 4h **Default Browser Cache
    TTL** overrides origin values that are **lower** than 4h (see §4).

Given the URLs contain `?w=` and `?q=` and the underlying files are immutable
UUID-named uploads, a long `override_origin` Edge TTL is safe **provided the
cache key is format-correct**. If you change image assets in place, purge.

---

## 3. Question (c) — HTML and the RSC payload share a URL

### The finding

`/` serves **two different bodies** depending on a request header, not the URL:

| Request | Result |
|---------|--------|
| `GET /` | 200, `text/html`, 175,907 B, sha256 `a66bd9edeb04d581…` |
| `GET /` + `RSC: 1` | 307 → `location: /?_rsc` |
| `GET /?_rsc` + `RSC: 1` | 200, `text/x-component`, 36,417 B, sha256 `df43292b48804581…` |
| `GET /?_rsc` (no `RSC`) | 200, `text/html`, 175,907 B, **byte-identical to `GET /`** |

The RSC response is also served with
`Cache-Control: s-maxage=60, stale-while-revalidate=31535940` and
`vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept-Encoding`.

### What is NOT the discriminator (measured)

I tested each router header **alone** against `/`:

| Request headers | Bytes | sha256 prefix |
|---|---|---|
| none | 175,907 | `a66bd9edeb04d581` |
| `Next-Router-State-Tree: …` | 175,907 | `a66bd9edeb04d581` |
| `Next-Router-Prefetch: 1` | 175,907 | `a66bd9edeb04d581` |
| `Next-Router-Segment-Prefetch: /news` | 175,907 | `a66bd9edeb04d581` |

All identical. **Only the `RSC` request header changes the body.** The `?_rsc`
query parameter alone does not — it returns the same HTML as `/`.

### The rule

Any HTML caching must **bypass whenever the `RSC` request header is present**,
and must key on the header, not on the query string. Keying on `$args` (the
query string) would be wrong in both directions: it would miss the cache for
`/?_rsc` (which is identical HTML to `/`) and it would not protect against
`RSC: 1` arriving on a plain `/`.

In Cloudflare Cache Rule terms: add a bypass condition such as
`http.request.headers["rsc"][0] ne ""` **before** the general HTML rule, or
exclude the HTML document from caching entirely.

### Should you cache the HTML at all?

> **RECOMMENDATION: no. Leave HTML on Cloudflare's default behaviour.** The
> published ruleset is the `/_next/image` Cache Rule (§2) **only**. The headline
> AFTER number in §4 (26,303 B/pageview) is measured with HTML *not* cached, so
> the recommendation and the number describe the same configuration.

Measured cost is **~27.5 KB of origin uplink per pageview** (the client sees
~176 KB; the origin sends it zstd-compressed, ratio 0.156). That is real but it
is **not** the dominant cost — `/_next/image` is. Two cautions:

1. The HTML is **per-user-ish**: `/news`, `/commissariat` and `/admin` all send
   `private, no-cache, no-store, max-age=0, must-revalidate` and are `DYNAMIC`.
   Caching those would leak data between visitors. **Any HTML rule must not
   override `no-store`.** Rule 1 in the TL;DR explicitly bypasses `/admin`.
2. `s-maxage=60` is already a sensible edge TTL. A modest win is available; the
   risk of getting the RSC bypass wrong is high. If you are not confident in the
   RSC condition, **leave HTML on the default behaviour** — you lose 27.5 KB and
   risk nothing.

For the record, the optimistic variant *is* measured in §4
(`--html-mode cache`, 0 B/pageview) and it is a further ~25.7 KB/pageview saving
— but it buys that saving by accepting the RSC mis-key risk described above, and
it is **not** what this document recommends shipping.

---

## 4. `cf-audit` table — BEFORE vs AFTER

Same auditing code both sides. `cf-cache-status` for the live edge,
`X-Edge-Cache` for the emulator.

### BEFORE — live Cloudflare edge

| class | warm1 | warm2 | warm3 | cold | bytes | content-type |
|---|---|---|---|---|---|---|
| html | DYNAMIC | DYNAMIC | DYNAMIC | DYNAMIC | 176,274 | text/html |
| next-image (Accept: webp) | DYNAMIC | DYNAMIC | DYNAMIC | DYNAMIC | 23,306 | image/webp |
| next-image (Accept: jpeg only) | DYNAMIC | DYNAMIC | DYNAMIC | DYNAMIC | 32,068 | image/jpeg |
| next-static-js | HIT | HIT | HIT | MISS | 5,584 | application/javascript |
| next-static-css | HIT | HIT | HIT | MISS | 3,607 | text/css |
| next-static-font | HIT | HIT | HIT | MISS | 23,108 | font/woff2 |
| uploads-webp | HIT | HIT | HIT | MISS | 113,752 | image/webp |
| uploads-proker-webp | MISS | MISS | HIT | MISS | 29,944 | image/webp |
| favicon | EXPIRED | EXPIRED | EXPIRED | MISS | 30,481 | image/x-icon |

Negotiation matrix on one URL: **2 distinct formats, 2 distinct ETags** —
flagged `ambiguous`.

### AFTER — emulator, RECOMMENDED ruleset (`--image-mode safe --html-mode off`)

HTML is left on default behaviour, as recommended in §3, so it is never cached
here — the `-` entries below are the emulator reporting no `X-Edge-Cache` header
at all, i.e. pass-through.

| class | warm1 | warm2 | warm3 | cold | bytes | content-type |
|---|---|---|---|---|---|---|
| html | - | - | - | - | 175,906 | text/html |
| next-image (Accept: webp) | HIT | HIT | HIT | MISS | 23,306 | image/webp |
| next-image (Accept: jpeg only) | HIT | HIT | HIT | MISS | 32,068 | image/jpeg |
| next-static-js | HIT | HIT | HIT | MISS | 5,584 | application/javascript |
| next-static-css | HIT | HIT | HIT | MISS | 3,607 | text/css |
| next-static-font | HIT | HIT | HIT | MISS | 23,108 | font/woff2 |
| uploads-webp | HIT | HIT | HIT | MISS | 113,752 | image/webp |
| uploads-proker-webp | HIT | HIT | HIT | MISS | 29,944 | image/webp |
| favicon | HIT | HIT | HIT | MISS | 30,481 | image/x-icon |

The `MISS` on the cold column is the deliberate query-string buster, not a
failure. Note the two `next-image` rows return **different bytes and different
content-types on the same URL** while both reporting `HIT` — that is the
format-aware cache key working, and it is the property §2 requires.

### AFTER — emulator, OPTIMISTIC variant (`--image-mode safe --html-mode cache`)

For the record only; **not** the recommendation. Caching the HTML collapses the
remaining cost to zero, because a cached document never reaches the origin:

| class | warm1 | warm2 | warm3 | cold | bytes |
|---|---|---|---|---|---|
| html | HIT | HIT | HIT | BYPASS | 175,906 |
| everything else | HIT | HIT | HIT | MISS | (as above) |

### Origin uplink per pageview — the headline comparison

**The pageview graph.** One desktop (1920px, DPR1) homepage view. The homepage
HTML carries 34 `<img>` elements, 31 of which go through `/_next/image`; each has
a 10-entry `srcSet` (w=256…3840) and the DPR1 desktop candidate is `w=640&q=75`
for all 31. Frozen asset list = **73 URLs**: 1 HTML + 19 `_next/static`
(js+css+woff2) + 22 `/uploads/*.webp` + 31 `/_next/image?...&w=640&q=75`.
Rebuild it from the live homepage:

```bash
curl -s https://genbijatim.codebyreno.my.id/ > /tmp/home.html
{
  echo "/"
  grep -o '/_next/static/[^"'"'"' \\]*\.\(js\|css\|woff2\)' /tmp/home.html
  grep -o '/uploads/[^"'"'"' \\]*\.webp' /tmp/home.html
  grep -o 'srcSet="[^"]*"' /tmp/home.html | sed 's/&amp;/\&/g' \
    | grep -o '/_next/image?url=[^ ]*w=640&q=75'
} | sort -u > /tmp/pvfull.txt   # expect 73 lines
```

**Boundary and counter, stated explicitly**, because the two paths cross
different containers:

| path under test | origin boundary | counter that moves | why |
|---|---|---|---|
| BEFORE (live Cloudflare) | `cloudflared` container | host veth **rx** | cloudflared decrypts the tunnel and writes into the Docker bridge, so the origin-side bytes arrive on the veth's rx |
| BEFORE (no edge, control) | `caddy` container | `caddy` `eth0` **tx** | nothing sits in front of Caddy, so Caddy's own egress IS the origin uplink |
| AFTER (emulator) | `caddy` container | `caddy` `eth0` **tx** | the emulator proxies `caddy:80` inside the bridge, so `cloudflared` is not involved at all |

For the emulator runs below the number quoted is **`caddy` `eth0` TX = origin
egress**, which is the correct counter for that path: a cache HIT never reaches
Caddy and therefore contributes zero. All runs: full 73-asset pageview
(1 HTML + 19 `_next/static` + 22 `/uploads/*.webp` + 31 `/_next/image`),
5 rounds, median, idle-baseline corrected, `curl --compressed`.

| run | configuration | origin egress / pageview | edge HITs |
|---|---|---|---|
| BEFORE (control) | straight to `http://caddy:80`, no edge | **6,179,785 B** (5,901 KiB) | 0/73 |
| EMULATED BEFORE | `--image-mode off --html-mode off` | **1,061,255 B** (1,036 KiB) | 41/73 |
| **AFTER RECOMMENDED** | `--image-mode safe --html-mode off` | **26,303 B** (25.7 KiB) | 72/73 |
| AFTER (confirm re-run) | `--image-mode safe --html-mode off` | **26,375 B** (25.8 KiB) | 72/73 |
| AFTER OPTIMISTIC | `--image-mode safe --html-mode cache` | **0 B** | 73/73 |

Reading these:

* **The control** (no edge at all) is 5,901 KiB/pageview — this is what the
  origin would serve if Cloudflare cached nothing.
* **EMULATED BEFORE** is 1,036 KiB/pageview. This is the state to compare
  against today's live site: the 41 assets Cloudflare already caches by
  extension are free, and the residual ~1 MB is the 31 optimizer images plus the
  HTML document.
* **AFTER RECOMMENDED is 25.7 KiB/pageview — a 97.5% cut against the emulated
  BEFORE and a 99.6% cut against the no-edge control.** It reproduces to within
  0.3% on an independent re-run (26,303 vs 26,375 B). The residual is the HTML
  document itself (origin-side zstd, ~27.5 KB) plus cheap revalidations — there
  are **no image bytes left**. This matches the independent Lead measurement
  shape (690.4 KiB → 20–30 KB expected).
* **The OPTIMISTIC variant is 0 B** — but see §3. It is only zero because the
  HTML is cached, which is the configuration this document does *not* recommend.
  It is reported for completeness, not as the headline.

### Per-request, on the dominant class

`/_next/image` `w=640&q=75`, 30 requests, idle-baseline corrected, `caddy eth0 TX`:

| | origin uplink per request | edge status |
|---|---|---|
| BEFORE (straight to Caddy) | **25,576 B** | (no edge) |
| AFTER (emulator, safe key) | **269 B** | 30/30 HIT |

**~99% reduction on the dominant class.** The residual ~269 B is the
idle-corrected noise floor of a live site plus the occasional revalidation — not
image bytes.

---

## 5. Fidelity notes and limitations

These are the ways the emulator differs from Cloudflare. They are stated so the
AFTER numbers are not over-read.

1. **`Vary` handling is inverted between nginx and Cloudflare.** nginx folds
   `Vary`-listed request headers into its cache key; Cloudflare does not. The
   emulator applies `proxy_ignore_headers Vary` on `/_next/image` so the cache
   key is exactly what the rule configures. Without this the emulator would look
   safe in every mode and the bug in §2 would be invisible.
2. **Cloudflare rewrites `max-age=0`.** The origin serves `/assets/*` and
   `/favicon.ico` with `Cache-Control: public, max-age=0`, yet the client sees
   `max-age=14400` and the edge reports `REVALIDATED`/`EXPIRED`. This is the
   **Default Browser Cache TTL of 4 hours**, which overrides origin values lower
   than it, plus the Free-plan minimum Edge Cache TTL of 2 hours. nginx has no
   such override, so the emulator applies the 2h floor explicitly **only** for
   the extensioned-asset location — never for `location /`, where ignoring
   `Cache-Control` would wrongly cache the `no-store` pages.
3. **nginx does not emit `Age`.** Cloudflare does. The audit reports `Age` where
   present and `-` otherwise.
4. **nginx does not understand `s-maxage`.** It reads only `max-age`, so the
   HTML `s-maxage=60` falls through to `proxy_cache_valid`. This lands on the
   same 60s by construction, but it is an accident of configuration, not
   parsing.
5. **Byte counts in the audit tables are DECODED**, not wire size — the audit
   client decompresses. The uplink figures in §4 are wire bytes read from the
   container counter.
6. **Cloudflare POP variance.** Probes from one host land on different POPs
   (observed MRS, SIN, FRA, CDG, HKG, NRT, SJC), so a warm probe can MISS on a
   fresh POP. The audit therefore reports a `sameColoHit` signal and a cold
   query-buster probe rather than trusting a single warm result.
7. **Request collapsing is emulated, not identical.** `proxy_cache_lock on`
   stands in for Cloudflare's request collapsing.
8. **The emulator sits in front of the real Caddy**, so the origin's own
   `Cache-Control` headers are byte-identical to production. The only variable
   under test is the caching layer.

---

## 6. Reproducing this

```bash
# Start the emulator — RECOMMENDED ruleset. `--html-mode off` is the DEFAULT
# because §3 advises leaving HTML alone; the published AFTER number comes from it.
bash scripts/bandwidth-test/edge/run-edge.sh start --image-mode safe --html-mode off --port 18081

# Audit live Cloudflare (BEFORE)
node scripts/bandwidth-test/edge/cf-audit.mjs --json scripts/bandwidth-test/edge/cf-audit-live.json

# Audit the emulator (AFTER)
bash scripts/bandwidth-test/edge/run-edge.sh audit

# Prove the format-poisoning bug
bash scripts/bandwidth-test/edge/run-edge.sh purge --image-mode url
bash scripts/bandwidth-test/edge/probe-image-format.sh     # B receives image/webp  <-- BUG
bash scripts/bandwidth-test/edge/run-edge.sh purge --image-mode safe
bash scripts/bandwidth-test/edge/probe-image-format.sh     # B receives image/jpeg  <-- correct

# Measure origin uplink per pageview, BEFORE vs AFTER (caddy eth0 TX)
bash scripts/bandwidth-test/edge/measure-egress.sh --target http://caddy:80 \
  --pageview /tmp/pvfull.txt --rounds 5 --label before
bash scripts/bandwidth-test/edge/run-edge.sh purge --image-mode safe --html-mode off
bash scripts/bandwidth-test/edge/measure-egress.sh --target http://edge-emulator:18081 \
  --pageview /tmp/pvfull.txt --rounds 5 --label after-recommended
bash scripts/bandwidth-test/edge/run-edge.sh purge --image-mode safe --html-mode cache
bash scripts/bandwidth-test/edge/measure-egress.sh --target http://edge-emulator:18081 \
  --pageview /tmp/pvfull.txt --rounds 5 --label after-optimistic

# Tear down (removes ONLY the emulator container)
bash scripts/bandwidth-test/edge/run-edge.sh stop
```

Image modes: `safe` (recommended), `accept` (raw `Accept` in the key),
`url` (deliberately unsafe — reproduces the bug), `off` (today's behaviour).
HTML modes: `off` (default, recommended — HTML on Cloudflare's default
behaviour), `cache` (optimistic variant, kept for the record).

`/tmp/pvfull.txt` is the frozen 73-asset pageview graph (1 HTML + 19
`_next/static` + 22 `/uploads/*.webp` + 31 `/_next/image`). Rebuild it from the
live homepage with the snippet in §4; keep it fixed so before/after compare the
same work.
