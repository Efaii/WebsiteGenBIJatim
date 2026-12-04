// wire.mjs — measure TRUE bytes on the wire, the way a browser's
// Network.loadingFinished `encodedDataLength` does.
//
// Why this exists: Node's global `fetch` (undici) transparently decompresses
// gzip/br responses, so `arrayBuffer().byteLength` is the DECODED size. On this
// site the HTML is ~176 KB decoded but ~21 KB on the wire (brotli). For a test
// whose whole subject is a ~20 Mbps VPS uplink, decoded size is the wrong unit.
//
// `node:http`/`node:https` do NOT auto-decompress, so summing raw chunk lengths
// gives the compressed body size. This module wraps that in a fetch-like API.

import http from 'node:http';
import https from 'node:https';

/**
 * Perform a request and report raw body bytes on the wire.
 * @param {string} url
 * @param {object} opts
 * @param {Record<string,string>} [opts.headers]
 * @param {number} [opts.timeout]   ms
 * @param {string} [opts.method]
 * @param {boolean} [opts.captureBody]  keep the body buffer (needed to parse CSS)
 * @returns {Promise<object>} never rejects; failures return status 0 + error
 */
export function wireFetch(url, opts = {}) {
  const { headers = {}, timeout = 20000, method = 'GET', captureBody = false } = opts;
  return new Promise((resolve) => {
    const t0 = performance.now();
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      resolve({ ...r, latency_ms: Number((performance.now() - t0).toFixed(2)) });
    };

    let u;
    try {
      u = new URL(url);
    } catch (err) {
      return done({ status: 0, wire_bytes: 0, decoded_bytes: 0, error: 'other', error_message: `bad url: ${err.message}`, headers: null, body: null });
    }
    const mod = u.protocol === 'https:' ? https : http;

    const req = mod.request(
      u,
      { method, headers, signal: undefined },
      (res) => {
        let wire = 0;
        const chunks = captureBody ? [] : null;
        res.on('data', (c) => {
          wire += c.length;
          if (chunks) chunks.push(c);
        });
        res.on('end', () => {
          const len = res.headers['content-length'];
          done({
            status: res.statusCode,
            wire_bytes: wire,
            // If the origin declared a length it should match what we counted;
            // keep both so a truncated/aborted response is visible.
            decoded_bytes: len != null && res.headers['content-encoding'] == null ? Number(len) : null,
            content_length_header: len != null ? Number(len) : null,
            headers: res.headers,
            body: chunks ? Buffer.concat(chunks) : null,
            error: null,
            error_message: null,
          });
        });
        res.on('error', (err) => done({ status: 0, wire_bytes: wire, decoded_bytes: 0, headers: res.headers || null, body: null, error: classifyNetError(err), error_message: String(err?.message || err) }));
      },
    );

    req.setTimeout(timeout, () => {
      req.destroy(new Error(`timeout after ${timeout}ms`));
    });
    req.on('error', (err) => {
      done({ status: 0, wire_bytes: 0, decoded_bytes: 0, headers: null, body: null, error: classifyNetError(err), error_message: String(err?.message || err) });
    });
    req.end();
  });
}

export function classifyNetError(err) {
  const chain = [];
  for (let e = err; e && chain.length < 5; e = e.cause) chain.push(e);
  const msg = chain.map((e) => `${e?.name || ''} ${e?.code || ''} ${e?.message || ''}`).join(' | ');
  if (/timeout/i.test(msg) || /ETIMEDOUT/.test(msg)) return 'timeout';
  if (/ENOTFOUND|EAI_AGAIN/.test(msg)) return 'dns';
  if (/ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|other side closed/.test(msg)) return 'connection';
  return 'other';
}

/** Header bag a browser would send for this asset kind. */
export function browserHeaders(kind, extra = {}) {
  const isImg = kind === 'image' || kind === 'image-srcset' || kind === 'image-preload';
  return {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    accept: isImg ? 'image/avif,image/webp,image/apng,*/*;q=0.8' : '*/*',
    'accept-encoding': 'gzip, deflate, br',
    'accept-language': 'en-US,en;q=0.9',
    'sec-fetch-dest': isImg ? 'image' : kind === 'js' ? 'script' : kind === 'css' ? 'style' : kind === 'font' ? 'font' : 'empty',
    'sec-fetch-mode': isImg ? 'no-cors' : 'cors',
    'sec-fetch-site': 'same-origin',
    ...extra,
  };
}
