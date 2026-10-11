#!/usr/bin/env node
/**
 * Impor dump deployment ke database target memakai sanitizer resmi repo
 * (`sanitizeBackupSql` dari scripts/legacy-schema-preflight.mjs) — jalur yang
 * sama dengan gladi `legacy-schema-preflight restore`, tetapi diterapkan ke
 * database deployment, bukan ke database sementara.
 *
 * Guard (semua wajib lulus, tidak ada --force):
 *  1. target harus `genbi_jatim_initial_production` (nama dari DATABASE_URL);
 *  2. SHA-256 dump harus cocok dengan manifest `*.backup-manifest.json`;
 *  3. target harus kosong (tidak punya tabel aplikasi);
 *  4. sanitizer menolak dump yang membawa arahan database / cross-schema /
 *     perintah klien / SQL_MODE tak terverifikasi;
 *  5. setelah impor: daftar tabel dan daftar trigger harus sama dengan dump,
 *     dan tidak ada body trigger yang berakhir `;` (tanda cacat yang membuat
 *     guard "satu assignment aktif per akun" hilang diam-diam).
 *
 * Pemakaian:
 *   node scripts/import-deployment-dump.mjs <dump.sql> [--manifest <manifest.json>]
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDatabaseUrl, sanitizeBackupSql } from './legacy-schema-preflight.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET_DATABASE = 'genbi_jatim_initial_production';
const SOURCE_DATABASE = 'genbi_jatim_initial_production';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function mysqlArgs() {
  const raw = process.env.MYSQL_BIN_ARGS;
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((value) => typeof value !== 'string')) {
    throw new Error('MYSQL_BIN_ARGS must be a JSON array of strings.');
  }
  return parsed;
}

function mysqlRun(connection, args, { input, capture = true } = {}) {
  const argv = [...mysqlArgs(), '-h', connection.host, '-P', String(connection.port), '-u', connection.user];
  if (connection.password) argv.push(`-p${connection.password}`);
  argv.push(...args, connection.database);
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.MYSQL_BIN ?? 'mysql', argv, {
      stdio: [input ? 'pipe' : 'ignore', capture ? 'pipe' : 'inherit', 'pipe'],
    });
    let out = '';
    let err = '';
    if (child.stdout) child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out.trim());
      else reject(new Error(err.trim() || `mysql exited with code ${code}`));
    });
    if (input) child.stdin.end(input);
  });
}

function listFromSql(sql, pattern) {
  const found = new Set();
  for (const match of sql.matchAll(pattern)) found.add(match[1]);
  return [...found].sort();
}

async function main() {
  const [dumpFile, ...rest] = process.argv.slice(2);
  if (!dumpFile) throw new Error('Usage: node scripts/import-deployment-dump.mjs <dump.sql> [--manifest <manifest.json>]');
  let manifestFile = dumpFile.replace(/\.sql$/, '.backup-manifest.json');
  const flagIndex = rest.indexOf('--manifest');
  if (flagIndex >= 0) manifestFile = rest[flagIndex + 1];

  const connection = parseDatabaseUrl(process.env.DATABASE_URL ?? '');
  if (connection.database !== TARGET_DATABASE) {
    throw new Error(`Target database must be ${TARGET_DATABASE}, received ${connection.database}.`);
  }

  const dumpBuffer = await readFile(dumpFile);
  const dumpSha = sha256(dumpBuffer);
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  const manifestSha = manifest.sha256 ?? manifest.sha256Hex ?? manifest.dumpSha256;
  if (!manifestSha) throw new Error('Manifest has no sha256 field; refusing to import unverified dump.');
  if (manifestSha !== dumpSha) throw new Error(`Dump SHA-256 ${dumpSha} does not match manifest ${manifestSha}.`);

  const existing = await mysqlRun(connection, ['--batch', '--skip-column-names', '-e',
    `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '${TARGET_DATABASE}';`]);
  if (Number(existing) !== 0) throw new Error(`Target ${TARGET_DATABASE} already has ${existing} tables; refusing to import into a non-empty database.`);

  const sanitized = sanitizeBackupSql(dumpBuffer.toString('utf8'), SOURCE_DATABASE);
  const expectedTables = listFromSql(sanitized, /CREATE TABLE `([^`]+)`/g);
  const expectedTriggers = listFromSql(sanitized, /TRIGGER\s+`([^`]+)`/gi);
  if (expectedTables.length === 0) throw new Error('Sanitized dump contains no CREATE TABLE statements; refusing.');
  console.log(JSON.stringify({ step: 'sanitized', dumpSha256: dumpSha, expectedTables: expectedTables.length, expectedTriggers }, null, 2));

  await mysqlRun(connection, [], { input: Buffer.from(`USE \`${TARGET_DATABASE}\`;\n${sanitized}`), capture: false });
  console.log('impor selesai; menjalankan pemeriksaan pasca-impor');

  const triggerRows = (await mysqlRun(connection, ['--batch', '--skip-column-names', '-e',
    `SELECT TRIGGER_NAME, CHAR_LENGTH(ACTION_STATEMENT), RIGHT(ACTION_STATEMENT, 1) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '${TARGET_DATABASE}';`]))
    .split('\n').filter(Boolean).map((line) => line.split('\t'));
  const actualTriggers = triggerRows.map(([name]) => name).sort();
  const semicolonEnded = triggerRows.filter(([, , last]) => last === ';').map(([name]) => name);

  const actualTables = (await mysqlRun(connection, ['--batch', '--skip-column-names', '-e',
    `SELECT table_name FROM information_schema.tables WHERE table_schema = '${TARGET_DATABASE}' ORDER BY table_name;`]))
    .split('\n').filter(Boolean).map((line) => line.trim()).sort();

  const missingTables = expectedTables.filter((name) => !actualTables.includes(name.toLowerCase()) && !actualTables.includes(name));
  const missingTriggers = expectedTriggers.filter((name) => !actualTriggers.includes(name));
  const rowCounts = {};
  for (const table of actualTables) {
    rowCounts[table] = Number(await mysqlRun(connection, ['--batch', '--skip-column-names', '-e',
      `SELECT COUNT(*) FROM \`${table}\`;`]));
  }

  const tag = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
  const report = {
    status: missingTables.length || missingTriggers.length || semicolonEnded.length ? 'failed' : 'verified',
    verifiedAt: new Date().toISOString(),
    database: TARGET_DATABASE,
    dumpFile: path.basename(dumpFile),
    dumpSha256: dumpSha,
    manifestFile: path.basename(manifestFile),
    expectedTables: expectedTables.length,
    actualTables: actualTables.length,
    missingTables,
    expectedTriggers,
    actualTriggers,
    missingTriggers,
    triggerBodiesEndingWithSemicolon: semicolonEnded,
    rowCounts,
  };
  const outDir = path.join(ROOT, 'artifacts', 'migration');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `deployment-import-${tag}.json`);
  await writeFile(outFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'verified') {
    throw new Error(`Post-import verification failed: ${JSON.stringify({ missingTables, missingTriggers, semicolonEnded })}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
