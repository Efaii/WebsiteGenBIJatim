#!/usr/bin/env node
// realistic-load.mjs — concurrent "real visitor" load generator with browser-like
// Accept negotiation, built to prove (or falsify) a Cloudflare Cache Rule for
// /_next/image.
//
// WHY THIS EXISTS (and how it differs from ../harness/harness.mjs)
// ---------------------------------------------------------------------------
// harness.mjs is a synthetic fetcher: every request sends the same Accept header
// (`image/avif,image/webp,...`). That is fine for measuring raw page weight, but
// it is blind to the ONE thing that makes caching /_next/image dangerous:
//
//     Next.js negotiates the response FORMAT from the request's Accept header.
//     A WebP-capable client gets image/webp; a JPEG-only client gets image/jpeg.
//     Measured live on this site (w=640, source 773,698 B):
//         Accept image/avif,image/webp,... -> 200 image/webp   88,182 B
//         Accept image/jpeg,image/png,...  -> 200 image/jpeg   75,912 B
//     Both carry `Vary: Accept` and both are currently cf-cache-status DYNAMIC.
//
// If a Cache Rule caches that response under a key that ignores `Vary: Accept`,
// the JPEG-only client will be served image/webp. That is CACHE POISONING: the
// browser asked for a format it may not be able to decode, and it silently gets
// the wrong bytes. It is a correctness failure, not a performance regression, and
// it is invisible to a single-Accept generator.
//
// So this generator:
//   1. splits the simulated population into Accept profiles (default mixed:
//      90% WebP-capable / 10% JPEG-only, evenly interleaved and deterministic),
//   2. sends the profile's real Accept header on every image request,
//   3. records the Content-Type that actually came back per profile, and
//   4. counts and loudly reports every image response whose Content-Type does not
//      match what the client's Accept profile should have produced.
//
// The poisoning counter is the most important number this tool produces. Speed
// numbers are worthless if the cache rule serves the wrong image format.
//
// BYTES ARE WIRE BYTES. We use node:http/https directly (no global fetch), so
// gzip/br bodies are NOT transparently inflated: summed chunk lengths equal a
// browser's `encodedDataLength`. The site's HTML is ~176 KB decoded but ~20 KB on
// the wire; on a test whose subject is a ~20 Mbps VPS uplink, decoded bytes are
// the wrong unit.
//
// CONNECTION MODEL. Browser-like: each virtual visitor holds at most
// `--concurrency` (default 6) parallel requests, exactly as Chrome does per host.
// All visitors share one keep-alive agent so sockets are reused across pageviews
// instead of being torn down and rebuilt every wave — without that, 300 visitors
// x 6 = 1800 fresh sockets per wave burns through the local ephemeral port range
// and the generator itself becomes the error source. Any error that IS local
// (EADDRINUSE/EADDRNOTAVAIL/ENOBUFS/EMFILE) is classified as `local_socket`, not
// blamed on the origin, so client-side exhaustion is visible rather than
// disguised as an origin failure.
//
// Usage:
//   node realistic-load.mjs --users 300 --accept-profile mixed --warm \
//        --duration 25 --think 300 --label before-300-warm --out results/x.json
//
// Run with --help for the full option list. Exit code is 0 even when requests
// fail: failures are recorded, not thrown.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import https from 'node:https';
import { classifyNetError } from '../harness/wire.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_BASE = 'https://genbijatim.codebyreno.my.id';
// The graph captured by harness/extract-graph.mjs; 54 assets, wire bytes.
const DEFAULT_GRAPH = resolve(HERE, '../harness/graphs/homepage-1920-wire.json');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The two Accept headers that matter. These are the literal strings a real
// Chrome sends, not approximations — the whole measurement depends on the origin
// (and Cloudflare) seeing exactly what a browser would send.
export const ACCEPT_PROFILES = {
  webp: 'image/avif,image/webp,image/apng,image/svg+xml,*/*;q=0.8',
  jpeg: 'image/jpeg,image/png,image/*,*/*;q=0.8',
};
export const DOCUMENT_ACCEPT =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7';

// What the ORIGIN returns for each profile (measured live, see header comment).
// A response outside this set is a deviation worth counting.
const EXPECTED_IMAGE_TYPES = {
  webp: ['image/webp', 'image/avif'],
  jpeg: ['image/jpeg', 'image/png'],
};
const MODERN_TYPES = ['image/webp', 'image/avif'];

const SAMPLE_CAP = 500_000;

// ---------------------------------------------------------------- CLI ------
export function parseArgs(argv) {
  const o = {
    base: DEFAULT_BASE,
    graph: DEFAULT_GRAPH,
    users: 50,
    duration: 30,
    think: 0,
    acceptProfile: 'mixed',
    warm: false,
    repeat: true,
    out: null,
    label: '',
    concurrency: 6,
    timeout: 20000,
    includeVideo: true,
    quiet: false,
    jsonOnly: false,
    render: null,
  };
  const num = (v, name) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a non-negative number, got ${v}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base') o.base = argv[++i];
    else if (a === '--graph') o.graph = argv[++i];
    else if (a === '--users') o.users = num(argv[++i], 'users');
    else if (a === '--duration') o.duration = num(argv[++i], 'duration');
    else if (a === '--think') o.think = num(argv[++i], 'think');
    else if (a === '--accept-profile') o.acceptProfile = argv[++i];
    else if (a === '--warm') o.warm = true;
    else if (a === '--cold') o.warm = false;
    else if (a === '--once') o.repeat = false;
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--label') o.label = argv[++i];
    else if (a === '--concurrency') o.concurrency = Math.max(1, num(argv[++i], 'concurrency'));
    else if (a === '--timeout') o.timeout = num(argv[++i], 'timeout');
    else if (a === '--no-video') o.includeVideo = false;
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--json-only') o.jsonOnly = true;
    else if (a === '--render') o.render = argv[++i];
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.users) throw new Error('--users must be >= 1');
  if (!o.base) throw new Error('--base must not be empty');
  if (!['webp', 'jpeg', 'mixed'].includes(o.acceptProfile))
    throw new Error(`--accept-profile must be webp|jpeg|mixed, got ${o.acceptProfile}`);
  return o;
}

