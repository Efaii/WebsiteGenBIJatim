import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { clientIpForRateLimit, loginRateLimiter } from '../middlewares/rate-limit.middleware';

/**
 * Regresi "satu ember bersama": di produksi API hanya dapat dijangkau lewat
 * Cloudflare -> cloudflared -> Caddy, sehingga `req.ip` (dihitung dari
 * `TRUST_PROXY_HOPS=1`) adalah IP hop internal yang SAMA untuk semua pengunjung.
 * Tanpa perbaikan, sepuluh login dari orang berbeda dalam 15 menit mengunci
 * seluruh situs. Tes ini mengunci perilaku yang benar pada tingkat middleware:
 * kunci limit harus mengikuti `CF-Connecting-IP`, bukan IP hop.
 */

const HOP_IP = '10.0.0.7';
const ATTEMPTS = 12;

type Harness = { url: string; server: http.Server };

async function startHarness(): Promise<Harness> {
  const app = express();
  // Meniru produksi: satu hop proxy tepercaya di depan API.
  app.set('trust proxy', 1);
  app.post('/login', loginRateLimiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { url: `http://127.0.0.1:${address.port}/login`, server };
}

function attempt(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      { method: 'POST', headers: { 'content-type': 'application/json', ...headers } },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode ?? 0));
      },
    );
    request.on('error', reject);
    request.end('{}');
  });
}

/** Semua request datang dari satu soket lokal dengan XFF yang sama, jadi
 *  `req.ip` identik; hanya `cf-connecting-ip` yang membedakan pengunjung. */
function headersFor(visitorIp: string): Record<string, string> {
  return {
    'x-forwarded-for': `${visitorIp}, ${HOP_IP}`,
    'cf-connecting-ip': visitorIp,
  };
}

test('pengunjung berbeda tidak berbagi kuota login walau IP hop sama', async () => {
  const harness = await startHarness();
  try {
    const statuses: number[] = [];
    for (let index = 1; index <= ATTEMPTS; index += 1) {
      statuses.push(await attempt(harness.url, headersFor(`198.51.100.${index}`)));
    }
    assert.deepEqual(
      statuses,
      Array.from({ length: ATTEMPTS }, () => 200),
      `setiap pengunjung harus punya kuota sendiri; dapat ${statuses.join(',')}`,
    );
  } finally {
    harness.server.close();
  }
});

test('satu pengunjung tetap dibatasi setelah 10 percobaan', async () => {
  const harness = await startHarness();
  try {
    const statuses: number[] = [];
    for (let index = 0; index < ATTEMPTS; index += 1) {
      statuses.push(await attempt(harness.url, headersFor('203.0.113.9')));
    }
    assert.deepEqual(
      statuses.slice(0, 10),
      Array.from({ length: 10 }, () => 200),
      'sepuluh percobaan pertama masih diterima',
    );
    assert.deepEqual(
      statuses.slice(10),
      Array.from({ length: ATTEMPTS - 10 }, () => 429),
      'percobaan ke-11 dan seterusnya harus ditolak',
    );
  } finally {
    harness.server.close();
  }
});

test('nilai header sampah tidak boleh mengambil alih kuota', async () => {
  const harness = await startHarness();
  try {
    const statuses: number[] = [];
    for (let index = 0; index < ATTEMPTS; index += 1) {
      statuses.push(
        await attempt(harness.url, {
          'x-forwarded-for': `203.0.113.9, ${HOP_IP}`,
          'cf-connecting-ip': `bukan-ip-${index}`,
        }),
      );
    }
    // Semua jatuh ke kunci hop yang sama, jadi tetap dibatasi seperti sebelumnya.
    assert.equal(statuses[0], 200);
    assert.equal(statuses[ATTEMPTS - 1], 429);
  } finally {
    harness.server.close();
  }
});

test('clientIpForRateLimit memakai header hanya bila bentuknya IP sah', () => {
  const withHeader = (value?: string) =>
    clientIpForRateLimit({
      get: (name: string) => (name === 'cf-connecting-ip' ? value : undefined),
      ip: HOP_IP,
      socket: { remoteAddress: HOP_IP },
    } as never);

  assert.equal(withHeader('203.0.113.9'), '203.0.113.9');
  assert.equal(withHeader('  203.0.113.9  '), '203.0.113.9');
  assert.equal(withHeader('2001:db8::1'), '2001:db8::1');
  assert.equal(withHeader('bukan-ip'), HOP_IP);
  assert.equal(withHeader('203.0.113.9, 198.51.100.1'), HOP_IP);
  assert.equal(withHeader(''), HOP_IP);
  assert.equal(withHeader(undefined), HOP_IP);
});

test('TRUST_PROXY_HOPS=0 mematikan kepercayaan pada header', () => {
  const modulePath = path.join(__dirname, '..', 'middlewares', 'rate-limit.middleware.js');
  const script = `
    const { clientIpForRateLimit } = require(${JSON.stringify(modulePath)});
    const req = {
      get: (name) => (name === 'cf-connecting-ip' ? '203.0.113.9' : undefined),
      ip: '${HOP_IP}',
      socket: { remoteAddress: '${HOP_IP}' },
    };
    process.stdout.write(clientIpForRateLimit(req));
  `;
  const result = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: { ...process.env, TRUST_PROXY_HOPS: '0' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), HOP_IP);
});
