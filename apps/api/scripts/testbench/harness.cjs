'use strict';

/**
 * Harness HTTP testbench (T01 / #131).
 *
 * Menyalakan API hasil build terhadap database klon, lalu memberi skenario:
 *   - `client`  : klien HTTP dengan cookie jar, merekam setiap pertukaran;
 *   - `prisma`  : klien database yang terikat ke klon yang sama;
 *   - `record`  : penampung bukti (status, payload, state DB) per langkah.
 *
 * Alasannya satu harness: defect yang diaudit hampir semuanya berupa divergensi
 * tulis-vs-baca dan otorisasi, sehingga hanya terbukti di seam yang benar-benar
 * menyentuh persistence dan authorization.
 */

const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { spawn } = require('node:child_process');

const API_ROOT = path.resolve(__dirname, '..', '..');

const TEST_ENV = {
  NODE_ENV: 'test',
  JWT_SECRET: 'testbench-only-jwt-secret-not-for-deployment',
  SESSION_COOKIE_SECRET: 'testbench-only-session-secret-not-for-deployment',
  ADMIN_PASSWORD: 'testbench-only-password-not-for-deployment',
  // Credential tests must never borrow the developer's delivery key via .env.
  CREDENTIAL_DELIVERY_KEY: require('node:crypto').randomBytes(32).toString('base64'),
  CREDENTIAL_DELIVERY_KEY_VERSION: 'testbench-v1',
  CMS_LOGIN_URL: 'http://localhost:3201/admin/login',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(baseUrl, { attempts = 60, delayMs = 500 } = {}) {
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return { ok: true, status: response.status, body: await response.text() };
      lastError = new Error(`/health menjawab ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(delayMs);
  }
  throw new Error(`API tidak siap setelah ${attempts} percobaan: ${lastError?.message}`);
}

/**
 * Menyalakan API terhadap klon. Melempar bila proses mati sebelum /health siap.
 */
async function startApi({ databaseUrl, port, storageRoot, logFile }) {
  // Never adopt a health response from an existing (possibly operational) API.
  // Fail before spawning or sending HTTP when another process owns the port.
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (error) => reject(new Error(`API port ${port} is unavailable: ${error.code}`)));
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(resolve));
  });
  const out = fs.openSync(logFile, 'a');
  const env = {
    ...process.env,
    ...TEST_ENV,
    DATABASE_URL: databaseUrl,
    PORT: String(port),
    PUBLIC_STORAGE_ROOT: path.join(storageRoot, 'public'),
    PRIVATE_STORAGE_ROOT: path.join(storageRoot, 'private'),
  };
  fs.mkdirSync(env.PUBLIC_STORAGE_ROOT, { recursive: true });
  fs.mkdirSync(env.PRIVATE_STORAGE_ROOT, { recursive: true });

  const entry = path.join(API_ROOT, 'dist', 'index.js');
  if (!fs.existsSync(entry)) throw new Error(`Build API tidak ditemukan di ${entry}; jalankan build lebih dulu.`);

  const child = spawn(process.execPath, [entry], { cwd: API_ROOT, env, stdio: ['ignore', out, out] });
  let exited = null;
  child.on('exit', (code, signal) => { exited = { code, signal }; });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const health = await waitForHealth(baseUrl);
    if (exited) throw new Error(`API keluar lebih awal (code=${exited.code}). Lihat ${logFile}.`);
    return {
      baseUrl,
      health,
      logFile,
      stop: async () => {
        if (exited) return;
        child.kill();
        for (let i = 0; i < 20 && !exited; i += 1) await sleep(100);
        if (!exited) child.kill('SIGKILL');
        fs.closeSync(out);
      },
    };
  } catch (error) {
    if (!exited) child.kill();
    fs.closeSync(out);
    throw new Error(`${error.message} — log: ${logFile}`);
  }
}

/**
 * Klien HTTP dengan cookie jar sederhana. Setiap pertukaran direkam ke `journal`
 * supaya bukti network bisa ditulis tanpa meminta skenario mencatat manual.
 */
function createClient(baseUrl, journal = []) {
  const cookies = new Map();

  function cookieHeader() {
    if (cookies.size === 0) return undefined;
    return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  function absorb(response) {
    const raw = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    for (const line of raw) {
      const [pair] = line.split(';');
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (value === '' || /expires=Thu, 01 Jan 1970/i.test(line)) cookies.delete(name);
      else cookies.set(name, value);
    }
  }

  async function request(method, route, options = {}) {
    const url = route.startsWith('http') ? route : `${baseUrl}${route}`;
    const headers = { ...(options.headers || {}) };
    const cookie = cookieHeader();
    if (cookie) headers.cookie = cookie;
    let body = options.body;
    if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(url, { method, headers, body, redirect: 'manual' });
    absorb(response);

    const contentType = response.headers.get('content-type') || '';
    let parsed = null;
    const text = await response.text();
    if (contentType.includes('application/json')) {
      try { parsed = JSON.parse(text); } catch { parsed = null; }
    }
    const entry = {
      method,
      url: route,
      status: response.status,
      location: response.headers.get('location') || null,
      body: parsed ?? (text.length > 4000 ? `${text.slice(0, 4000)}…[dipotong]` : text),
    };
    journal.push(entry);
    return entry;
  }

  return {
    baseUrl,
    journal,
    cookies,
    get: (route, options) => request('GET', route, options),
    post: (route, options) => request('POST', route, options),
    patch: (route, options) => request('PATCH', route, options),
    put: (route, options) => request('PUT', route, options),
    del: (route, options) => request('DELETE', route, options),
  };
}

function createPrisma(databaseUrl) {
  const { PrismaClient } = require('@prisma/client');
  return new PrismaClient({ datasources: { db: { url: databaseUrl } } });
}

/**
 * Root artefak per-run. Storage API sudah diisolasi lewat env di `startApi`;
 * screenshot, profil browser, dan unduhan dipakai oleh seam browser (T12) dan
 * tetap harus hidup di bawah run yang sama supaya tidak ada artefak yang bocor
 * ke working tree.
 */
function artifactRoots(runDir) {
  return {
    screenshots: path.join(runDir, 'screenshots'),
    browserProfile: path.join(runDir, 'browser-profile'),
    downloads: path.join(runDir, 'downloads'),
  };
}

function ensureArtifactRoots(runDir) {
  const roots = artifactRoots(runDir);
  for (const dir of Object.values(roots)) fs.mkdirSync(dir, { recursive: true });
  return roots;
}

module.exports = { API_ROOT, TEST_ENV, startApi, waitForHealth, createClient, createPrisma, sleep, artifactRoots, ensureArtifactRoots };