// ------------------------------------------------------------- helpers -----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isImageKind = (kind) => /^image/.test(kind);

/**
 * Assign an Accept profile to each of N virtual visitors.
 * Deterministic so BEFORE and AFTER runs are strictly comparable, and evenly
 * interleaved so a run that is cut short still contains both populations.
 * `mixed` = 90% webp / 10% jpeg, with at least one jpeg visitor even for
 * tiny smoke runs (otherwise the poisoning counter would never be exercised).
 */
export function assignProfiles(users, mode) {
  if (mode === 'webp' || mode === 'jpeg') return Array.from({ length: users }, () => mode);
  const jpegCount = Math.max(1, Math.round(users * 0.1));
  const out = [];
  for (let i = 1; i <= users; i++) {
    const before = Math.floor(((i - 1) * jpegCount) / users);
    const after = Math.floor((i * jpegCount) / users);
    out.push(after > before ? 'jpeg' : 'webp');
  }
  return out;
}

/** Header bag a real browser would send for this asset kind + Accept profile. */
export function headersForRequest(kind, profile) {
  const img = isImageKind(kind);
  const accept = img ? ACCEPT_PROFILES[profile] : kind === 'document' ? DOCUMENT_ACCEPT : '*/*';
  const dest = img
    ? 'image'
    : kind === 'document'
      ? 'document'
      : kind === 'js'
        ? 'script'
        : kind === 'css'
          ? 'style'
          : kind === 'font'
            ? 'font'
            : /^video/.test(kind)
              ? 'video'
              : 'empty';
  const mode = kind === 'document' ? 'navigate' : kind === 'font' ? 'cors' : 'no-cors';
  const h = {
    'user-agent': UA,
    accept,
    'accept-encoding': 'gzip, deflate, br',
    'accept-language': 'en-US,en;q=0.9',
    'sec-fetch-dest': dest,
    'sec-fetch-mode': mode,
    'sec-fetch-site': kind === 'document' ? 'none' : 'same-origin',
  };
  if (kind === 'document') h['upgrade-insecure-requests'] = '1';
  return h;
}

/**
 * Client-side resource exhaustion must never be reported as an origin failure.
 * EADDRINUSE/EADDRNOTAVAIL on a Windows box at 1800 concurrent sockets means WE
 * ran out of ephemeral ports, not that the site went down.
 */
function classify(err) {
  const chain = [];
  for (let e = err; e && chain.length < 5; e = e.cause) chain.push(e);
  const msg = chain.map((e) => `${e?.name || ''} ${e?.code || ''} ${e?.message || ''}`).join(' | ');
  if (/EADDRINUSE|EADDRNOTAVAIL|ENOBUFS|EMFILE|ENFILE/.test(msg)) return 'local_socket';
  return classifyNetError(err);
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  if (!items.length) return out;
  const n = Math.max(1, Math.min(Number(limit) || 1, items.length));
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (true) {
        const idx = i++;
        if (idx >= items.length) return;
        try {
          out[idx] = await worker(items[idx], idx);
        } catch (err) {
          out[idx] = { error: 'other', error_message: String(err?.message || err) };
        }
      }
    }),
  );
  return out;
}

// ------------------------------------------------------- one raw request ----
/**
 * GET a URL and count RAW bytes on the wire (no transparent decompression).
 * Never rejects. Redirects are followed (max 5) so an edge http->https redirect
 * is not miscounted as a non-200.
 */
function requestOnce(url, headers, timeoutMs, agent, depth = 0) {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      resolvePromise({ ...r, latency_ms: Number((performance.now() - t0).toFixed(2)) });
    };
    let u;
    try {
      u = new URL(url);
    } catch (err) {
      return finish({ status: 0, bytes: 0, headers: {}, error: 'other', error_message: `bad url: ${err.message}` });
    }
    const mod = u.protocol === 'https:' ? https : http;
    let req;
    try {
      req = mod.request(u, { method: 'GET', headers, agent }, (res) => {
        const status = res.statusCode;
        if (status >= 300 && status < 400 && res.headers.location && depth < 5) {
          res.resume();
          const next = new URL(res.headers.location, url).href;
          return requestOnce(next, headers, timeoutMs, agent, depth + 1).then((r) =>
            finish({ ...r, redirected: depth + 1 }),
          );
        }
        let wire = 0;
        res.on('data', (c) => {
          wire += c.length;
        });
        res.on('end', () =>
          finish({ status, bytes: wire, headers: res.headers, error: null, error_message: null }),
        );
        res.on('aborted', () =>
          finish({ status: 0, bytes: wire, headers: res.headers, error: 'connection', error_message: 'response aborted' }),
        );
        res.on('error', (err) =>
          finish({ status: 0, bytes: wire, headers: res.headers || {}, error: classify(err), error_message: String(err?.message || err) }),
        );
      });
    } catch (err) {
      return finish({ status: 0, bytes: 0, headers: {}, error: classify(err), error_message: String(err?.message || err) });
    }
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on('error', (err) =>
      finish({ status: 0, bytes: 0, headers: {}, error: classify(err), error_message: String(err?.message || err) }),
    );
    req.end();
  });
}

