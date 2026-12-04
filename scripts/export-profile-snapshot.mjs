#!/usr/bin/env node
/**
 * Ekspor **snapshot data** Profil per periode dari database sumber ke satu
 * berkas JSON yang dapat dipromosikan ke lingkungan lain.
 *
 * Kenapa tidak memakai `seed_profile.ts`: skrip itu menyusun konten dari
 * fixture `data/profile-2025-2026.json`, bukan dari yang tersimpan. Begitu
 * editor menyimpan perubahan lewat CMS (judul highlight diedit, foto diunggah
 * ulang dengan nama UUID), fixture sudah kedaluwarsa dan menjalankan seed hanya
 * akan membuat konten yang berbeda dari yang dilihat orang di lokal.
 *
 * Snapshot ini yang menjadi sumber promosi: `profile_content.content` disalin
 * apa adanya, ditambah daftar `profile_media_asset` sehingga sisi penerima tahu
 * berkas mana yang wajib ada sebelum konten ditulis.
 *
 * Pemakaian (lokal, dari akar repo):
 *   node scripts/export-profile-snapshot.mjs --out .scratch/profile-snapshot
 *   node scripts/export-profile-snapshot.mjs --period 2025-2026 --out <dir>
 *
 * Hanya membaca database lokal lewat DATABASE_URL; tidak menulis ke database.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const defaultOut = path.join('.scratch', 'profile-snapshot');
// Sumber default: media yang dikelola API. Snapshot diambil dari sini supaya
// berkasnya persis yang dilayani produksi (`/data/public/profil/...`).
const defaultStorageRoot = path.join('apps', 'api', 'public', 'uploads');

const fail = (message) => {
  console.error(`❌ ${message}`);
  process.exit(1);
};

const optionValue = (args, name, fallback = null) => {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) fail(`${name} butuh sebuah nilai.`);
  return value;
};

const sha256File = async (file) => {
  const hash = createHash('sha256');
  const stream = createReadStream(file);
  stream.on('data', (chunk) => hash.update(chunk));
  await once(stream, 'end');
  return hash.digest('hex');
};

async function loadDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envFile = path.join(root, 'apps', 'api', '.env');
  let raw;
  try {
    raw = await readFile(envFile, 'utf8');
  } catch {
    fail('DATABASE_URL tidak diisi dan apps/api/.env tidak dapat dibaca.');
  }
  const line = raw.split(/\r?\n/).find((entry) => /^\s*DATABASE_URL\s*=/.test(entry));
  if (!line) fail('apps/api/.env tidak punya entri DATABASE_URL.');
  return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
}

function parseDatabaseUrl(value) {
  const url = new URL(value);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  return {
    host: url.hostname || 'localhost',
    port: url.port || '3306',
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
  };
}

/** Jalankan mysql/mariadb client dengan kredensial yang tidak lewat argv. */
function runMysql({ connection, sql, mysqlBin }) {
  return new Promise((resolve, reject) => {
    const args = [
      `--host=${connection.host}`,
      `--port=${connection.port}`,
      `--user=${connection.user}`,
      '--batch',
      '--raw',
      '--skip-column-names',
      '--default-character-set=utf8mb4',
      `--database=${connection.database}`,
      '--execute',
      sql,
    ];
    const child = spawn(mysqlBin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...(connection.password ? { MYSQL_PWD: connection.password } : {}) },
    });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(`mysql keluar dengan kode ${code}: ${Buffer.concat(err).toString('utf8').slice(0, 400)}`));
    });
    child.stdin.end();
  });
}

const spellSqlString = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

