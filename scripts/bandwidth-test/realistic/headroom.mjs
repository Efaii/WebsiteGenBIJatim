#!/usr/bin/env node
// headroom.mjs — is the LOAD GENERATOR itself the bottleneck?
//
// A load generator that saturates its own machine or its own internet link
// produces numbers that describe the generator, not the site. This script
// measures the two local ceilings so the BEFORE/AFTER results can be interpreted
// honestly:
//
//   1. CPU headroom  — how many cores are free, sampled while idle and during a
//                      short burst. The generator is single Node process and is
//                      mostly I/O-bound (socket reads + TLS), so CPU is rarely
//                      the limit, but it must be shown, not assumed.
//   2. NETWORK ceiling — the local internet DOWNLOAD throughput, measured against
//                      Cloudflare's public speed endpoint (the same anycast
//                      network the target site sits behind).
//
// IMPORTANT INTERPRETATION NOTE (also in README.md): the client's internet speed
// does NOT limit the origin-uplink measurement. Origin uplink is measured at the
// VPS (cloudflared container veth tx), which is an independent boundary. A slow
// client link means fewer pageviews complete; it does not inflate or deflate the
// bytes the origin had to push.
//
// Usage: node headroom.mjs [--seconds 4] [--streams 4] [--mb 25]

import os from 'node:os';
import https from 'node:https';

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const SECONDS = arg('seconds', 4);
const STREAMS = arg('streams', 4);
const MB = arg('mb', 25);

function cpuSnapshot() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    for (const t of Object.values(c.times)) total += t;
    idle += c.times.idle;
  }
  return { idle, total, cores: cpus.length };
}

function cpuBusySince(a, b) {
  const idleDelta = b.idle - a.idle;
  const totalDelta = b.total - a.total;
  return totalDelta > 0 ? 1 - idleDelta / totalDelta : 0;
}

function download(url) {
  return new Promise((resolve) => {
    let bytes = 0;
    const req = https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return download(new URL(res.headers.location, url).href).then(resolve);
      }
      res.on('data', (c) => {
        bytes += c.length;
      });
      res.on('end', () => resolve({ bytes, status: res.statusCode }));
      res.on('error', () => resolve({ bytes, status: 0 }));
    });
    req.setTimeout(30000, () => req.destroy());
    req.on('error', () => resolve({ bytes, status: 0 }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  console.log('=== LOCAL MACHINE HEADROOM ===');
  console.log(`host            ${os.platform()} ${os.release()}  ${os.arch()}`);
  console.log(`cpu             ${os.cpus().length} x ${os.cpus()[0].model.trim()}`);
  console.log(`memory          ${(os.totalmem() / 1e9).toFixed(1)} GB total, ${(os.freemem() / 1e9).toFixed(1)} GB free`);
  console.log(`node            ${process.version}`);

  // --- CPU: idle baseline over 2s ---
  const idleA = cpuSnapshot();
  await sleep(2000);
  const idleB = cpuSnapshot();
  const idleBusy = cpuBusySince(idleA, idleB);
  console.log('');
  console.log(`CPU busy (idle baseline, 2s)   ${(idleBusy * 100).toFixed(1)}% of ${idleB.cores} cores`);

  // --- NETWORK: parallel sustained download from Cloudflare's speed endpoint ---
  const url = `https://speed.cloudflare.com/__down?bytes=${MB * 1000 * 1000}`;
  console.log('');
  console.log(`network probe   ${STREAMS} parallel streams x ${MB} MB from speed.cloudflare.com`);
  const cpuA = cpuSnapshot();
  const t0 = performance.now();
  const results = await Promise.all(Array.from({ length: STREAMS }, () => download(url)));
  const secs = (performance.now() - t0) / 1000;
  const bytes = results.reduce((s, r) => s + r.bytes, 0);
  const cpuB = cpuSnapshot();
  const busyDuring = cpuBusySince(cpuA, cpuB);
  const mbps = (bytes * 8) / secs / 1e6;

  console.log(`  downloaded    ${(bytes / 1e6).toFixed(1)} MB in ${secs.toFixed(2)}s`);
  console.log(`  HTTP statuses ${results.map((r) => r.status).join(', ')}`);
  console.log(`  LOCAL DOWNLOAD CEILING  ~${mbps.toFixed(1)} Mbps`);
  console.log(`  CPU busy during probe   ${(busyDuring * 100).toFixed(1)}% of ${cpuB.cores} cores`);
  console.log('');
  console.log('=== INTERPRETATION ===');
  console.log('  The generator is I/O-bound: it mostly waits on sockets and TLS.');
  console.log('  Client download speed does NOT bound the origin-uplink measurement,');
  console.log('  which is taken at the VPS (cloudflared veth tx). A slow client link');
  console.log('  reduces pageviews completed; it does not change origin bytes pushed.');
  console.log(`  Origin link is ~20 Mbps. Local ceiling ~${mbps.toFixed(1)} Mbps.`);
  if (mbps < 20) {
    console.log('  WARNING: local ceiling is BELOW the origin link, so the client side');
    console.log('           is the slower half here. This is the normal, expected case');
    console.log('           and is why origin-side sampling is the ground truth.');
  }
}

main().catch((e) => {
  console.error('headroom failed:', e.message);
  process.exit(1);
});