// ------------------------------------------------------------ metrics ------
export class Metrics {
  constructor() {
    this.total_requests = 0;
    this.total_bytes = 0;
    this.status_distribution = {};
    this.cf_cache_status_distribution = {};
    this.cf_cache_status_bytes = {};
    this.kind_distribution = {};
    this.kind_bytes = {};
    this.cf_by_kind = {};
    this.cf_bytes_by_kind = {};
    this.content_type_distribution = {};
    this.content_type_by_profile = {};
    this.error_distribution = {};
    this.error_messages = {};
    this.latencies = [];
    this.latency_seen = 0;
    this.sampled = false;
    this.pageviews_completed = 0;
    this.pageviews_failed = 0;
    this.html_bytes = 0;
    this.html_cf_cache_status = {};
    // --- format correctness (the point of the exercise) ---
    this.image_requests = 0;
    this.format_checked = 0;
    this.poisoning_events = 0;
    this.downgrade_events = 0;
    this.unexpected_format_events = 0;
    this.poisoning_by_path = {};
    this.poisoning_examples = [];
    this.downgrade_examples = [];
    this.image_by_profile = {};
    // --- the cache rule's target ---
    this.next_image = { total: 0, hit: 0, miss: 0, dynamic: 0, revalidated: 0, expired: 0, other: 0 };
    // --- Cloudflare colo attribution -------------------------------------
    // Each colo has its OWN cache, so a colo that has not yet seen a URL reports
    // MISS even though the rule is working. Tracking CF-RAY lets us separate
    // "the rule failed" from "this colo was never warmed" (see README/verification).
    this.colos = {};
    this.next_image_by_colo = {};
    this.colos_seen = new Set();
    // /_next/image stats restricted to requests arriving at a colo we had
    // already seen earlier in the run (i.e. a colo that had a chance to warm).
    this.next_image_warm_colo = { total: 0, hit: 0, miss: 0, dynamic: 0, revalidated: 0, expired: 0, other: 0 };
    this.per_pageview = [];
    this.per_user = [];
  }

  record(kind, r, profile, path) {
    this.total_requests++;
    this.total_bytes += r.bytes;
    this.kind_distribution[kind] = (this.kind_distribution[kind] || 0) + 1;
    this.kind_bytes[kind] = (this.kind_bytes[kind] || 0) + r.bytes;

    if (r.status === 0) {
      const e = r.error || 'other';
      this.error_distribution[e] = (this.error_distribution[e] || 0) + 1;
      const key = `${e}: ${String(r.error_message || '').slice(0, 140)}`;
      this.error_messages[key] = (this.error_messages[key] || 0) + 1;
    } else {
      const s = String(r.status);
      this.status_distribution[s] = (this.status_distribution[s] || 0) + 1;
    }

    const cf = (r.headers && r.headers['cf-cache-status']) || '-';
    this.cf_cache_status_distribution[cf] = (this.cf_cache_status_distribution[cf] || 0) + 1;
    this.cf_cache_status_bytes[cf] = (this.cf_cache_status_bytes[cf] || 0) + r.bytes;
    this.cf_by_kind[kind] = this.cf_by_kind[kind] || {};
    this.cf_by_kind[kind][cf] = (this.cf_by_kind[kind][cf] || 0) + 1;
    // Bytes per (kind, cf-cache-status). Needed because "origin-reaching bytes"
    // is NOT the same as "client bytes of that kind" once a rule makes the kind
    // cacheable: a HIT is served by the edge and never crosses the origin uplink.
    // Without this, the AFTER figure is inflated by the very bytes the rule saved.
    this.cf_bytes_by_kind[kind] = this.cf_bytes_by_kind[kind] || {};
    this.cf_bytes_by_kind[kind][cf] = (this.cf_bytes_by_kind[kind][cf] || 0) + r.bytes;

    const ct = ((r.headers && r.headers['content-type']) || '').split(';')[0].trim().toLowerCase();
    if (ct) {
      this.content_type_distribution[ct] = (this.content_type_distribution[ct] || 0) + 1;
      this.content_type_by_profile[profile] = this.content_type_by_profile[profile] || {};
      this.content_type_by_profile[profile][ct] = (this.content_type_by_profile[profile][ct] || 0) + 1;
    }

    if (kind === 'document' && r.status !== 0) {
      this.html_cf_cache_status[cf] = (this.html_cf_cache_status[cf] || 0) + 1;
      if (r.status === 200) this.html_bytes += r.bytes;
    }

    // Latency reservoir: a 500-user run can produce millions of samples.
    this.latency_seen++;
    if (this.latencies.length < SAMPLE_CAP) this.latencies.push(r.latency_ms);
    else {
      this.sampled = true;
      const j = Math.floor(Math.random() * this.latency_seen);
      if (j < SAMPLE_CAP) this.latencies[j] = r.latency_ms;
    }

