#!/usr/bin/env node
// selftest.mjs — prove the harness counts failures instead of crashing.
//
// Spins up a local fault-injecting server and drives the harness against it:
//   /           200 HTML referencing one ok asset, one 500, one 404, one slow
//   /ok.js      200
//   /boom.js    500
//   /missing.js 404
//   /slow.js    never responds  -> must be counted as a timeout
// Then points the harness at a closed port -> must be counted as a connection error.
//
// Usage: node selftest.mjs

import http from 'node:http';
import { runLoad } from './harness.mjs';

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// ---- fault-injecting origin ----------------------------------------------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><head><script src="/ok.js"></script><script src="/boom.js"></script><script src="/missing.js"></script><script src="/slow.js"></script></head></html>');
    return;
  }
  if (url.pathname === '/ok.js') {
    res.writeHead(200, { 'content-type': 'application/javascript', 'cf-cache-status': 'HIT' });
    res.end('console.log(1)');
    return;
  }
  if (url.pathname === '/boom.js') {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('nope');
    return;
  }
  if (url.pathname === '/missing.js') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('gone');
    return;
  }
  if (url.pathname === '/slow.js') return; // hang forever -> timeout
  res.writeHead(404).end('?');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const graph = {
  page_url: `${base}/`,
  viewport: 1920,
  srcset_mode: 'spec',
  assets: [
    { path: '/ok.js', kind: 'js' },
    { path: '/boom.js', kind: 'js' },
    { path: '/missing.js', kind: 'js' },
    { path: '/slow.js', kind: 'js' },
  ],
};

const opts = (o) => ({ base, users: 1, duration: 5, think: 0, repeat: false, out: null, label: '', concurrency: 4, timeout: 600, warmup: 0, quiet: true, wire: false, rangeVideo: false, ...o });

// ---- 1. mixed 200/500/404/timeout ----------------------------------------
const r1 = await runLoad(graph, opts());
check('does not throw on mixed failures', true);
check('counts 200 (document + ok.js)', r1.requests.status_distribution['200'] === 2, `got ${r1.requests.status_distribution['200']}`);
check('counts 500', r1.requests.status_distribution['500'] === 1, `got ${r1.requests.status_distribution['500']}`);
check('counts 404', r1.requests.status_distribution['404'] === 1, `got ${r1.requests.status_distribution['404']}`);
check('counts timeout', r1.requests.timeouts === 1, `got ${r1.requests.timeouts}`);
check('non_200 counted', r1.requests.non_200 === 2, `got ${r1.requests.non_200}`);
check('total requests 5', r1.requests.total === 5, `got ${r1.requests.total}`);
check('pageview still completed', r1.pageviews.completed === 1, `got ${r1.pageviews.completed}`);
check('all result fields non-null', r1.throughput_mbps !== null && r1.latency_ms.p50 !== null && r1.requests.per_second !== null);
check('error_messages captured', Object.keys(r1.requests.error_messages).length >= 1, JSON.stringify(r1.requests.error_messages));

// ---- 2. connection refused ------------------------------------------------
// Use a real closed high port. Port 1 is rejected by undici as a "bad port",
// which is a policy error rather than a genuine ECONNREFUSED.
const closedPort = await new Promise((resolve) => {
  const s = http.createServer();
  s.listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => resolve(p));
  });
});
const deadUrl = `http://127.0.0.1:${closedPort}/`;
const dead = { ...graph, page_url: deadUrl, assets: [] };
const r2 = await runLoad(dead, opts({ base: `http://127.0.0.1:${closedPort}` }));
check('connection error counted, no throw', r2.requests.connection_errors >= 1, `got ${r2.requests.connection_errors}, errs=${JSON.stringify(r2.requests.error_distribution)}`);
check('pageview marked failed', r2.pageviews.failed === 1, `got ${r2.pageviews.failed}`);
check('latency fields still populated', r2.latency_ms.p50 !== null, `p50=${r2.latency_ms.p50}`);

// ---- 3. DNS failure -------------------------------------------------------
const bad = { ...graph, page_url: 'http://no-such-host.invalid/', assets: [] };
const r3 = await runLoad(bad, opts({ base: 'http://no-such-host.invalid', timeout: 2000 }));
check('dns error counted, no throw', r3.requests.connection_errors >= 1, `got ${r3.requests.connection_errors}`);

// ---- 4. --repeat stops at the deadline -----------------------------------
const r4 = await runLoad(graph, opts({ repeat: true, duration: 1.2 }));
check('--repeat stops near duration', r4.wall_clock_s < 4, `wall=${r4.wall_clock_s}s`);
check('--repeat did more than one pageview', r4.pageviews.completed > 1, `got ${r4.pageviews.completed}`);

// ---- 5. all-zeros run is still well-formed -------------------------------
const empty = { ...graph, assets: [] };
const r5 = await runLoad(empty, opts({ duration: 0.2 }));
check('empty asset list does not divide by zero', Number.isFinite(r5.throughput_mbps), `mbps=${r5.throughput_mbps}`);

server.closeAllConnections?.();
server.close(() => {});
server.unref();

const failed = results.filter((r) => !r.pass);
console.log('');
console.log(`${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length ? 1 : 0;
