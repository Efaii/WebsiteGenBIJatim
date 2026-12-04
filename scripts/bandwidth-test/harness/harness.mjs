#!/usr/bin/env node
// harness.mjs — zero-dependency concurrent-visitor load generator.
//
// Simulates N independent visitors, each loading the page's HTML and then its
// subresources with browser-like per-user concurrency, honouring an asset graph
// produced by extract-graph.mjs.
//
// The whole point of --base is that the SAME asset graph can be replayed against
// three different targets so BEFORE/AFTER numbers are comparable:
//   1. the live Cloudflare URL   --base https://genbijatim.codebyreno.my.id
//   2. the SSH-tunnelled origin  --base http://127.0.0.1:18080   (bypasses Cloudflare)
//   3. a local edge-cache proxy  --base http://127.0.0.1:8080
// Every asset path in the graph is relative ("/_next/..."), so it re-resolves
// against whichever --base is given; nothing is hard-coded to the production host.
//
// Usage:
//   node harness.mjs --graph graph.json --base <url> --users 50 --duration 30 [options]
// Run with no --graph to auto-extract one from --base first.
//
// Options:
//   --base <url>          target origin (default https://genbijatim.codebyreno.my.id)
//   --graph <file.json>   asset graph from extract-graph.mjs (default: auto-extract from --base)
//   --users <N>           concurrent simulated visitors          (default 50)
//   --duration <seconds>  run length / hard cap                  (default 30)
//   --think <ms>          think time between pageviews per user  (default 0)
//   --repeat              each user reloads until duration ends  (default: one pageview each)
//   --out <file.json>     write machine-readable results
//   --label <name>        tag this run, e.g. "before" / "after"  (default "")
//   --concurrency <N>     parallel connections per user          (default 6, browser-like)
//   --timeout <ms>        per-request timeout                    (default 20000)
//   --warmup <n>          discarded pageviews before measuring   (default 0)
//   --wire                count raw on-the-wire bytes (compressed) instead of
//                         decoded bytes — use this for bandwidth/uplink claims
//   --range-video         fetch <video> with a Range request (206) like a browser
//   --quiet               suppress the human summary
//
// Exit code is 0 even when requests fail — failures are recorded, not thrown.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildGraph, classifyError, describeError, headersFor } from './extract-graph.mjs';
import { wireFetch, browserHeaders, classifyNetError } from './wire.mjs';

const DEFAULT_BASE = 'https://genbijatim.codebyreno.my.id';
// Latency samples are capped so a long run cannot exhaust memory. Beyond the cap
// we reservoir-sample and flag `sampled: true` in the output.
const SAMPLE_CAP = 500_000;

// ---------------------------------------------------------------- CLI ------
export function parseArgs(argv) {
  const o = {
    base: DEFAULT_BASE,
    graph: null,
    users: 50,
    duration: 30,
    think: 0,
    repeat: false,
    out: null,
    label: '',
    concurrency: 6,
    timeout: 20000,
    warmup: 0,
    quiet: false,
    wire: false,
    rangeVideo: false,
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
    else if (a === '--repeat') o.repeat = true;
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--label') o.label = argv[++i];
    else if (a === '--concurrency') o.concurrency = Math.max(1, num(argv[++i], 'concurrency'));
    else if (a === '--timeout') o.timeout = num(argv[++i], 'timeout');
    else if (a === '--warmup') o.warmup = num(argv[++i], 'warmup');
    else if (a === '--wire') o.wire = true;
    else if (a === '--range-video') o.rangeVideo = true;
    else if (a === '--quiet') o.quiet = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!o.users) throw new Error('--users must be >= 1');
  if (!o.base) throw new Error('--base must not be empty');
  return o;
}

// ------------------------------------------------------------- helpers -----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Run `worker` over items with bounded concurrency; never rejects.
async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  if (!items.length) return out;
  // `limit` must be coerced to a real number: an undefined/NaN limit makes
  // Array.from({length: NaN}) === [] and silently skips every item.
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

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

// ------------------------------------------------------------ metrics ------
export class Metrics {
  constructor() {
    this.total_requests = 0;
    this.total_bytes = 0;
    this.total_transfer_bytes = 0;
    this.status_distribution = {};
    this.cf_cache_status_distribution = {};
    this.cf_cache_status_bytes = {};
    this.kind_distribution = {};
    this.error_distribution = {};
    this.error_messages = {};
    this.latencies = [];
    this.latency_seen = 0;
    this.sampled = false;
    this.pageviews_completed = 0;
    this.pageviews_failed = 0;
    this.per_pageview = [];
    this.per_user = [];
    this.html_bytes = 0;
  }