    // --- Cloudflare colo attribution ---
    // CF-RAY looks like `8f2a1b3c4d5e6f70-HKG`. The suffix is the colo IATA code.
    const ray = (r.headers && (r.headers['cf-ray'] || r.headers['CF-RAY'])) || '';
    const colo = typeof ray === 'string' && ray.includes('-') ? ray.split('-').pop().trim().toUpperCase() : 'UNKNOWN';
    this.colos[colo] = this.colos[colo] || { requests: 0, bytes: 0, hit: 0, miss: 0, dynamic: 0, other: 0 };
    this.colos[colo].requests++;
    this.colos[colo].bytes += r.bytes;
    if (cf === 'HIT') this.colos[colo].hit++;
    else if (cf === 'MISS') this.colos[colo].miss++;
    else if (cf === 'DYNAMIC') this.colos[colo].dynamic++;
    else this.colos[colo].other++;
    const seenBefore = this.colos_seen.has(colo);
    this.colos_seen.add(colo);

    if (path && path.startsWith('/_next/image')) {
      const k = cf.toLowerCase();
      this.next_image.total++;
      if (k in this.next_image) this.next_image[k]++;
      else this.next_image.other++;

      this.next_image_by_colo[colo] = this.next_image_by_colo[colo] || {
        total: 0,
        hit: 0,
        miss: 0,
        dynamic: 0,
        revalidated: 0,
        expired: 0,
        other: 0,
      };
      const nc = this.next_image_by_colo[colo];
      nc.total++;
      if (k in nc) nc[k]++;
      else nc.other++;

      // A colo we had already seen has had at least one chance to fill.
      if (seenBefore) {
        this.next_image_warm_colo.total++;
        if (k in this.next_image_warm_colo) this.next_image_warm_colo[k]++;
        else this.next_image_warm_colo.other++;
      }
    }

    if (isImageKind(kind) && r.status === 200) {
      this.image_requests++;
      this.image_by_profile[profile] = (this.image_by_profile[profile] || 0) + 1;
      if (ct) {
        this.format_checked++;
        const cls = classifyImageFormat(profile, ct);
        if (cls === 'poisoned') {
          this.poisoning_events++;
          const key = path || '(unknown)';
          const rec = (this.poisoning_by_path[key] = this.poisoning_by_path[key] || {
            path: key,
            count: 0,
            client_profile: profile,
            served_content_type: ct,
            cf_cache_status: cf,
          });
          rec.count++;
          if (this.poisoning_examples.length < 20) {
            this.poisoning_examples.push({ path: key, client_profile: profile, served_content_type: ct, cf_cache_status: cf, status: r.status });
          }
        } else if (cls === 'downgrade') {
          this.downgrade_events++;
          if (this.downgrade_examples.length < 10) {
            this.downgrade_examples.push({ path: path || '(unknown)', client_profile: profile, served_content_type: ct, cf_cache_status: cf });
          }
        } else if (cls === 'unexpected') {
          this.unexpected_format_events++;
        }
      }
    }
  }

  summary() {
    const sorted = this.latencies.slice().sort((a, b) => a - b);
    const mean = sorted.length ? sorted.reduce((s, v) => s + v, 0) / sorted.length : null;
    const errors = Object.values(this.error_distribution).reduce((s, v) => s + v, 0);
    const non200 = Object.entries(this.status_distribution)
      .filter(([k]) => k !== '200')
      .reduce((s, [, v]) => s + v, 0);
    return {
      latency_ms: {
        min: sorted.length ? sorted[0] : null,
        p50: percentile(sorted, 50),
        p90: percentile(sorted, 90),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        max: sorted.length ? sorted[sorted.length - 1] : null,
        mean: mean == null ? null : Number(mean.toFixed(2)),
        samples: sorted.length,
        sampled: this.sampled,
      },
      errors,
      timeouts: this.error_distribution.timeout || 0,
      connection_errors: this.error_distribution.connection || 0,
      dns_errors: this.error_distribution.dns || 0,
      local_socket_errors: this.error_distribution.local_socket || 0,
      other_errors: this.error_distribution.other || 0,
      non_200: non200,
      ok: this.status_distribution['200'] || 0,
    };
  }
}

/**
 * The core correctness decision. Given the Accept profile the client actually
 * sent, what should the origin have returned — and did it?
 *
 * Only the RASTER PHOTO formats are negotiated by the Next.js optimizer
 * (webp/avif vs jpeg/png). Everything else that is still an image — svg, x-icon,
 * gif — is served verbatim and is accepted by BOTH profiles (`image/*` in the
 * jpeg profile covers them), so it is never a mismatch.
 *
 *   poisoned   the client sent a JPEG-only Accept and received a modern format
 *              (webp/avif). This is the cache-poisoning event. It means a cached
 *              response was served to a client whose Accept did not ask for it.
 *   downgrade  a WebP-capable client received JPEG/PNG. Not a correctness
 *              failure (JPEG is universally decodable) but it means the
 *              optimisation was lost — worth reporting, never alarming.
 *   unexpected a non-image content-type where an image was requested.
 */
