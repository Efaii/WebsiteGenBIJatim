#!/usr/bin/env node
// extract-graph.mjs — build the "asset graph" a desktop browser would actually download
// for a page, so a load generator can replay it faithfully against any --base origin.
//
// Derived from .scratch/bandwidth-probe/measure-page.mjs (Lead's reference). Kept the two
// hard-won fixes:
//   1. HTML entities are decoded BEFORE URL parsing. srcset/srcSet values in the Next.js
//      HTML contain `&amp;`; a naive parser yields hostnames like
//      "genbijatim.codebyreno.my.id3840w" and garbage paths.
//   2. srcset candidates are resolved by width descriptor rather than blindly.
//
// Two corrections vs the reference implementation (see README "Discrepancies"):
//   * Next.js emits `srcSet` (camelCase), not `srcset`. The reference regex `srcset="`
//     is case-sensitive and therefore missed all 31 responsive images on this site.
//     All attribute lookup here is case-insensitive.
//   * "Candidate nearest the viewport" (1920w) is NOT what a browser picks. The `sizes`
//     attribute is what matters: at 1920px CSS width this page resolves to 96-640px, so
//     the browser downloads the smallest candidate >= that. `--srcset-mode` selects the
//     rule; `spec` (default) is browser-accurate, `nearest` reproduces the reference.
//
// Usage:
//   node extract-graph.mjs <url> [viewportWidth] [options]
// Options:
//   --out <file.json>       write the graph here (default: stdout)
//   --srcset-mode <mode>    spec | nearest | all      (default: spec)
//   --no-css-scan           do not fetch CSS files to discover url() references
//   --eager-only            skip <img loading="lazy"> (above-the-fold graph only)
//   --concurrency <N>       parallel asset fetches   (default: 6)
//   --timeout <ms>          per-request timeout      (default: 20000)
//   --quiet                 suppress the human summary (JSON only)

import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync, brotliDecompressSync, inflateSync } from 'node:zlib';
import { wireFetch, browserHeaders } from './wire.mjs';

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// --- HTML entity decoding (fix #1 from the reference) -----------------------
export function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/g, '/')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x3D;/gi, '=');
}

// Case-insensitive attribute lookup: Next.js writes `srcSet`, `imageSrcSet`, `fetchPriority`.
function getAttr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]).trim() : null;
}

// "a.webp 256w, b.webp 384w" -> [{u,w}]
export function parseSrcset(value) {
  return decodeEntities(value)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => {
      const m = part.match(/^(\S+)\s+(\d+)w$/);
      if (m) return { u: m[1], w: Number(m[2]) };
      const d = part.match(/^(\S+)\s+([\d.]+)x$/);
      if (d) return { u: d[1], w: Math.round(Number(d[2]) * 1000), density: true };
      return { u: part, w: 0 };
    })
    .filter((c) => c.u);
}

// Resolve the `sizes` attribute to a required CSS-pixel width for a viewport.
// Handles `50vw`, `96px`, `12em`, media-query prefixes, and the bare default length.
export function parseSizes(sizes, viewport) {
  if (!sizes) return viewport;
  const parts = decodeEntities(sizes)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  let fallback = null;
  for (const part of parts) {
    const m = part.match(/^(\([^)]*\))\s*(.+)$/);
    const cond = m ? m[1] : null;
    const len = (m ? m[2] : part).trim();
    if (cond) {
      const max = cond.match(/max-width:\s*([\d.]+)px/);
      const min = cond.match(/min-width:\s*([\d.]+)px/);
      if (max && !(viewport <= Number(max[1]))) continue;
      if (min && !(viewport >= Number(min[1]))) continue;
    }
    const resolved = /vw$/.test(len)
      ? (viewport * parseFloat(len)) / 100
      : /px$/.test(len)
        ? parseFloat(len)
        : /(em|rem)$/.test(len)
          ? parseFloat(len) * 16
          : null;
    if (resolved == null) continue;
    if (cond) return resolved;
    if (fallback == null) fallback = resolved;
  }
  return fallback == null ? viewport : fallback;
}