async function main() {
  const args = process.argv.slice(2);
  const outDir = path.resolve(root, optionValue(args, '--out', defaultOut));
  const periodArg = optionValue(args, '--period', null);
  const mysqlBin = process.env.MYSQL_BIN?.trim() || 'mysql';
  const storageRoot = path.resolve(
    root,
    optionValue(args, '--storage-root', process.env.PROFILE_SNAPSHOT_STORAGE_ROOT ?? defaultStorageRoot),
  );

  const databaseUrl = await loadDatabaseUrl();
  const connection = parseDatabaseUrl(databaseUrl);
  if (!LOOPBACK.has(connection.host)) {
    fail(`Ekspor snapshot hanya membaca database loopback; "${connection.host}" bukan host lokal.`);
  }

  const contentWhere = periodArg ? ` WHERE periodSlug = ${spellSqlString(periodArg)}` : '';
  const assetWhere = contentWhere;
  const contentRows = JSON.parse(
    await runMysql({
      connection,
      mysqlBin,
      sql:
        `SELECT JSON_ARRAYAGG(JSON_OBJECT('periodSlug', periodSlug, 'content', content, ` +
        `'createdAt', DATE_FORMAT(createdAt, '%Y-%m-%dT%H:%i:%s.%fZ'), ` +
        `'updatedAt', DATE_FORMAT(updatedAt, '%Y-%m-%dT%H:%i:%s.%fZ'))) ` +
        `FROM (SELECT periodSlug, content, createdAt, updatedAt FROM profile_content${contentWhere}) AS src;`,
    }),
  );
  const periods = Array.isArray(contentRows) ? contentRows : contentRows ? [contentRows] : [];
  if (periods.length === 0) fail(`Tidak ada baris profile_content${periodArg ? ` untuk ${periodArg}` : ''}.`);

  const assetRows = JSON.parse(
    await runMysql({
      connection,
      mysqlBin,
      sql:
        `SELECT JSON_ARRAYAGG(JSON_OBJECT('periodSlug', periodSlug, 'path', path, 'status', status, ` +
        `'alt', alt, 'mimeType', mimeType, 'width', width, 'height', height, 'bytes', bytes)) ` +
        `FROM (SELECT periodSlug, path, status, alt, mimeType, width, height, bytes FROM profile_media_asset` +
        `${assetWhere}) AS src;`,
    }),
  );
  const assets = Array.isArray(assetRows) ? assetRows : assetRows ? [assetRows] : [];

  // Berkas fisik yang benar-benar dilayani `/uploads/profil/...` ada di bawah
  // storage root publik; verifikasi setiap aset ada dan catat hash-nya supaya
  // sisi penerima dapat membuktikan berkasnya utuh setelah transfer.
  const files = [];
  const missing = [];
  for (const asset of assets) {
    const relative = String(asset.path).replace(/^\/uploads\//, '');
    const absolute = path.join(storageRoot, relative);
    try {
      const info = await stat(absolute);
      if (!info.isFile()) throw new Error('not a file');
      files.push({ path: asset.path, bytes: info.size, sha256: await sha256File(absolute) });
    } catch {
      missing.push(asset.path);
    }
  }
  if (missing.length > 0) {
    fail(
      `Ada ${missing.length} aset tanpa berkas fisik di ${path.relative(root, storageRoot)}: ` +
        `${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}. ` +
        'Perbaiki media sebelum mengekspor snapshot.',
    );
  }

  await mkdir(outDir, { recursive: true });
  const snapshot = {
    kind: 'profile-snapshot',
    version: 1,
    exportedFrom: { database: connection.database, host: connection.host },
    exportedAt: new Date().toISOString(),
    periods: periods.map((row) => ({
      periodSlug: row.periodSlug,
      content: row.content,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
    assets: assets.map((asset) => ({ ...asset })),
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
  };
  const snapshotFile = path.join(outDir, 'profile-snapshot.json');
  const body = `${JSON.stringify(snapshot, null, 2)}\n`;
  await writeFile(snapshotFile, body, 'utf8');

  const byPeriod = new Map();
  for (const period of snapshot.periods) {
    byPeriod.set(period.periodSlug, { content: 0, assets: 0, bytes: 0 });
  }
  for (const asset of snapshot.assets) {
    const bucket = byPeriod.get(asset.periodSlug);
    if (bucket) bucket.assets += 1;
  }
  for (const file of snapshot.files) {
    const slug = file.path.split('/')[3];
    const bucket = byPeriod.get(slug);
    if (bucket) bucket.bytes += file.bytes;
  }

  console.log(`✅ Snapshot Profil: ${path.relative(root, snapshotFile).split(path.sep).join('/')}`);
  console.log(`   sumber     : ${connection.database} (${path.relative(root, storageRoot) || storageRoot})`);
  console.log(`   periode    : ${snapshot.periods.map((period) => period.periodSlug).join(', ')}`);
  console.log(`   aset       : ${snapshot.assets.length} baris, ${snapshot.files.length} berkas, ${snapshot.files.reduce((sum, file) => sum + file.bytes, 0)} byte`);
  console.log(`   SHA-256    : ${createHash('sha256').update(body).digest('hex')}  (profile-snapshot.json)`);
  console.log('   Catatan    : berkas fisik TIDAK ikut tersalin; kirim terpisah dengan hash yang sama.');
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