export function classifyImageFormat(profile, contentType) {
  const ct = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (!ct.startsWith('image/')) return 'unexpected';
  const expected = EXPECTED_IMAGE_TYPES[profile];
  if (expected && expected.includes(ct)) return 'ok';
  // Not a negotiated format (svg, x-icon, gif, ...): served as-is to everyone.
  if (!MODERN_TYPES.includes(ct) && ct !== 'image/jpeg' && ct !== 'image/png') return 'ok';
  if (profile === 'jpeg' && MODERN_TYPES.includes(ct)) return 'poisoned';
  if (profile === 'webp' && (ct === 'image/jpeg' || ct === 'image/png')) return 'downgrade';
  return 'unexpected';
}

// ------------------------------------------------------------- warming -----
/**
 * Prime every distinct URL once before the measured run ("warm" = the steady
 * state a real site is in after a few visitors; "cold" = the first visitors).
 *
 * Image URLs are primed for EVERY profile present in the run, not just one: a
 * cache rule that keys on `Vary: Accept` creates one entry per format, and a
 * warm-up that only primes the WebP entry would leave the JPEG entry cold in
 * both BEFORE and AFTER, hiding half the effect. This is applied identically to
 * both runs, so the comparison stays matched.
 */
async function warmUp(plan, profiles) {
  const wanted = profiles.includes('jpeg') ? ['webp', 'jpeg'] : ['webp'];
  const jobs = [];
  const seen = new Set();
  for (const a of plan.assets) {
    const key = `${a.kind}\u0000${a.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (isImageKind(a.kind)) for (const p of wanted) jobs.push({ ...a, profile: p });
    else jobs.push({ ...a, profile: wanted[0] });
  }
  await requestOnce(plan.pageUrl, headersForRequest('document', profiles[0]), plan.timeout, plan.agent);
  await mapLimit(jobs, plan.concurrency, (j) =>
    requestOnce(j.url, headersForRequest(j.kind, j.profile), plan.timeout, plan.agent),
  );
  return jobs.length + 1;
}

// ------------------------------------------------------------- the run -----
async function runUser(userId, profile, plan, metrics, deadline) {
  const user = { user: userId, accept_profile: profile, pageviews: 0, failed_pageviews: 0, requests: 0, bytes: 0 };
  let first = true;
  while (true) {
    if (!first) {
      if (!plan.repeat) break;
      if (plan.think > 0) await sleep(plan.think);
    }
    if (performance.now() >= deadline) break;
    first = false;

    const pvStart = performance.now();
    const pvBytesBefore = metrics.total_bytes;
    const pvReqBefore = metrics.total_requests;

    const htmlRes = await requestOnce(plan.pageUrl, headersForRequest('document', profile), plan.timeout, plan.agent);
    metrics.record('document', htmlRes, profile, plan.pagePath);
    user.requests++;
    user.bytes += htmlRes.bytes;

    if (htmlRes.status === 0 || htmlRes.status >= 400) {
      metrics.pageviews_failed++;
      user.failed_pageviews++;
      continue;
    }

    const results = await mapLimit(plan.assets, plan.concurrency, async (asset) => {
      const r = await requestOnce(asset.url, headersForRequest(asset.kind, profile), plan.timeout, plan.agent);
      metrics.record(asset.kind, r, profile, asset.path);
      return r;
    });
    for (const r of results) {
      user.requests++;
      user.bytes += r?.bytes || 0;
    }

    metrics.pageviews_completed++;
    user.pageviews++;
    if (metrics.per_pageview.length < 20000) {
      metrics.per_pageview.push({
        user: userId,
        accept_profile: profile,
        ms: Number((performance.now() - pvStart).toFixed(1)),
        requests: metrics.total_requests - pvReqBefore,
        bytes: metrics.total_bytes - pvBytesBefore,
      });
    }
    if (performance.now() >= deadline) break;
  }
  metrics.per_user.push(user);
}

export async function runLoad(graph, opts) {
  const base = String(opts.base).replace(/\/+$/, '') || opts.base;
  const g = new URL(graph.page_url);
  const pagePath = g.pathname + g.search;
  const pageUrl = new URL(pagePath, base).href;

  const allAssets = (graph.assets || []).map((a) => ({
    path: a.path,
    kind: a.kind,
    url:
      new URL(a.path, base).origin === new URL(base).origin
        ? new URL(a.path, base).href
        : new URL(new URL(a.path).pathname + new URL(a.path).search, base).href,
  }));
  const assets = opts.includeVideo ? allAssets : allAssets.filter((a) => !/^video/.test(a.kind));

  const profiles = assignProfiles(opts.users, opts.acceptProfile);
  const maxSockets = Math.max(64, opts.users * opts.concurrency);
  const agentOpts = { keepAlive: true, keepAliveMsecs: 1000, maxSockets, maxFreeSockets: 256, timeout: 60000 };
  const agents = { https: new https.Agent(agentOpts), http: new http.Agent(agentOpts) };

  const plan = {
    pageUrl,
    pagePath,
    assets,
    repeat: opts.repeat,
    think: opts.think,
    timeout: opts.timeout,
    concurrency: opts.concurrency,
    // One shared keep-alive agent for the whole run: sockets are reused across
    // pageviews instead of being rebuilt every wave (see the connection-model
    // note in the header — this is what stops the generator from exhausting the
    // local ephemeral port range at 300x6 concurrent sockets).
    agent: base.startsWith('https') ? agents.https : agents.http,
  };

  const metrics = new Metrics();
  const startedAt = new Date();

  let warmupRequests = 0;
  if (opts.warm) {
    if (!opts.quiet && !opts.jsonOnly) console.error(`warming ${assets.length} distinct assets (both Accept variants for images) ...`);
    warmupRequests = await warmUp(plan, profiles);
  }

  const t0 = performance.now();
  const deadline = t0 + opts.duration * 1000;

  await Promise.all(
    Array.from({ length: opts.users }, (_, i) => runUser(i + 1, profiles[i], plan, metrics, deadline)),
  );

  const wallMs = performance.now() - t0;
  const s = metrics.summary();
  const secs = wallMs / 1000;
  const mbps = secs > 0 ? (metrics.total_bytes * 8) / secs / 1e6 : null;

  const jpegUsers = profiles.filter((p) => p === 'jpeg').length;
  const ni = metrics.next_image;
  const niCacheable = ni.hit + ni.miss + ni.expired + ni.revalidated;

  return {
    label: opts.label || null,
    base,
    graph_source: opts.graph,
    page_url_target: pageUrl,
    page_url_graph: graph.page_url,
    viewport: graph.viewport ?? null,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    wall_clock_ms: Number(wallMs.toFixed(1)),
    wall_clock_s: Number(secs.toFixed(2)),
    config: {
      users: opts.users,
      duration_s: opts.duration,
      think_ms: opts.think,
      accept_profile: opts.acceptProfile,
      warm: opts.warm,
      cold: !opts.warm,
      repeat: opts.repeat,
      concurrency_per_user: opts.concurrency,
      timeout_ms: opts.timeout,
      asset_count: assets.length,
      wire_bytes: true,
      include_video: opts.includeVideo,
      profiles: { webp: profiles.filter((p) => p === 'webp').length, jpeg: jpegUsers },
      agent_max_sockets: maxSockets,
    },
    requests: {
      total: metrics.total_requests,
      ok: s.ok,
      errors: s.errors,
      timeouts: s.timeouts,
      connection_errors: s.connection_errors,
      dns_errors: s.dns_errors,
      local_socket_errors: s.local_socket_errors,
      other_errors: s.other_errors,
      non_200: s.non_200,
      per_second: secs > 0 ? Number((metrics.total_requests / secs).toFixed(2)) : null,
      status_distribution: metrics.status_distribution,
      cf_cache_status_distribution: metrics.cf_cache_status_distribution,
      cf_cache_status_bytes: metrics.cf_cache_status_bytes,
      cf_by_kind: metrics.cf_by_kind,
      cf_bytes_by_kind: metrics.cf_bytes_by_kind,
      kind_distribution: metrics.kind_distribution,
      kind_bytes: metrics.kind_bytes,
      content_type_distribution: metrics.content_type_distribution,
      content_type_by_profile: metrics.content_type_by_profile,
      error_distribution: metrics.error_distribution,
      error_messages: metrics.error_messages,
    },
    bytes: {
      total: metrics.total_bytes,
      html_total: metrics.html_bytes,
      per_pageview_avg: metrics.pageviews_completed ? Math.round(metrics.total_bytes / metrics.pageviews_completed) : null,
      mbps: mbps == null ? null : Number(mbps.toFixed(3)),
      by_kind: metrics.kind_bytes,
      next_image_total: metrics.kind_bytes['image-srcset'] || 0,
    },
    throughput_mbps: mbps == null ? null : Number(mbps.toFixed(3)),
    latency_ms: s.latency_ms,
    pageviews: {
      completed: metrics.pageviews_completed,
      failed: metrics.pageviews_failed,
      per_second: secs > 0 ? Number((metrics.pageviews_completed / secs).toFixed(3)) : null,
      avg_ms: metrics.per_pageview.length
        ? Number((metrics.per_pageview.reduce((a, p) => a + p.ms, 0) / metrics.per_pageview.length).toFixed(1))
        : null,
    },
    html_cf_cache_status: metrics.html_cf_cache_status,
    // Cloudflare routes connections from one client across several colos, and
    // EACH COLO HAS ITS OWN CACHE. A colo that has not yet seen a URL reports
    // MISS even when the rule is working perfectly. So the whole-run hit rate is
    // diluted by design; `next_image_warm_colo` restricts the same metric to
    // requests that landed on a colo already seen earlier in the run, which is
    // the closest available proxy for "the rule as experienced by a warmed edge".
    colos: {
      seen: Array.from(metrics.colos_seen).sort(),
      count: metrics.colos_seen.size,
      by_colo: metrics.colos,
      next_image_by_colo: metrics.next_image_by_colo,
      next_image_warm_colo: {
        ...metrics.next_image_warm_colo,
        cacheable_requests:
          metrics.next_image_warm_colo.hit +
          metrics.next_image_warm_colo.miss +
          metrics.next_image_warm_colo.expired +
          metrics.next_image_warm_colo.revalidated,
        hit_rate: (() => {
          const w = metrics.next_image_warm_colo;
          const c = w.hit + w.miss + w.expired + w.revalidated;
          return c ? Number((w.hit / c).toFixed(4)) : null;
        })(),
      },
    },
    cache: {
      next_image: {
        ...ni,
        cacheable_requests: niCacheable,
        hit_rate: niCacheable ? Number((ni.hit / niCacheable).toFixed(4)) : null,
        origin_reaching_requests: ni.dynamic + ni.miss,
        // Bytes of the /_next/image kind that actually crossed the origin uplink.
        //
        // NOT the same as "client bytes of that kind". BEFORE, every request was
        // DYNAMIC so the two coincided and the distinction was invisible; AFTER,
        // a HIT is served entirely by the edge. Counting client bytes here would
        // bill the rule for the very bytes it saved and make AFTER look no better
        // than BEFORE. REVALIDATED is also excluded: the body is served from the
        // edge cache and only a conditional 304 crosses (see the hero.mp4 note).
        origin_reaching_bytes: (() => {
          const b = metrics.cf_bytes_by_kind['image-srcset'] || {};
          return (b['DYNAMIC'] || 0) + (b['MISS'] || 0) + (b['EXPIRED'] || 0) + (b['-'] || 0);
        })(),
        client_bytes: metrics.kind_bytes['image-srcset'] || 0,
      },
    },
    // THE correctness metric. poisoning_events MUST be 0 for the rule to be safe.
    poisoning: {
      verdict: metrics.poisoning_events === 0 ? 'PASS' : 'FAIL',
      poisoning_events: metrics.poisoning_events,
      downgrade_events: metrics.downgrade_events,
      unexpected_format_events: metrics.unexpected_format_events,
      image_requests_200: metrics.image_requests,
      format_checked: metrics.format_checked,
      image_requests_by_profile: metrics.image_by_profile,
      by_path: Object.values(metrics.poisoning_by_path).sort((a, b) => b.count - a.count),
      examples: metrics.poisoning_examples,
      downgrade_examples: metrics.downgrade_examples,
      definition:
        'A poisoning event is an image response (HTTP 200) whose Content-Type does not match the Accept profile the client sent: profile=jpeg (Accept: image/jpeg,image/png,image/*,*/*;q=0.8) receiving image/webp or image/avif. It means a cached response was served to a client that did not ask for that format.',
    },
    warmup_requests: warmupRequests,
    per_user: metrics.per_user,
    per_pageview_sample: metrics.per_pageview.slice(0, 500),
  };
}

// ------------------------------------------------------------- summary -----
function pct(n, total) {
  return total ? `${((n / total) * 100).toFixed(1)}%` : '0.0%';
}
const pad = (v, w) => String(v).padStart(w);

export function printSummary(r) {
  console.log('');
  console.log(`=== REALISTIC LOAD ${r.label ? `[${r.label}] ` : ''}${r.base} ===`);
  console.log(`page ${r.page_url_target}`);
  console.log(
    `users=${r.config.users} (webp=${r.config.profiles.webp} jpeg=${r.config.profiles.jpeg}) duration=${r.config.duration_s}s think=${r.config.think_ms}ms concurrency/user=${r.config.concurrency_per_user} assets/page=${r.config.asset_count} warm=${r.config.warm}`,
  );
  console.log('');
  console.log(`wall clock        ${r.wall_clock_s}s`);
  console.log(
    `pageviews         ${r.pageviews.completed} completed, ${r.pageviews.failed} failed (${r.pageviews.per_second}/s), avg ${r.pageviews.avg_ms} ms`,
  );
  console.log(
    `requests          ${r.requests.total} (${r.requests.per_second}/s), ${r.requests.ok} ok, ${r.requests.non_200} non-200, ${r.requests.errors} errored`,
  );
  console.log(
    `errors            timeouts=${r.requests.timeouts} connection=${r.requests.connection_errors} dns=${r.requests.dns_errors} LOCAL_SOCKET=${r.requests.local_socket_errors} other=${r.requests.other_errors}`,
  );
  console.log(
    `bytes             ${(r.bytes.total / 1e6).toFixed(2)} MB ON THE WIRE (compressed) (${r.bytes.per_pageview_avg ?? 0} B/pageview)`,
  );
  console.log(`throughput        ${r.throughput_mbps} Mbps`);
  console.log('');
  console.log(
    `latency ms        min=${r.latency_ms.min} p50=${r.latency_ms.p50} p90=${r.latency_ms.p90} p95=${r.latency_ms.p95} p99=${r.latency_ms.p99} max=${r.latency_ms.max} mean=${r.latency_ms.mean} (n=${r.latency_ms.samples}${r.latency_ms.sampled ? ', reservoir-sampled' : ''})`,
  );
  console.log('');
  console.log('--- HTTP status ---');
  for (const [k, v] of Object.entries(r.requests.status_distribution).sort((a, b) => b[1] - a[1]))
    console.log(pad(v, 9), pct(v, r.requests.total).padStart(7), k);
  console.log('--- cf-cache-status (requests / bytes) ---');
  for (const [k, v] of Object.entries(r.requests.cf_cache_status_distribution).sort((a, b) => b[1] - a[1]))
    console.log(
      pad(v, 9),
      pct(v, r.requests.total).padStart(7),
      pad(`${((r.requests.cf_cache_status_bytes[k] || 0) / 1e6).toFixed(3)} MB`, 12),
      k,
    );
  console.log('--- bytes by kind ---');
  for (const [k, v] of Object.entries(r.bytes.by_kind).sort((a, b) => b[1] - a[1]))
    console.log(pad(`${(v / 1e6).toFixed(3)} MB`, 12), pad(r.requests.kind_distribution[k] || 0, 9), k);
  console.log('--- content-type (all requests) ---');
  for (const [k, v] of Object.entries(r.requests.content_type_distribution).sort((a, b) => b[1] - a[1]).slice(0, 12))
    console.log(pad(v, 9), k || '(none)');
  console.log('--- content-type by Accept profile ---');
  for (const [prof, cts] of Object.entries(r.requests.content_type_by_profile)) {
    console.log(`  profile=${prof}`);
    for (const [ct, v] of Object.entries(cts).sort((a, b) => b[1] - a[1]).slice(0, 8))
      console.log('   ', pad(v, 9), ct || '(none)');
  }
  const ni = r.cache.next_image;
  console.log('--- /_next/image (the cache rule target) ---');
  console.log(
    `  requests=${ni.total} HIT=${ni.hit} MISS=${ni.miss} DYNAMIC=${ni.dynamic} REVALIDATED=${ni.revalidated} EXPIRED=${ni.expired} other=${ni.other}`,
  );
  console.log(`  edge hit rate = ${ni.hit_rate == null ? 'n/a' : (ni.hit_rate * 100).toFixed(1) + '%'}  (origin-reaching requests = ${ni.origin_reaching_requests})`);
  console.log(
    `  origin-reaching bytes = ${(ni.origin_reaching_bytes / 1e6).toFixed(3)} MB  (client bytes for this kind = ${(ni.client_bytes / 1e6).toFixed(3)} MB)`,
  );
  if (r.colos) {
    const w = r.colos.next_image_warm_colo;
    console.log('--- Cloudflare colos seen (EACH COLO HAS ITS OWN CACHE) ---');
    console.log(`  colos: ${r.colos.seen.join(', ') || '(none)'} (${r.colos.count})`);
    for (const [colo, c] of Object.entries(r.colos.next_image_by_colo).sort((a, b) => b[1].total - a[1].total)) {
      const c2 = c.hit + c.miss + c.expired + c.revalidated;
      console.log(
        `  ${colo.padEnd(8)} /_next/image n=${pad(c.total, 6)}  HIT=${pad(c.hit, 6)} MISS=${pad(c.miss, 5)} DYNAMIC=${pad(c.dynamic, 5)}  hit_rate=${c2 ? ((c.hit / c2) * 100).toFixed(1) + '%' : 'n/a'}`,
      );
    }
    console.log(
      `  hit rate restricted to ALREADY-SEEN colos = ${w.hit_rate == null ? 'n/a' : (w.hit_rate * 100).toFixed(1) + '%'} (n=${w.total}, HIT=${w.hit}, MISS=${w.miss}, DYNAMIC=${w.dynamic})`,
    );
  }
  console.log('--- HTML ---');
  console.log(`  cf-cache-status: ${JSON.stringify(r.html_cf_cache_status)}`);
  console.log('');
  console.log('================ CACHE-POISONING COUNTER ================');
  console.log(`  image responses checked : ${r.poisoning.format_checked} of ${r.poisoning.image_requests_200} (HTTP 200)`);
  console.log(`  by profile              : ${JSON.stringify(r.poisoning.image_requests_by_profile)}`);
  console.log(`  POISONING EVENTS        : ${r.poisoning.poisoning_events}   <-- must be 0`);
  console.log(`  downgrade events        : ${r.poisoning.downgrade_events} (webp client got jpeg/png; not a failure)`);
  console.log(`  unexpected formats      : ${r.poisoning.unexpected_format_events}`);
  console.log(`  VERDICT                 : ${r.poisoning.verdict}`);
  if (r.poisoning.poisoning_events > 0) {
    console.log('  *** CACHE POISONING DETECTED — THE CACHE RULE IS SERVING THE WRONG IMAGE FORMAT ***');
    for (const e of r.poisoning.by_path.slice(0, 10))
      console.log(`    ${pad(e.count, 6)}x  client=${e.client_profile} got=${e.served_content_type} cf=${e.cf_cache_status}  ${e.path.slice(0, 110)}`);
  }
  console.log('========================================================');
  if (Object.keys(r.requests.error_distribution).length) {
    console.log('');
    console.log('--- errors ---');
    for (const [k, v] of Object.entries(r.requests.error_distribution).sort((a, b) => b[1] - a[1]))
      console.log(pad(v, 9), k);
    for (const [k, v] of Object.entries(r.requests.error_messages).sort((a, b) => b[1] - a[1]).slice(0, 5))
      console.log(pad(v, 9), k);
  }
  console.log('');
}

// ---------------------------------------------------------------- main -----
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 62).join('\n'));
    return;
  }
  // --render <file.json>: re-print the human summary from a saved result without
  // re-running the load. The summary is a pure function of the JSON, so this is
  // exact, and it means the expensive (and for BEFORE, irreplaceable) runs are
  // never repeated just to produce a text transcript.
  if (opts.render) {
    printSummary(JSON.parse(readFileSync(resolve(opts.render), 'utf8')));
    return;
  }
  const graphPath = isAbsolute(opts.graph) ? opts.graph : resolve(process.cwd(), opts.graph);
  const graph = JSON.parse(readFileSync(graphPath, 'utf8'));
  opts.graph = graphPath;

  const result = await runLoad(graph, opts);
  if (opts.out) {
    mkdirSync(dirname(resolve(opts.out)), { recursive: true });
    writeFileSync(opts.out, JSON.stringify(result, null, 2));
    if (!opts.quiet) console.error(`wrote ${opts.out}`);
  }
  if (!opts.jsonOnly) printSummary(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('realistic-load failed:', e.message);
    process.exit(1);
  });
}