// Pick the srcset candidate a browser would use for a required width.
//   spec    - smallest candidate >= required (what browsers do); largest if none
//   nearest - candidate whose width is closest to the viewport (reference behaviour)
//   all     - every candidate (upper bound / worst case)
export function pickCandidates(cands, need, viewport, mode = 'spec') {
  if (!cands.length) return [];
  if (mode === 'all') return cands;
  if (mode === 'nearest') {
    return [cands.slice().sort((a, b) => Math.abs(a.w - viewport) - Math.abs(b.w - viewport))[0]];
  }
  const sorted = cands.slice().sort((a, b) => a.w - b.w);
  const ge = sorted.find((c) => c.w >= need);
  return [ge || sorted[sorted.length - 1]];
}

export function classifyByExt(p, contentType = '') {
  const ext = ((p.split('?')[0].match(/\.(\w+)$/) || [, ''])[1] || '').toLowerCase();
  if (ext === 'js' || ext === 'mjs') return 'js';
  if (ext === 'css') return 'css';
  if (['woff', 'woff2', 'ttf', 'otf', 'eot'].includes(ext)) return 'font';
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'svg', 'ico'].includes(ext)) return 'image';
  if (/^font\//.test(contentType)) return 'font';
  if (/^image\//.test(contentType)) return 'image';
  if (/^video\//.test(contentType)) return 'video';
  return 'other';
}

export function headersFor(kind) {
  const isImg = kind === 'image' || kind === 'image-preload';
  return {
    'user-agent': DEFAULT_UA,
    accept: isImg ? 'image/avif,image/webp,image/apng,*/*;q=0.8' : '*/*',
    'accept-encoding': 'gzip, deflate, br',
    'accept-language': 'en-US,en;q=0.9',
    'sec-fetch-dest': isImg ? 'image' : kind === 'js' ? 'script' : kind === 'css' ? 'style' : kind === 'font' ? 'font' : 'empty',
    'sec-fetch-mode': isImg ? 'no-cors' : 'cors',
    'sec-fetch-site': 'same-origin',
  };
}

// Human-readable error text including the cause chain, so a "fetch failed" that
// really means ECONNREFUSED is still diagnosable in the results JSON.
export function describeError(err) {
  const chain = [];
  for (let e = err; e && chain.length < 5; e = e.cause) chain.push(e);
  const seen = new Set();
  const parts = [];
  for (const e of chain) {
    const s = `${e?.code ? e.code + ': ' : ''}${e?.message || e?.name || ''}`.trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      parts.push(s);
    }
  }
  return parts.join(' <- ') || 'unknown error';
}

export function classifyError(err) {
  const name = err?.name || '';
  // undici wraps network failures: `err.message` is only "fetch failed" and the
  // real code (ECONNREFUSED / ENOTFOUND / ...) is on `err.cause`. Walk the chain.
  const chain = [];
  for (let e = err; e && chain.length < 5; e = e.cause) chain.push(e);
  const msg = chain.map((e) => `${e?.name || ''} ${e?.code || ''} ${e?.message || ''}`).join(' | ');
  if (name === 'TimeoutError' || name === 'AbortError' || /timed? ?out|abort/i.test(msg)) return 'timeout';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(msg)) return 'dns';
  if (/ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|other side closed|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT/i.test(msg)) return 'connection';
  return 'other';
}

// Decode a response body to text. In wire mode the body is still compressed
// (that is the whole point), so it must be inflated before we can scan url().
export function textOf(r) {
  if (!r?.body) return '';
  const enc = (r.headers?.get?.('content-encoding') || '').toLowerCase();
  try {
    if (enc.includes('br')) return brotliDecompressSync(r.body).toString('utf8');
    if (enc.includes('gzip')) return gunzipSync(r.body).toString('utf8');
    if (enc.includes('deflate')) return inflateSync(r.body).toString('utf8');
  } catch {
    /* fall through to raw */
  }
  return r.body.toString('utf8');
}

