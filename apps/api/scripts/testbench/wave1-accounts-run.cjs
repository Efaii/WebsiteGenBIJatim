#!/usr/bin/env node
'use strict';

/**
 * Runner skenario akun Wave 1 (T08 #138, T09 #139).
 *
 * Mengapa bukan `run.cjs`: `run.cjs` selalu menyalakan API dari `apps/api/dist`,
 * sedangkan sesi ini bekerja di working tree yang dibagi beberapa agen. Build ke
 * `dist` bersama akan menimpa artefak agen lain. Runner ini karena itu menyala
 * dari OUT-DIR TERISOLASI di bawah `.checkpoints/`, pada port yang sudah
 * dialokasikan untuk grup akun (5203), dan hanya menjalankan skenario 09/10.
 *
 * Guard database, fixture, dan artefak tetap memakai modul yang sama
 * (`guard.cjs`, `clone.cjs`, `harness.cjs`) supaya tidak ada kebijakan kedua.
 *
 * Pemakaian:
 *   TESTBENCH_ALLOW=1 node scripts/testbench/wave1-accounts-run.cjs \
 *     --entry ../../../.checkpoints/.../dist/index.js
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { assertTestbenchDatabase, defaultCloneUrl, EXPLICIT_FLAG } = require('./guard.cjs');
const { createClient, createPrisma, sleep, ensureArtifactRoots, TEST_ENV } = require('./harness.cjs');

const API_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
const SCENARIO_DIR = path.join(__dirname, 'scenarios');
const EVIDENCE_ROOT = path.join(REPO_ROOT, '.checkpoints', 'testbench');

function parseArgs(argv) {
  const args = { only: [], entry: null, port: 5203, label: 'wave1-accounts', all: false, sharedApi: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only') args.only.push(argv[i + 1]);
    if (argv[i] === '--entry') args.entry = argv[i + 1];
    if (argv[i] === '--port') args.port = Number(argv[i + 1]);
    if (argv[i] === '--label') args.label = argv[i + 1];
    if (argv[i] === '--all') args.all = true;
    /*
     * Satu proses API per skenario secara default. Login nyata dibatasi
     * `loginRateLimiter` (10 per 15 menit per IP) pada SATU proses; menjalankan
     * banyak skenario di proses yang sama membuat skenario terakhir gagal
     * karena 429 — kegagalan lingkungan, bukan kegagalan perilaku.
     */
    if (argv[i] === '--shared-api') args.sharedApi = true;
  }
  return args;
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function waitForHealth(baseUrl, { attempts = 80, delayMs = 500 } = {}) {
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

async function startApi({ databaseUrl, port, storageRoot, logFile, entry }) {
  const out = fs.openSync(logFile, 'a');
  const env = {
    ...process.env,
    ...TEST_ENV,
    DATABASE_URL: databaseUrl,
    PORT: String(port),
    TRUST_PROXY_HOPS: '0',
    PUBLIC_STORAGE_ROOT: path.join(storageRoot, 'public'),
    PRIVATE_STORAGE_ROOT: path.join(storageRoot, 'private'),
    CREDENTIAL_DELIVERY_KEY: Buffer.alloc(32, 7).toString('base64'),
    CREDENTIAL_DELIVERY_KEY_VERSION: 'testbench-wave1',
    CMS_LOGIN_URL: 'http://localhost:3000/admin/login',
  };
  fs.mkdirSync(env.PUBLIC_STORAGE_ROOT, { recursive: true });
  fs.mkdirSync(env.PRIVATE_STORAGE_ROOT, { recursive: true });
  if (!fs.existsSync(entry)) throw new Error(`Entry API tidak ditemukan: ${entry}`);

  const child = spawn(process.execPath, [entry], { cwd: API_ROOT, env, stdio: ['ignore', out, out] });
  let exited = null;
  child.on('exit', (code, signal) => {
    exited = { code, signal };
  });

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = defaultCloneUrl();
  const allowFlag = process.argv.includes('--allow-testbench') ? '1' : process.env[EXPLICIT_FLAG];
  const info = assertTestbenchDatabase(url, { allowFlag });
  const entry = args.entry
    ? path.resolve(process.cwd(), args.entry)
    : path.join(API_ROOT, 'dist', 'index.js');
  const id = runId();
  const runDir = path.join(EVIDENCE_ROOT, `${args.label}-${id}`);
  const storageRoot = path.join(runDir, 'storage');
  fs.mkdirSync(runDir, { recursive: true });
  const artifacts = ensureArtifactRoots(runDir);

  console.log(`[wave1-accounts] run ${id}`);
  console.log(`[wave1-accounts] klon   : ${info.sanitizedUrl}`);
  console.log(`[wave1-accounts] entry  : ${entry}`);
  console.log(`[wave1-accounts] bukti  : ${runDir}`);

  const api = args.sharedApi
    ? await startApi({
        databaseUrl: url,
        port: args.port,
        storageRoot,
        logFile: path.join(runDir, 'api.log'),
        entry,
      })
    : null;
  if (api) console.log(`[wave1-accounts] API    : ${api.baseUrl} (health ${api.health.status})`);

  const prisma = createPrisma(url);
  let files = fs
    .readdirSync(SCENARIO_DIR)
    .filter((file) => file.endsWith('.cjs'))
    .sort();
  if (args.only.length > 0) files = files.filter((file) => args.only.some((prefix) => file.startsWith(prefix)));
  else if (!args.all) files = files.filter((file) => file.startsWith('09') || file.startsWith('10'));

  /*
   * Sisa akun grup ini dari run yang gagal di tengah dibersihkan SEKALI di sini,
   * bukan di dalam skenario: akun yang tertinggal memegang `activeScopeKey`
   * unik, sehingga `pickFreeDivision` kehabisan Divisi dan skenario berikutnya
   * gagal karena alasan yang salah. Fixture bersama (`tb-admin`, `tb-su-alfa`,
   * `tb-sekdiv-alfa`) tidak pernah dihapus.
   */
  const { cleanupFixtureAccountsByPrefix } = require(path.join(
    SCENARIO_DIR,
    'support',
    'accounts-fixture.cjs',
  ));
  const removed = await cleanupFixtureAccountsByPrefix(
    prisma,
    ['tb-idem-', 't09-', 'tb-sekdiv-t08-', 'tb-sekdiv-holder-'],
    { keepUsernames: ['tb-admin', 'tb-su-alfa', 'tb-sekdiv-alfa'] },
  );
  if (removed.length > 0) console.log(`[wave1-accounts] sisa akun dibersihkan: ${removed.length}`);

  const summary = {
    runId: id,
    database: info.database,
    host: info.host,
    baseUrl: api?.baseUrl ?? `http://127.0.0.1:${args.port}`,
    apiEntry: entry,
    startedAt: new Date().toISOString(),
    storageRoot,
    artifacts,
    scenarios: [],
  };

  try {
    for (const file of files) {
      const scenario = require(path.join(SCENARIO_DIR, file));
      const steps = [];
      const journal = [];
      const startedAt = new Date().toISOString();
      const record = (label, data) => steps.push({ label, at: new Date().toISOString(), data });
      const log = (message) => console.log(`    · ${message}`);
      const assert = (condition, message) => {
        if (!condition) throw new Error(`assert gagal: ${message}`);
      };

      /* Satu proses API per skenario: batas login per-IP tidak menular. */
      const scenarioApi =
        api ??
        (await startApi({
          databaseUrl: url,
          port: args.port,
          storageRoot,
          logFile: path.join(runDir, `${path.basename(file, '.cjs')}-api.log`),
          entry,
        }));
      if (!api) console.log(`[wave1-accounts] API    : ${scenarioApi.baseUrl} (health ${scenarioApi.health.status})`);

      let status = 'passed';
      let error = null;
      try {
        await scenario.run({
          api: scenarioApi,
          client: createClient(scenarioApi.baseUrl, journal),
          prisma,
          record,
          assert,
          log,
          fixture: { prefix: 'tb' },
        });
      } catch (caught) {
        status = 'failed';
        error = { message: caught.message, stack: caught.stack };
      } finally {
        if (!api) await scenarioApi.stop();
      }

      const finishedAt = new Date().toISOString();
      const evidence = {
        scenario: scenario.name || file,
        file,
        status,
        startedAt,
        finishedAt,
        error,
        steps,
        network: journal,
      };
      fs.writeFileSync(
        path.join(runDir, `${path.basename(file, '.cjs')}.json`),
        JSON.stringify(evidence, null, 2),
        'utf8',
      );
      summary.scenarios.push({
        file,
        name: scenario.name || file,
        status,
        error: error?.message ?? null,
        steps: steps.length,
        requests: journal.length,
      });
      console.log(
        `  ${status === 'passed' ? 'PASS' : 'FAIL'}  ${scenario.name || file}${error ? ` — ${error.message}` : ''}`,
      );
      await sleep(50);
    }
  } finally {
    summary.finishedAt = new Date().toISOString();
    summary.failed = summary.scenarios.filter((scenario) => scenario.status === 'failed').length;
    fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    await prisma.$disconnect().catch(() => {});
    if (api) await api.stop();
  }

  console.log('');
  console.log(`[wave1-accounts] skenario: ${summary.scenarios.length}, gagal: ${summary.failed}`);
  console.log(`[wave1-accounts] ringkasan: ${path.join(runDir, 'summary.json')}`);
  if (summary.failed > 0) process.exit(1);
}

if (require.main === module) {
  main().catch((error) => {
    if (error.name === 'TestbenchGuardError') console.error(`[wave1-accounts] DITOLAK: ${error.message}`);
    else console.error(`[wave1-accounts] GAGAL: ${error.stack || error.message}`);
    process.exit(1);
  });
}
