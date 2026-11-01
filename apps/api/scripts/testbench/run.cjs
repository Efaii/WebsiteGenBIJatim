#!/usr/bin/env node
'use strict';

/**
 * Runner skenario testbench (T01 / #131).
 *
 * Menjalankan setiap berkas di `scenarios/` terhadap API yang menyala di atas
 * database klon, lalu menulis bukti JSON per skenario plus satu ringkasan.
 *
 * Keluar dengan status != 0 bila ada skenario gagal, sehingga runner ini bisa
 * dipakai sebagai gate di alur perbaikan.
 *
 * Pemakaian:
 *   TESTBENCH_ALLOW=1 node scripts/testbench/run.cjs
 *   TESTBENCH_ALLOW=1 node scripts/testbench/run.cjs --only 00-health
 */

const path = require('node:path');
const fs = require('node:fs');
const { assertTestbenchDatabase, defaultCloneUrl, EXPLICIT_FLAG } = require('./guard.cjs');
const { startApi, createClient, createPrisma, sleep, ensureArtifactRoots } = require('./harness.cjs');

const API_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
const SCENARIO_DIR = path.join(__dirname, 'scenarios');
const EVIDENCE_ROOT = path.join(REPO_ROOT, '.checkpoints', 'testbench');

function parseArgs(argv) {
  const args = { only: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only') args.only = argv[i + 1];
  }
  return args;
}

function runId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = defaultCloneUrl();
  const allowFlag = process.argv.includes('--allow-testbench') ? '1' : process.env[EXPLICIT_FLAG];
  const info = assertTestbenchDatabase(url, { allowFlag });
  const port = Number(process.env.TESTBENCH_PORT || 5199);
  const id = runId();
  const runDir = path.join(EVIDENCE_ROOT, id);
  const storageRoot = path.join(runDir, 'storage');
  fs.mkdirSync(runDir, { recursive: true });
  const artifacts = ensureArtifactRoots(runDir);

  console.log(`[testbench] run ${id}`);
  console.log(`[testbench] klon   : ${info.sanitizedUrl}`);
  console.log(`[testbench] bukti  : ${runDir}`);

  const api = await startApi({
    databaseUrl: url,
    port,
    storageRoot,
    logFile: path.join(runDir, 'api.log'),
  });
  console.log(`[testbench] API    : ${api.baseUrl} (health ${api.health.status})`);

  const prisma = createPrisma(url);
  let scenarioFiles = fs.readdirSync(SCENARIO_DIR).filter((f) => f.endsWith('.cjs')).sort();
  if (args.only) scenarioFiles = scenarioFiles.filter((f) => f.startsWith(args.only));

  const summary = { runId: id, database: info.database, host: info.host, baseUrl: api.baseUrl, startedAt: new Date().toISOString(), storageRoot, artifacts, scenarios: [] };

  try {
    for (const file of scenarioFiles) {
      const scenario = require(path.join(SCENARIO_DIR, file));
      const steps = [];
      const journal = [];
      const startedAt = new Date().toISOString();
      const record = (label, data) => { steps.push({ label, at: new Date().toISOString(), data }); };
      const log = (message) => console.log(`    · ${message}`);
      const assert = (condition, message) => {
        if (!condition) throw new Error(`assert gagal: ${message}`);
      };

      let status = 'passed';
      let error = null;
      try {
        await scenario.run({
          api,
          client: createClient(api.baseUrl, journal),
          prisma,
          record,
          assert,
          log,
          fixture: { prefix: 'tb' },
        });
      } catch (caught) {
        status = 'failed';
        error = { message: caught.message, stack: caught.stack };
      }

      const finishedAt = new Date().toISOString();
      const evidence = { scenario: scenario.name || file, file, status, startedAt, finishedAt, error, steps, network: journal };
      fs.writeFileSync(path.join(runDir, `${path.basename(file, '.cjs')}.json`), JSON.stringify(evidence, null, 2), 'utf8');
      summary.scenarios.push({ file, name: scenario.name || file, status, error: error?.message ?? null, steps: steps.length, requests: journal.length });
      console.log(`  ${status === 'passed' ? 'PASS' : 'FAIL'}  ${scenario.name || file}${error ? ` — ${error.message}` : ''}`);
      await sleep(50);
    }
  } finally {
    summary.finishedAt = new Date().toISOString();
    summary.failed = summary.scenarios.filter((s) => s.status === 'failed').length;
    fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
    await prisma.$disconnect().catch(() => {});
    await api.stop();
  }

  console.log('');
  console.log(`[testbench] skenario: ${summary.scenarios.length}, gagal: ${summary.failed}`);
  console.log(`[testbench] ringkasan: ${path.join(runDir, 'summary.json')}`);
  if (summary.failed > 0) process.exit(1);
}

if (require.main === module) {
  main().catch((error) => {
    if (error.name === 'TestbenchGuardError') console.error(`[testbench] DITOLAK: ${error.message}`);
    else console.error(`[testbench] GAGAL: ${error.stack || error.message}`);
    process.exit(1);
  });
}