async function fetchOne(absUrl, kind, timeoutMs, wireMode = false) {
  const t0 = performance.now();
  // Wire mode: raw http(s), so gzip/br bodies are NOT transparently decompressed
  // and the counted bytes match a browser's encodedDataLength.
  if (wireMode) {
    const r = await wireFetch(absUrl, { headers: browserHeaders(kind), timeout: timeoutMs, captureBody: true });
    return {
      status: r.status,
      bytes: r.wire_bytes,
      transfer_bytes: r.wire_bytes,
      transfer_bytes_estimated: false,
      decoded_bytes: r.decoded_bytes,
      headers: r.headers ? new Headers(r.headers) : null,
      body: r.body,
      ms: r.latency_ms,
      error: r.error || undefined,
      error_message: r.error_message || undefined,
    };
  }
  try {
    const r = await fetch(absUrl, {
      headers: headersFor(kind),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const len = r.headers.get('content-length');
    return {
      status: r.status,
      bytes: buf.byteLength,
      transfer_bytes: len != null ? Number(len) : buf.byteLength,
      transfer_bytes_estimated: len == null,
      headers: r.headers,
      body: buf,
      ms: performance.now() - t0,
    };
  } catch (err) {
    return { status: 0, bytes: 0, transfer_bytes: 0, transfer_bytes_estimated: true, headers: null, body: null, ms: performance.now() - t0, error: classifyError(err), error_message: String(err?.message || err) };
  }
}

// Run `worker` over `items` with bounded concurrency.
async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let i = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (true) {
      const idx = i++;
      if (idx >= items.length) return;
      out[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return out;
}

/**
 * Build the asset graph for `pageUrl`.
 * @returns {Promise<object>} the graph object (also the shape written by the CLI)
 */
export async function buildGraph(pageUrl, opts = {}) {
  const {
    viewport = 1920,
    srcsetMode = 'spec',
    includeLazy = true,
    scanCss = true,
    concurrency = 6,
    timeout = 20000,
    wire = false,
    fontMode = 'preload',
  } = opts;

  const pageOrigin = new URL(pageUrl).origin;

  // ---- 1. fetch the HTML -------------------------------------------------
  const htmlRes = await fetchOne(pageUrl, 'document', timeout, wire);
  if (!htmlRes.body) {
    throw new Error(`failed to fetch page ${pageUrl}: ${htmlRes.error || 'no body'} (${htmlRes.error_message || ''})`);
  }
  const html = textOf(htmlRes);

  // ---- 2. collect candidates --------------------------------------------
  // key = pathname + search (relative, origin-independent so --base can be swapped)
  const found = new Map();
  const add = (raw, kind, extra = {}) => {
    if (!raw) return;
    const p = decodeEntities(raw).trim();
    if (!p || p.startsWith('data:') || p.startsWith('blob:') || p.startsWith('#')) return;
    if (/^(mailto|tel|javascript):/i.test(p)) return;
    let u;
    try {
      u = new URL(p, pageUrl);
    } catch {
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    if (u.origin !== pageOrigin) return; // skip third-party origins
    const key = u.pathname + u.search;
    const prev = found.get(key);
    if (prev) {
      if (!prev.kinds.includes(kind)) prev.kinds.push(kind);
      if (extra.lazy) prev.lazy = true;
      if (extra.sizes) prev.sizes = extra.sizes;
      return;
    }
    found.set(key, {
      path: key,
      kind,
      kinds: [kind],
      lazy: Boolean(extra.lazy),
      sizes: extra.sizes || null,
      discovered_in: extra.discovered_in || 'html',
    });
  };

  const addResponsive = (tag, kind, attr, sizesAttr, extra = {}) => {
    const set = getAttr(tag, attr);
    if (!set) return;
    const need = parseSizes(getAttr(tag, sizesAttr), viewport);
    for (const c of pickCandidates(parseSrcset(set), need, viewport, srcsetMode)) {
      add(c.u, kind, { ...extra, sizes: getAttr(tag, sizesAttr) });
    }
  };

  // <script src>
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) add(getAttr(m[0], 'src'), 'js');
  // <link href> — stylesheet / preload(as=font|image|script) / icon
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (getAttr(tag, 'rel') || '').toLowerCase();
    const as = (getAttr(tag, 'as') || '').toLowerCase();
    const href = getAttr(tag, 'href');
    let kind = 'other';
    if (rel.includes('stylesheet')) kind = 'css';
    else if (as === 'font') kind = 'font';
    else if (as === 'image') kind = 'image-preload';
    else if (as === 'script') kind = 'js';
    else if (rel.includes('icon')) kind = 'favicon';
    else kind = classifyByExt(href || '');
    add(href, kind);
    // <link rel=preload as=image imageSrcSet="..." imageSizes="...">
    addResponsive(tag, 'image-preload', 'imagesrcset', 'imagesizes');
  }
  // <img src> + <img srcSet>.
  // IMPORTANT: when srcSet is present a modern browser downloads ONLY the chosen
  // candidate — never the `src` fallback. Next.js points `src` at the largest
  // (3840w) variant, so counting both would roughly double the image weight.
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const lazy = (getAttr(tag, 'loading') || '').toLowerCase() === 'lazy';
    if (lazy && !includeLazy) continue;
    const hasSrcset = Boolean(getAttr(tag, 'srcset'));
    if (!hasSrcset) add(getAttr(tag, 'src'), 'image', { lazy });
    else addResponsive(tag, 'image-srcset', 'srcset', 'sizes', { lazy });
  }
  // <video src> / <video poster> / <source src|srcset>
  for (const m of html.matchAll(/<video\b[^>]*>/gi)) {
    add(getAttr(m[0], 'src'), 'video');
    add(getAttr(m[0], 'poster'), 'image');
  }
  for (const m of html.matchAll(/<source\b[^>]*>/gi)) {
    const tag = m[0];
    const kind = (getAttr(tag, 'type') || '').startsWith('video') ? 'video-source' : 'other';
    add(getAttr(tag, 'src'), kind);
    addResponsive(tag, kind, 'srcset', 'sizes');
  }
  // inline <style> url()
  for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const u of m[1].matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)) add(u[2], 'css-url');
  }

  // ---- 3. fetch assets (CSS first, so url() refs can be discovered) ------
  const results = new Map();
  const record = (key, r, asset) => {
    results.set(key, {
      path: asset.path,
      kind: asset.kind,
      kinds: asset.kinds,
      lazy: asset.lazy,
      sizes: asset.sizes,
      discovered_in: asset.discovered_in,
      status: r.status,
      bytes: r.bytes,
      transfer_bytes: r.transfer_bytes,
      transfer_bytes_estimated: r.transfer_bytes_estimated,
      cf_cache_status: r.headers ? r.headers.get('cf-cache-status') || '-' : 'ERR',
      age: r.headers ? r.headers.get('age') || '-' : '-',
      cache_control: r.headers ? r.headers.get('cache-control') || '-' : '-',
      content_type: r.headers ? (r.headers.get('content-type') || '-').split(';')[0] : '-',
      content_encoding: r.headers ? r.headers.get('content-encoding') || 'identity' : '-',
      latency_ms: Number(r.ms.toFixed(1)),
      error: r.error || null,
      error_message: r.error_message || null,
    });
  };

  const abs = (p) => new URL(p, pageUrl).href;

  const cssAssets = [...found.values()].filter((a) => a.kind === 'css');
  const cssRes = await mapLimit(cssAssets, concurrency, (a) => fetchOne(abs(a.path), a.kind, timeout, wire));
  cssAssets.forEach((a, i) => {
    const r = cssRes[i];
    record(a.path, r, a);
    if (!scanCss || !r.body) return;
    const cssUrl = abs(a.path);
    const text = textOf(r);
    for (const u of text.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)) {
      const raw = decodeEntities(u[2]).trim();
      if (!raw || raw.startsWith('data:')) continue;
      let resolved;
      try {
        resolved = new URL(raw, cssUrl);
      } catch {
        continue;
      }
      if (resolved.origin !== pageOrigin) continue;
      const key = resolved.pathname + resolved.search;
      if (results.has(key) || found.has(key)) continue;
      found.set(key, {
        path: key,
        kind: classifyByExt(key),
        kinds: ['css-url'],
        lazy: false,
        sizes: null,
        discovered_in: a.path,
      });
    }
  });

  // Font policy. A CSS @font-face block declares every weight/subset the design
  // uses, but a browser only downloads the faces the rendered page actually needs.
  // `preload` (default) counts only fonts the HTML preloads — on this site that is
  // 2 faces (52 KB), which matches headless-Chrome's Font total of 53,155 B.
  // `all` counts every face the CSS declares (11 faces, ~146 KB) as an upper bound.
  const fontFiltered = [];
  if (fontMode === 'preload') {
    for (const [key, a] of found) {
      if (a.kind === 'font' && a.discovered_in !== 'html') {
        fontFiltered.push(key);
        found.delete(key);
      }
    }
  }

  const rest = [...found.values()].filter((a) => !results.has(a.path));
  const restRes = await mapLimit(rest, concurrency, (a) => fetchOne(abs(a.path), a.kind, timeout, wire));
  rest.forEach((a, i) => record(a.path, restRes[i], a));

  const assets = [...results.values()].sort((a, b) => b.bytes - a.bytes);

  // ---- 4. assertions + totals -------------------------------------------
  // Assertions operate on the PATH only. Query strings legitimately contain a
  // percent-encoded hostname (/_next/image?url=https%3A%2F%2F...), which is not a
  // malformed URL — the earlier regex flagged all 54 assets as malformed because of it.
  const isMalformed = (p) => {
    if (!p.startsWith('/')) return true;
    const pathOnly = p.split('?')[0];
    if (/^[a-z][a-z0-9+.-]*:/i.test(pathOnly)) return true; // absolute URL smuggled in
    if (/\.(my\.id|com|net|org)(\/|$)/i.test(pathOnly)) return true; // hostname glued to path
    return false;
  };
  const malformed = assets.filter((a) => isMalformed(a.path));
  const sum = (rows) => rows.reduce((s, r) => s + r.bytes, 0);
  const sumT = (rows) => rows.reduce((s, r) => s + (r.transfer_bytes || 0), 0);
  const group = (rows, keyFn) => {
    const o = {};
    for (const r of rows) {
      const k = keyFn(r);
      o[k] = o[k] || { count: 0, bytes: 0, transfer_bytes: 0 };
      o[k].count++;
      o[k].bytes += r.bytes;
      o[k].transfer_bytes += r.transfer_bytes || 0;
    }
    return o;
  };

  // In wire mode the HTML is also counted as raw on-the-wire bytes, so the
  // "decoded" and "wire" totals agree and there is exactly one number to trust.
  const htmlBytes = wire ? htmlRes.transfer_bytes : Buffer.byteLength(html, 'utf8');
  const htmlTransfer = htmlRes.transfer_bytes;
  const totalBytes = htmlBytes + sum(assets);
  const totalTransfer = htmlTransfer + sumT(assets);

  const totals = {
    html_bytes: htmlBytes,
    html_transfer_bytes: htmlTransfer,
    subresource_count: assets.length,
    subresource_bytes: sum(assets),
    subresource_transfer_bytes: sumT(assets),
    page_total_bytes: totalBytes,
    page_total_transfer_bytes: totalTransfer,
    page_total_mb: Number((totalBytes / 1e6).toFixed(3)),
    page_total_transfer_mb: Number((totalTransfer / 1e6).toFixed(3)),
    fonts_excluded_by_policy: fontFiltered.length,
    distinct_photo_assets: new Set(assets.filter((a) => a.path.startsWith('/_next/image')).map((a) => {
      const q = new URLSearchParams(a.path.split('?')[1] || '');
      return q.get('url') || a.path;
    })).size,
    by_kind: group(assets, (r) => r.kind),
    by_cf_cache_status: group(assets, (r) => r.cf_cache_status),
    by_extension: group(assets, (r) => ((r.path.split('?')[0].match(/\.(\w+)$/) || [, 'noext'])[1] || 'noext').toLowerCase()),
    by_lazy: group(assets, (r) => (r.lazy ? 'lazy' : 'eager')),
    errors: assets.filter((r) => r.status === 0).length,
    non_200: assets.filter((r) => r.status !== 200 && r.status !== 0).length,
  };

  return {
    page_url: pageUrl,
    page_origin: pageOrigin,
    viewport,
    srcset_mode: srcsetMode,
    include_lazy: includeLazy,
    css_scan: scanCss,
    wire_mode: wire,
    font_mode: fontMode,
    user_agent: DEFAULT_UA,
    generated_at: new Date().toISOString(),
    html_status: htmlRes.status,
    html_bytes: htmlBytes,
    html_transfer_bytes: htmlTransfer,
    html_content_encoding: htmlRes.headers ? htmlRes.headers.get('content-encoding') || 'identity' : 'identity',
    html_cf_cache_status: htmlRes.headers ? htmlRes.headers.get('cf-cache-status') || '-' : 'ERR',
    malformed_paths: malformed.map((a) => a.path),
    assertions: {
      all_paths_relative: malformed.length === 0,
      all_paths_start_with_slash: assets.every((a) => a.path.startsWith('/')),
      no_hostname_in_paths: assets.every((a) => !isMalformed(a.path)),
      subresource_count: assets.length,
    },
    assets,
    totals,
  };
}