  recordRequest(kind, res) {
    this.total_requests++;
    this.total_bytes += res.bytes;
    this.total_transfer_bytes += res.transfer_bytes || 0;
    this.kind_distribution[kind] = (this.kind_distribution[kind] || 0) + 1;

    if (res.status === 0) {
      const e = res.error || 'other';
      this.error_distribution[e] = (this.error_distribution[e] || 0) + 1;
      const key = `${e}: ${String(res.error_message || '').slice(0, 120)}`;
      this.error_messages[key] = (this.error_messages[key] || 0) + 1;
    } else {
      const s = String(res.status);
      this.status_distribution[s] = (this.status_distribution[s] || 0) + 1;
    }
    const cf = res.cf_cache_status || '-';
    this.cf_cache_status_distribution[cf] = (this.cf_cache_status_distribution[cf] || 0) + 1;
    this.cf_cache_status_bytes[cf] = (this.cf_cache_status_bytes[cf] || 0) + res.bytes;

    // Reservoir-sample latencies past the cap.
    this.latency_seen++;
    if (this.latencies.length < SAMPLE_CAP) {
      this.latencies.push(res.latency_ms);
    } else {
      this.sampled = true;
      const j = Math.floor(Math.random() * this.latency_seen);
      if (j < SAMPLE_CAP) this.latencies[j] = res.latency_ms;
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
      connection_errors: (this.error_distribution.connection || 0) + (this.error_distribution.dns || 0),
      non_200: non200,
      ok: (this.status_distribution['200'] || 0),
    };
  }
}

// ------------------------------------------------------------ one fetch ----
/**
 * Fetch one URL the way the given mode asks.
 *   fetch mode (default): global fetch — simple, but bytes are DECODED (undici
 *                         transparently inflates gzip/br).
 *   wire mode:            node:http(s) — bytes are raw on-the-wire (compressed),
 *                         matching a browser's encodedDataLength.
 */
