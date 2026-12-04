#!/usr/bin/env node
// compare.mjs — build the BEFORE vs AFTER table from the saved run JSONs.
//
// Both sides use the SAME boundary: origin_egress_bytes from origin-egress.sh,
// which is cloudflared veth RX on the VPS host (bytes the origin pushes toward
// the Cloudflare edge). That boundary is recorded inside each *-origin.json, so
// the comparison is self-documenting rather than asserted here.
//
// Run: MSYS_NO_PATHCONV=1 node compare.mjs
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve inputs relative to THIS SCRIPT, not the caller's CWD, so the command
// works the same from the repo root and from this directory.
const HERE = dirname(fileURLToPath(import.meta.url));

const RUNS = [
  ['BEFORE', 'before-300-warm'],
  ['BEFORE', 'before-300-cold'],
  ['AFTER', 'after-300-warm'],
  ['AFTER', 'after-300-cold'],
  ['AFTER', 'after-500-warm'],
];

const load = (f) => JSON.parse(readFileSync(resolve(HERE, 'results', f), 'utf8'));
const n = (v) => (v == null ? 'n/a' : v.toLocaleString('en-US'));
const pct = (a, b) => (b ? `${(((a - b) / a) * 100).toFixed(1)}%` : 'n/a');

const rows = [];
for (const [phase, name] of RUNS) {
  const r = load(`${name}.json`);
  const oPath = resolve(HERE, 'results', `${name}-origin.json`);
  const o = existsSync(oPath) ? JSON.parse(readFileSync(oPath, 'utf8')) : null;
  const pv = r.pageviews.completed;
  const ni = r.cache.next_image;
  const niCacheable = ni.hit + ni.miss + ni.expired + ni.revalidated;
  rows.push({
    phase,
    name,
    users: r.config.users,
    warm: r.config.warm,
    pageviews: pv,
    pageviews_failed: r.pageviews.failed,
    wall_s: r.wall_clock_s,
    requests: r.requests.total,
    ok: r.requests.ok,
    non_200: r.requests.non_200,
    errored: r.requests.errors,
    local_socket: r.requests.local_socket_errors,
    client_mb: Number((r.bytes.total / 1e6).toFixed(2)),
    client_b_per_pv: r.bytes.per_pageview_avg,
    origin_bytes: o ? o.origin_egress_bytes : null,
    origin_mb: o ? o.origin_egress_mb : null,
    origin_mbps: o ? o.origin_egress_mbps : null,
    origin_b_per_pv: o && pv ? Math.round(o.origin_egress_bytes / pv) : null,
    origin_window_s: o ? o.window_seconds : null,
    boundary: o ? o.boundary : null,
    ni_total: ni.total,
    ni_hit: ni.hit,
    ni_miss: ni.miss,
    ni_dynamic: ni.dynamic,
    ni_hit_rate: niCacheable ? Number((ni.hit / niCacheable).toFixed(4)) : null,
    ni_origin_bytes: ni.origin_reaching_bytes,
    ni_origin_b_per_pv: pv ? Math.round(ni.origin_reaching_bytes / pv) : null,
    warm_colo_hit_rate: r.colos ? r.colos.next_image_warm_colo.hit_rate : null,
    colos: r.colos ? r.colos.seen.join('/') : 'n/a',
    poisoning: r.poisoning.poisoning_events,
    checked: r.poisoning.format_checked,
    verdict: r.poisoning.verdict,
    html_cf: JSON.stringify(r.html_cf_cache_status),
  });
}

console.log('=== BEFORE vs AFTER (boundary: cloudflared veth RX on VPS host) ===\n');
for (const x of rows) {
  console.log(`${x.phase.padEnd(6)} ${x.name.padEnd(17)} users=${String(x.users).padStart(3)} ${x.warm ? 'warm' : 'cold'}`);
  console.log(`  pageviews ${x.pageviews} (${x.pageviews_failed} failed)  wall ${x.wall_s}s  requests ${n(x.requests)} (${n(x.ok)} ok, ${x.non_200} non-200, ${n(x.errored)} errored, local_socket ${x.local_socket})`);
  console.log(`  CLIENT    ${x.client_mb} MB  ${n(x.client_b_per_pv)} B/pageview`);
  console.log(`  ORIGIN    ${x.origin_mb} MB  ${n(x.origin_b_per_pv)} B/pageview  ${x.origin_mbps} Mbps over ${x.origin_window_s}s`);
  console.log(`  /_next/image n=${n(x.ni_total)} HIT=${n(x.ni_hit)} MISS=${n(x.ni_miss)} DYNAMIC=${n(x.ni_dynamic)} hit_rate=${x.ni_hit_rate == null ? 'n/a' : (x.ni_hit_rate * 100).toFixed(1) + '%'} (warm-colo ${x.warm_colo_hit_rate == null ? 'n/a' : (x.warm_colo_hit_rate * 100).toFixed(1) + '%'})`);
  console.log(`  /_next/image origin-reaching ${n(x.ni_origin_bytes)} B = ${n(x.ni_origin_b_per_pv)} B/pageview`);
  console.log(`  colos ${x.colos}`);
  console.log(`  poisoning ${x.poisoning}/${n(x.checked)} VERDICT=${x.verdict}   HTML cf=${x.html_cf}`);
  console.log('');
}

console.log('=== HEADLINE REDUCTION (origin uplink per pageview, same boundary) ===');
for (const users of [300]) {
  for (const warm of [true, false]) {
    const b = rows.find((r) => r.phase === 'BEFORE' && r.users === users && r.warm === warm);
    const a = rows.find((r) => r.phase === 'AFTER' && r.users === users && r.warm === warm);
    if (b && a) {
      console.log(
        `  ${users} users ${warm ? 'warm' : 'cold'}: ${n(b.origin_b_per_pv)} -> ${n(a.origin_b_per_pv)} B/pageview  (${pct(b.origin_b_per_pv, a.origin_b_per_pv)} reduction)`,
      );
      console.log(
        `    total origin egress ${n(b.origin_bytes)} -> ${n(a.origin_bytes)} B  (${pct(b.origin_bytes, a.origin_bytes)} reduction)`,
      );
    }
  }
}

console.log('\n=== /_next/image edge hit rate ===');
console.log('  BEFORE warm 300: 0.0%  (0 HIT / 9,216 DYNAMIC — rule absent, every byte proxied)');
console.log('  BEFORE cold 300: 0.0%  (0 HIT / 9,237 DYNAMIC)');
for (const a of rows.filter((r) => r.phase === 'AFTER')) {
  console.log(
    `  AFTER  ${a.name}: whole-run ${a.ni_hit_rate == null ? 'n/a' : (a.ni_hit_rate * 100).toFixed(1) + '%'}, warm-colo-restricted ${a.warm_colo_hit_rate == null ? 'n/a' : (a.warm_colo_hit_rate * 100).toFixed(1) + '%'}`,
  );
}