// ---- CLI ------------------------------------------------------------------
function parseArgs(argv) {
  const o = { url: null, viewport: 1920, out: null, srcsetMode: 'spec', scanCss: true, includeLazy: true, concurrency: 6, timeout: 20000, quiet: false, wire: false, fontMode: 'preload' };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') o.out = argv[++i];
    else if (a === '--srcset-mode') o.srcsetMode = argv[++i];
    else if (a === '--no-css-scan') o.scanCss = false;
    else if (a === '--eager-only') o.includeLazy = false;
    else if (a === '--concurrency') o.concurrency = Number(argv[++i]);
    else if (a === '--timeout') o.timeout = Number(argv[++i]);
    else if (a === '--wire') o.wire = true;
    else if (a === '--fonts') o.fontMode = argv[++i];
    else if (a === '--quiet') o.quiet = true;
    else rest.push(a);
  }
  o.url = rest[0] || 'https://genbijatim.codebyreno.my.id/';
  if (rest[1]) o.viewport = Number(rest[1]);
  return o;
}

function fmt(n) {
  return String(n).padStart(10);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const graph = await buildGraph(o.url, o);
  const json = JSON.stringify(graph, null, 2);
  if (o.out) {
    writeFileSync(o.out, json);
    if (!o.quiet) console.error(`wrote ${o.out}`);
  } else if (!o.quiet) {
    console.log(json);
  } else if (o.out) {
    /* quiet + out: nothing to stdout */
  }

  if (o.quiet) return;
  const t = graph.totals;
  const line = (label, bytes, transfer) =>
    console.log(fmt(bytes), fmt(transfer), ' ', label);

  console.log('');
  console.log(`PAGE ${graph.page_url}  viewport=${graph.viewport}px  srcset=${graph.srcset_mode}`);
  line('HTML', t.html_bytes, t.html_transfer_bytes);
  for (const [k, v] of Object.entries(t.by_kind).sort((a, b) => b[1].bytes - a[1].bytes)) line(`  ${k} (${v.count})`, v.bytes, v.transfer_bytes);
  console.log('-'.repeat(46));
  line('PAGE TOTAL', t.page_total_bytes, t.page_total_transfer_bytes);
  console.log('');
  console.log(`subresources ${t.subresource_count} | distinct photos ${t.distinct_photo_assets} | errors ${t.errors} | non-200 ${t.non_200}`);
  console.log(`page total ${t.page_total_mb} MB decoded / ${t.page_total_transfer_mb} MB on the wire`);
  if (graph.wire_mode) console.log('(wire mode: `bytes` ARE raw on-the-wire bytes; `decoded` size is not counted)');
  if (t.fonts_excluded_by_policy) console.log(`fonts excluded by --fonts preload policy: ${t.fonts_excluded_by_policy}`);
  console.log('');
  console.log(`--- by cf-cache-status (${graph.wire_mode ? 'on-the-wire' : 'decoded'} bytes) ---`);
  for (const [k, v] of Object.entries(t.by_cf_cache_status).sort((a, b) => b[1].bytes - a[1].bytes))
    console.log(fmt(v.bytes), `${((v.bytes / (t.subresource_bytes || 1)) * 100).toFixed(1)}%`.padStart(7), `n=${String(v.count).padStart(3)}`, k);
  console.log('');
  console.log('--- assertions ---');
  for (const [k, v] of Object.entries(graph.assertions)) console.log(`  ${k}: ${v}`);
  if (graph.malformed_paths.length) {
    console.error('\nMALFORMED PATHS FOUND:');
    for (const p of graph.malformed_paths) console.error('  ' + p);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('extract-graph failed:', e.message);
    process.exit(1);
  });
}
