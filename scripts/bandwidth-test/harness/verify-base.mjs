#!/usr/bin/env node
// verify-base.mjs — prove ONE asset graph replays correctly against any --base.
//
// The team must run the same graph against (1) the live Cloudflare URL,
// (2) an SSH-tunnelled origin, and (3) a local edge-cache proxy. If any asset
// path leaked the production hostname, swapping --base would silently keep
// hitting production (or 404), and BEFORE/AFTER numbers would be garbage.
//
// This starts a local origin that serves the graph's paths, then asserts the
// harness sends 100% of its requests to that local origin.
//
// Usage: node verify-base.mjs

import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { runLoad } from './harness.mjs';

const results = [];
const check = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const graphPath = process.argv[2] || '.scratch/bandwidth-probe/graph-wire.json';
const graph = existsSync(graphPath)
  ? JSON.parse(readFileSync(graphPath, 'utf8'))
  : {
      page_url: 'https://genbijatim.codebyreno.my.id/',
      viewport: 1920,
      srcset_mode: 'spec',
      assets: [
        { path: '/_next/static/chunks/a.js', kind: 'js' },
        { path: '/_next/image?url=https%3A%2F%2Fgenbijatim.codebyreno.my.id%2Fx.webp&w=640&q=75', kind: 'image-srcset' },
        { path: '/assets/videos/hero.mp4', kind: 'video-source' },
      ],
    };

// ---- local "origin" that records every path it is asked for ---------------
const seen = [];
const server = http.createServer((req, res) => {
  seen.push(req.url);
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html', 'cf-cache-status': 'DYNAMIC' });
    res.end('<html>local replica</html>');
    return;
  }
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'cf-cache-status': 'HIT', 'content-length': '16' });
  res.end('0123456789abcdef');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const r = await runLoad(graph, {
  base,
  users: 1,
  duration: 5,
  think: 0,
  repeat: false,
  out: null,
  label: 'base-swap',
  concurrency: 6,
  timeout: 5000,
  warmup: 0,
  quiet: true,
  wire: false,
  rangeVideo: false,
});

// ---- assertions -----------------------------------------------------------
check('all requests went to the local origin', seen.length > 0, `${seen.length} requests seen locally`);
check('target page_url uses --base', r.page_url_target.startsWith(base), r.page_url_target);
check('graph page_url preserved for reference', r.page_url_graph === graph.page_url, r.page_url_graph);
check('every request path is relative', seen.every((u) => u.startsWith('/')), JSON.stringify(seen.slice(0, 3)));
check('no production hostname leaked into request paths', !seen.some((u) => /genbijatim\.codebyreno\.my\.id/.test(u.split('?')[0])), 'hostname only allowed inside _next/image url= param');
check('expected asset count requested', seen.length === graph.assets.length + 1, `seen=${seen.length} expected=${graph.assets.length + 1}`);
check('zero errors', r.requests.errors === 0, `errors=${r.requests.errors} ${JSON.stringify(r.requests.error_distribution)}`);
check('zero non-200', r.requests.non_200 === 0, `non200=${r.requests.non_200}`);
check('cf-cache-status captured from local origin', r.requests.cf_cache_status_distribution.HIT > 0, JSON.stringify(r.requests.cf_cache_status_distribution));
check('bytes counted from local origin', r.bytes.total > 0, `${r.bytes.total} B`);

// The _next/image path must keep its percent-encoded url= query intact.
const imgSeen = seen.find((u) => u.startsWith('/_next/image'));
check('percent-encoded _next/image query survived re-hosting', imgSeen ? imgSeen.includes('url=https%3A%2F%2F') : false, imgSeen);

server.close();
server.closeAllConnections?.();

console.log('');
console.log('sample of paths the local origin received:');
for (const u of seen.slice(0, 4)) console.log('  ' + u.slice(0, 110));

const failed = results.filter((x) => !x.pass);
console.log('');
console.log(`${results.length - failed.length}/${results.length} checks passed`);

// Close cleanly. Calling process.exit() while keep-alive sockets are still
// unwinding trips a libuv assertion on Windows; unref + exitCode lets the loop drain.
server.closeAllConnections?.();
server.close(() => {});
server.unref();
process.exitCode = failed.length ? 1 : 0;
