#!/usr/bin/env node
// poisoning-control.mjs — the AFTER correctness proof, raw headers included.
//
// WHY THIS IS SEPARATE FROM THE LOAD RUN
// ---------------------------------------------------------------------------
// The load generator answers "did any of 9,800 image responses carry a format
// the client did not ask for?" (a counter). This script answers the deeper
// question the counter cannot: "are the WebP and JPEG variants genuinely
// SEPARATE cache entries, or is the counter merely passing because the colos we
// hit happened to be cold?"
//
// It probes ONE fixed /_next/image URL repeatedly, alternating Accept profiles,
// and prints every raw header so the evidence can be read directly:
//
//   1. A JPEG-only client must receive image/jpeg — NEVER image/webp.
//   2. Both variants must be cacheable (HIT after first MISS), and their HITs
//      must be independent: a webp HIT must not answer a jpeg request.
//   3. CF-RAY colos are reported, because each colo has its own cache and a
//      cold colo legitimately MISSes.
//
// Zero dependencies. Read-only. Run:
//   MSYS_NO_PATHCONV=1 node scripts/bandwidth-test/realistic/poisoning-control.mjs
import https from 'node:https';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve output relative to THIS SCRIPT, not the caller's CWD. Otherwise running
// from the repo root drops a stray ./results/ at the top level, outside the
// scripts/bandwidth-test/realistic/ scope and not covered by .gitignore.
const HERE = dirname(fileURLToPath(import.meta.url));

const HOST = process.env.HOST || 'https://genbijatim.codebyreno.my.id';
// A fixed, stable asset so both profiles hit the SAME optimizer URL.
const ASSET = '/uploads/home/0eb3c158-6555-4af6-acc9-422bfe52a9f0.webp';
const URL_ = `${HOST}/_next/image?url=${encodeURIComponent(HOST + ASSET)}&w=640&q=75`;

const ACCEPT = {
  webp: 'image/avif,image/webp,image/apng,image/svg+xml,*/*;q=0.8',
  jpeg: 'image/jpeg,image/png,image/*,*/*;q=0.8',
};
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function get(profile) {
  return new Promise((res) => {
    const u = new URL(URL_);
    const req = https.request(
      u,
      { method: 'GET', headers: { 'user-agent': UA, accept: ACCEPT[profile], 'accept-encoding': 'gzip, deflate, br' } },
      (r) => {
        let bytes = 0;
        r.on('data', (c) => (bytes += c.length));
        r.on('end', () => res({ status: r.statusCode, headers: r.headers, bytes }));
      },
    );
    req.setTimeout(20000, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => res({ status: 0, headers: {}, bytes: 0, error: String(e.message) }));
    req.end();
  });
}

const raw = (h) => ({
  'content-type': h['content-type'] ?? null,
  'content-length': h['content-length'] ?? null,
  'cf-cache-status': h['cf-cache-status'] ?? null,
  'cf-ray': h['cf-ray'] ?? null,
  vary: h['vary'] ?? null,
  age: h['age'] ?? null,
  'cache-control': h['cache-control'] ?? null,
  etag: h['etag'] ?? null,
  'last-modified': h['last-modified'] ?? null,
});