async function timedFetch(url, kind, timeoutMs, wire = false, range = false) {
  if (wire) {
    const headers = browserHeaders(kind, range ? { range: 'bytes=0-' } : {});
    const r = await wireFetch(url, { headers, timeout: timeoutMs, captureBody: false });
    return {
      status: r.status,
      bytes: r.wire_bytes,
      transfer_bytes: r.wire_bytes,
      cf_cache_status: r.headers ? r.headers['cf-cache-status'] || '-' : 'ERR',
      cache_control: r.headers ? r.headers['cache-control'] || '-' : '-',
      content_encoding: r.headers ? r.headers['content-encoding'] || 'identity' : '-',
      content_range: r.headers ? r.headers['content-range'] || null : null,
      latency_ms: r.latency_ms,
      error: r.error || null,
      error_message: r.error_message || null,
    };
  }
  const t0 = performance.now();
  try {
    const r = await fetch(url, {
      headers: headersFor(kind),
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const cl = r.headers.get('content-length');
    return {
      status: r.status,
      bytes: buf.byteLength,
      transfer_bytes: cl != null ? Number(cl) : buf.byteLength,
      cf_cache_status: r.headers.get('cf-cache-status') || '-',
      cache_control: r.headers.get('cache-control') || '-',
      content_encoding: r.headers.get('content-encoding') || 'identity',
      content_range: r.headers.get('content-range') || null,
      latency_ms: Number((performance.now() - t0).toFixed(2)),
      error: null,
      error_message: null,
    };
  } catch (err) {
    return {
      status: 0,
      bytes: 0,
      transfer_bytes: 0,
      cf_cache_status: 'ERR',
      cache_control: '-',
      content_encoding: '-',
      content_range: null,
      latency_ms: Number((performance.now() - t0).toFixed(2)),
      error: classifyError(err),
      error_message: describeError(err),
    };
  }
}

// ------------------------------------------------------------- the run -----
/**
 * Run one simulated user: load HTML, then the graph's subresources with
 * `concurrency` parallel connections, repeating until the deadline if asked.
 */
async function runUser(userId, plan, metrics, deadline) {
  const user = { user: userId, pageviews: 0, failed_pageviews: 0, requests: 0, bytes: 0 };
  let first = true;
  while (true) {
    if (!first && !plan.repeat) break;
    if (!first && plan.think > 0) await sleep(plan.think);
    if (performance.now() >= deadline) break;
    first = false;

    const pvStart = performance.now();
    const pvBytesBefore = metrics.total_bytes;
    const pvReqBefore = metrics.total_requests;

    // 1. the HTML document
    const htmlRes = await timedFetch(plan.pageUrl, 'document', plan.timeout, plan.wire);
    metrics.recordRequest('document', htmlRes);
    user.requests++;
    user.bytes += htmlRes.bytes;

    if (htmlRes.status === 0 || htmlRes.status >= 400) {
      metrics.pageviews_failed++;
      user.failed_pageviews++;
      continue;
    }
    metrics.html_bytes += htmlRes.bytes;

    // 2. subresources, browser-like concurrency
    const results = await mapLimit(plan.assets, plan.concurrency, async (asset) => {
      // A browser streams <video> with a Range request (206), not a plain GET.
      const useRange = plan.rangeVideo && (asset.kind === 'video' || asset.kind === 'video-source');
      const r = await timedFetch(asset.url, asset.kind, plan.timeout, plan.wire, useRange);
      metrics.recordRequest(asset.kind, r);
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
        ms: Number((performance.now() - pvStart).toFixed(1)),
        requests: metrics.total_requests - pvReqBefore,
        bytes: metrics.total_bytes - pvBytesBefore,
      });
    }
    if (performance.now() >= deadline) break;
  }
  metrics.per_user.push(user);
}

/**
 * @param {object} graph  asset graph from extract-graph.mjs
 * @param {object} opts   parsed CLI options
 */
export async function runLoad(graph, opts) {
  const base = opts.base.replace(/\/+$/, '') || opts.base;
  // The graph records the page it was captured from; keep its PATH but re-host it
  // on --base so one graph works for live / tunnelled-origin / local-proxy targets.
  const g = new URL(graph.page_url);
  const pageUrl = new URL(g.pathname + g.search, base).href;

  const assets = (graph.assets || []).map((a) => ({
    path: a.path,
    kind: a.kind,
    // Asset paths are relative; resolve against --base. If a graph somehow holds an
    // absolute URL from a foreign origin, re-host it on --base rather than leaking it.
    url: new URL(a.path, base).origin === new URL(base).origin
      ? new URL(a.path, base).href
      : new URL(new URL(a.path).pathname + new URL(a.path).search, base).href,
  }));

  const plan = {
    pageUrl,
    assets,
    repeat: opts.repeat,
    think: opts.think,
    timeout: opts.timeout,
    concurrency: opts.concurrency,
    wire: opts.wire,
    rangeVideo: opts.rangeVideo,
  };

  const metrics = new Metrics();

  // Warmup: prime edge/origin caches and let the JS runtime settle. Discarded.
  if (opts.warmup > 0) {
    for (let i = 0; i < opts.warmup; i++) {
      await timedFetch(pageUrl, 'document', opts.timeout, opts.wire);
      await mapLimit(assets, opts.concurrency, (a) => timedFetch(a.url, a.kind, opts.timeout, opts.wire));
    }
  }

  const startedAt = new Date();
  const t0 = performance.now();
  const deadline = t0 + opts.duration * 1000;

  await Promise.all(
    Array.from({ length: opts.users }, (_, i) => runUser(i + 1, plan, metrics, deadline)),
  );

  const wallMs = performance.now() - t0;
  const s = metrics.summary();
  const secs = wallMs / 1000;
  const mbps = secs > 0 ? (metrics.total_bytes * 8) / secs / 1e6 : null;

  const result = {
    label: opts.label || null,
    base,
    graph_source: opts.graph || '(auto-extracted)',
    page_url_target: pageUrl,
    page_url_graph: graph.page_url,
    viewport: graph.viewport ?? null,
    srcset_mode: graph.srcset_mode ?? null,
    started_at: startedAt.toISOString(),
    finished_at: new Date().toISOString(),
    wall_clock_ms: Number(wallMs.toFixed(1)),
    wall_clock_s: Number(secs.toFixed(2)),
    config: {
      users: opts.users,
      duration_s: opts.duration,
      think_ms: opts.think,
      repeat: opts.repeat,
      concurrency_per_user: opts.concurrency,
      timeout_ms: opts.timeout,
      warmup_pageviews: opts.warmup,
      asset_count: assets.length,
      wire_bytes: opts.wire,
      range_video: opts.rangeVideo,
    },
    requests: {
      total: metrics.total_requests,
      ok: s.ok,
      errors: s.errors,
      timeouts: s.timeouts,
      connection_errors: s.connection_errors,
      non_200: s.non_200,
      per_second: secs > 0 ? Number((metrics.total_requests / secs).toFixed(2)) : null,
      status_distribution: metrics.status_distribution,
      cf_cache_status_distribution: metrics.cf_cache_status_distribution,
      cf_cache_status_bytes: metrics.cf_cache_status_bytes,
      kind_distribution: metrics.kind_distribution,
      error_distribution: metrics.error_distribution,
      error_messages: metrics.error_messages,
    },
    bytes: {
      total: metrics.total_bytes,
      transfer_total: metrics.total_transfer_bytes,
      html_total: metrics.html_bytes,
      per_pageview_avg: metrics.pageviews_completed ? Math.round(metrics.total_bytes / metrics.pageviews_completed) : null,
      mbps: mbps == null ? null : Number(mbps.toFixed(3)),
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
    per_user: metrics.per_user,
    per_pageview_sample: metrics.per_pageview.slice(0, 500),
  };
  return result;
}

// ------------------------------------------------------------- summary -----
function pct(n, total) {
  return total ? `${((n / total) * 100).toFixed(1)}%` : '0.0%';
}

function printSummary(r) {
  const pad = (v, w) => String(v).padStart(w);
  console.log('');
  console.log(`=== LOAD TEST ${r.label ? `[${r.label}] ` : ''}${r.base} ===`);
  console.log(`page ${r.page_url_target}`);
  console.log(`users=${r.config.users} duration=${r.config.duration_s}s repeat=${r.config.repeat} think=${r.config.think_ms}ms concurrency/user=${r.config.concurrency_per_user} assets/page=${r.config.asset_count} wire=${r.config.wire_bytes} range-video=${r.config.range_video}`);
  console.log('');
  console.log(`wall clock        ${r.wall_clock_s}s`);
  console.log(`pageviews         ${r.pageviews.completed} completed, ${r.pageviews.failed} failed (${r.pageviews.per_second}/s), avg ${r.pageviews.avg_ms} ms`);
  console.log(`requests          ${r.requests.total} (${r.requests.per_second}/s), ${r.requests.ok} ok, ${r.requests.non_200} non-200, ${r.requests.errors} errored`);
  console.log(`errors            timeouts=${r.requests.timeouts} connection/dns=${r.requests.connection_errors}`);
  console.log(`bytes             ${(r.bytes.total / 1e6).toFixed(2)} MB ${r.config.wire_bytes ? 'ON THE WIRE (compressed)' : 'decoded'} (${r.bytes.per_pageview_avg ?? 0} B/pageview)`);
  console.log(`throughput        ${r.throughput_mbps} Mbps`);
  console.log('');
  console.log(`latency ms        min=${r.latency_ms.min} p50=${r.latency_ms.p50} p90=${r.latency_ms.p90} p95=${r.latency_ms.p95} p99=${r.latency_ms.p99} max=${r.latency_ms.max} mean=${r.latency_ms.mean} (n=${r.latency_ms.samples}${r.latency_ms.sampled ? ', reservoir-sampled' : ''})`);
  console.log('');
  console.log('--- HTTP status ---');
  for (const [k, v] of Object.entries(r.requests.status_distribution).sort((a, b) => b[1] - a[1]))
    console.log(pad(v, 7), pct(v, r.requests.total).padStart(7), k);
  console.log('--- cf-cache-status (requests / bytes) ---');
  const cfEntries = Object.entries(r.requests.cf_cache_status_distribution).sort((a, b) => b[1] - a[1]);
  for (const [k, v] of cfEntries)
    console.log(pad(v, 7), pct(v, r.requests.total).padStart(7), pad(((r.requests.cf_cache_status_bytes[k] || 0) / 1e6).toFixed(3) + ' MB', 12), k);
  if (Object.keys(r.requests.error_distribution).length) {
    console.log('--- errors ---');
    for (const [k, v] of Object.entries(r.requests.error_distribution).sort((a, b) => b[1] - a[1]))
      console.log(pad(v, 7), k);
    for (const [k, v] of Object.entries(r.requests.error_messages).sort((a, b) => b[1] - a[1]).slice(0, 5))
      console.log(pad(v, 7), k);
  }
  console.log('');
}

// ---------------------------------------------------------------- main -----
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 40).join('\n'));
    return;
  }

  let graph;
  if (opts.graph) {
    graph = JSON.parse(readFileSync(opts.graph, 'utf8'));
  } else {
    if (!opts.quiet) console.error(`no --graph given; extracting an asset graph from ${opts.base} ...`);
    graph = await buildGraph(opts.base, { viewport: 1920, timeout: opts.timeout });
  }

  const result = await runLoad(graph, opts);
  if (opts.out) {
    writeFileSync(opts.out, JSON.stringify(result, null, 2));
    if (!opts.quiet) console.error(`wrote ${opts.out}`);
  }
  if (!opts.quiet) printSummary(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('harness failed:', e.message);
    process.exit(1);
  });
}
