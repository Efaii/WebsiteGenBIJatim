#!/usr/bin/env node
// selftest.mjs — proves the cache-poisoning counter in realistic-load.mjs
// actually FIRES. A counter that always reports 0 is indistinguishable from a
// broken counter, so the BEFORE baseline's "0 poisoning events" only means
// something if we can show the detector catches a real poisoning event.
//
// This spins up a throwaway local HTTP server that mimics a Cloudflare edge with
// a BROKEN cache rule: it caches /_next/image by URL only and ignores
// `Vary: Accept`, so the first visitor's format is served to everyone.
//
// Scenario A ("poisoned"): the server caches the WebP variant and then serves it
//   to a JPEG-only client. The counter MUST report poisoning_events > 0.
// Scenario B ("safe"): the server honours Vary: Accept and keeps separate
//   entries. The counter MUST report 0.
//
// Both scenarios run the REAL runLoad() from realistic-load.mjs, so this tests
// the shipped code path, not a copy of it.
//
// Usage: node selftest.mjs

import http from 'node:http';
import { runLoad, classifyImageFormat } from './realistic-load.mjs';

const WEBP = Buffer.alloc(1024, 1);
const JPEG = Buffer.alloc(2048, 2);

function wantsWebp(accept) {
  return /\bimage\/(avif|webp)\b/.test(String(accept || ''));
}

/**
 * A tiny origin + "edge cache".
 *   honourVary=true  -> separate cache entry per format (correct behaviour)
 *   honourVary=false -> single entry per URL, first format wins (POISONING)
 */
function makeServer({ honourVary }) {
  const cache = new Map();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const isImage = url.pathname.startsWith('/_next/image');
    const accept = req.headers.accept || '';

    if (isImage) {
      const key = honourVary ? `${url.pathname}${url.search}|${wantsWebp(accept) ? 'webp' : 'jpeg'}` : `${url.pathname}${url.search}`;
      let hit = cache.get(key);
      if (!hit) {
        hit = wantsWebp(accept)
          ? { body: WEBP, ct: 'image/webp' }
          : { body: JPEG, ct: 'image/jpeg' };
        cache.set(key, hit);
      }
      res.writeHead(200, {
        'content-type': hit.ct,
        'content-length': hit.body.length,
        'cf-cache-status': cache.has(key) ? 'HIT' : 'MISS',
        vary: 'Accept',
      });
      return res.end(hit.body);
    }

    if (url.pathname === '/') {
      const html = '<!doctype html><html><body><img src="/_next/image?url=%2Fuploads%2Fa.webp&w=640&q=75"></body></html>';
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': Buffer.byteLength(html) });
      return res.end(html);
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('nope');
  });
  return server;
}

async function scenario(name, honourVary, expectPoisoning) {
  const server = makeServer({ honourVary });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const graph = {
    page_url: `${base}/`,
    viewport: 1920,
    assets: [
      { path: '/_next/image?url=%2Fuploads%2Fa.webp&w=640&q=75', kind: 'image-srcset' },
    ],
  };

  const res = await runLoad(graph, {
    base,
    graph: '(selftest)',
    users: 10, // mixed => 9 webp, 1 jpeg; the jpeg visitor must be poisoned
    duration: 2,
    think: 0,
    acceptProfile: 'mixed',
    warm: false,
    repeat: true,
    concurrency: 6,
    timeout: 5000,
    includeVideo: false,
    quiet: true,
    jsonOnly: true,
  });
  server.close();

  const got = res.poisoning.poisoning_events;
  const pass = expectPoisoning ? got > 0 : got === 0;
  console.log(
    `${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(34)} poisoning_events=${String(got).padStart(4)} (expected ${expectPoisoning ? '>0' : '0'})  checked=${res.poisoning.format_checked}  verdict=${res.poisoning.verdict}`,
  );
  if (expectPoisoning && got > 0) {
    const e = res.poisoning.by_path[0];
    console.log(`      detected: client=${e.client_profile} got=${e.served_content_type} cf=${e.cf_cache_status} x${e.count}`);
  }
  return pass;
}

// Unit-level check of the classifier itself.
function unitChecks() {
  const cases = [
    ['jpeg', 'image/webp', 'poisoned'],
    ['jpeg', 'image/avif', 'poisoned'],
    ['jpeg', 'image/jpeg', 'ok'],
    ['jpeg', 'image/svg+xml', 'ok'],
    ['jpeg', 'image/x-icon', 'ok'],
    ['webp', 'image/webp', 'ok'],
    ['webp', 'image/avif', 'ok'],
    ['webp', 'image/jpeg', 'downgrade'],
    ['webp', 'text/html', 'unexpected'],
  ];
  let ok = true;
  for (const [prof, ct, want] of cases) {
    const got = classifyImageFormat(prof, ct);
    if (got !== want) {
      ok = false;
      console.log(`FAIL  classifyImageFormat(${prof}, ${ct}) = ${got}, want ${want}`);
    }
  }
  console.log(`${ok ? 'PASS' : 'FAIL'}  classifyImageFormat unit table (${cases.length} cases)`);
  return ok;
}

const results = [];
results.push(unitChecks());
results.push(await scenario('broken rule (ignores Vary)', false, true));
results.push(await scenario('correct rule (honours Vary)', true, false));

const allPass = results.every(Boolean);
console.log('');
console.log(allPass ? 'SELFTEST OK — the poisoning counter detects poisoning and clears a correct rule.' : 'SELFTEST FAILED');
process.exit(allPass ? 0 : 1);