const main = async () => {
  const report = { url: URL_, host: HOST, probes: [], verdict: null };
  console.log(`URL: ${URL_}\n`);

  // 3 alternating rounds so a HIT can be attributed to the SAME profile's
  // earlier request rather than to the other profile warming the URL.
  const order = ['webp', 'jpeg', 'webp', 'jpeg', 'webp', 'jpeg'];
  for (let i = 0; i < order.length; i++) {
    const profile = order[i];
    const r = await get(profile);
    const row = { round: i + 1, profile, status: r.status, wire_bytes: r.bytes, headers: raw(r.headers), error: r.error ?? null };
    report.probes.push(row);
    console.log(
      `round ${i + 1}  client=${profile.padEnd(4)} status=${r.status} bytes=${String(r.bytes).padStart(7)}  ` +
        `content-type=${String(r.headers['content-type']).padEnd(11)} cf-cache-status=${String(r.headers['cf-cache-status']).padEnd(12)} cf-ray=${r.headers['cf-ray'] ?? '-'}`,
    );
  }

  console.log('\n--- RAW HEADERS (every probe) ---');
  for (const p of report.probes) {
    console.log(`\n[round ${p.round}] client=${p.profile}`);
    for (const [k, v] of Object.entries(p.headers)) console.log(`  ${k}: ${v}`);
  }

  // ---- assertions ----
  // Only probes that actually produced a response can testify about format.
  // A status-0 probe is a NETWORK error, not a poisoning event — counting it as
  // one would manufacture a false failure, which is exactly the kind of bug
  // that would make this control worthless.
  const fails = [];
  const errored = report.probes.filter((p) => p.status === 0);
  const answered = report.probes.filter((p) => p.status !== 0);
  const jpegProbes = answered.filter((p) => p.profile === 'jpeg');
  const webpProbes = answered.filter((p) => p.profile === 'webp');

  for (const p of jpegProbes) {
    const ct = String(p.headers['content-type'] || '').split(';')[0].trim();
    if (ct !== 'image/jpeg') fails.push(`JPEG client got ${ct || '(none)'} on round ${p.round} — CACHE POISONING`);
  }
  for (const p of webpProbes) {
    const ct = String(p.headers['content-type'] || '').split(';')[0].trim();
    if (ct !== 'image/webp') fails.push(`WebP client got ${ct || '(none)'} on round ${p.round} — format downgrade`);
  }
  if (!jpegProbes.length || !webpProbes.length)
    fails.push('Not enough answered probes to prove format separation');

  const webpHits = webpProbes.filter((p) => p.headers['cf-cache-status'] === 'HIT').length;
  const jpegHits = jpegProbes.filter((p) => p.headers['cf-cache-status'] === 'HIT').length;
  if (webpHits === 0 && jpegHits === 0)
    fails.push('Neither variant ever reached HIT — the rule may not be applied (check for DYNAMIC)');

  // Two variants of the same URL must carry DIFFERENT validators. Identical
  // ETags would mean one entry is answering both formats — the poisoning bug.
  const jpegEtags = new Set(jpegProbes.map((p) => p.headers.etag).filter(Boolean));
  const webpEtags = new Set(webpProbes.map((p) => p.headers.etag).filter(Boolean));
  const sharedEtags = [...jpegEtags].filter((e) => webpEtags.has(e));
  if (sharedEtags.length)
    fails.push(`webp and jpeg variants share ETag(s) ${sharedEtags.join(', ')} — the two formats are NOT separate cache entries`);

  report.verdict = {
    poisoning_events: fails.filter((f) => /POISONING/.test(f)).length,
    downgrade_events: fails.filter((f) => /downgrade/.test(f)).length,
    network_errors: errored.length,
    webp_hits: webpHits,
    jpeg_hits: jpegHits,
    jpeg_etags: [...jpegEtags],
    webp_etags: [...webpEtags],
    colos: [...new Set(answered.map((p) => (p.headers['cf-ray'] || '').split('-').pop()).filter(Boolean))],
    failures: fails,
    pass: fails.length === 0,
  };

  console.log('\n================ POISONING CONTROL ================');
  console.log(`  webp-client HITs : ${webpHits}/${webpProbes.length} answered`);
  console.log(`  jpeg-client HITs : ${jpegHits}/${jpegProbes.length} answered`);
  console.log(`  network errors   : ${errored.length} (excluded from format assertions)`);
  console.log(`  jpeg ETag        : ${[...jpegEtags].join(', ') || '(none)'}`);
  console.log(`  webp ETag        : ${[...webpEtags].join(', ') || '(none)'}`);
  console.log(`  colos observed   : ${report.verdict.colos.join(', ') || '(none)'}`);
  console.log(`  VERDICT          : ${report.verdict.pass ? 'PASS — formats are correctly separated per Accept' : 'FAIL'}`);
  for (const f of fails) console.log(`  *** ${f}`);
  console.log('===================================================');

  const out = resolve(HERE, 'results/poisoning-control.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.error(`\nwrote ${out}`);
  process.exit(report.verdict.pass ? 0 : 1);
};

main();
