#!/usr/bin/env node
'use strict';

/**
 * Restore rehearsal pada fixture backup terisolasi (T14 / #144).
 *
 * Tujuan tunggal: membuktikan bahwa dump yang dibuat dari SATU database fixture
 * benar-benar dapat dipulihkan UTUH — daftar tabel, jumlah baris, isi tiap
 * tabel, RELASI antar tabel, dan objek schema (trigger/routine/event) — tanpa
 * pernah menyentuh database operasional, snapshot rekonsiliasi, maupun klon
 * testbench yang sedang dipakai pekerja lain.
 *
 * Kenapa bukan `scripts/verify-backup-file-restore.mjs` saja: skrip itu men-drill
 * dump yang SUDAH ADA di `backups/` dan targetnya dibatasi ke `genbi_jatim` /
 * `genbi_jatim_initial_production`. Untuk #144 kita butuh round-trip yang
 * membuktikan dump FIKSI kita sendiri dapat dipulihkan, pada database sekali
 * pakai, tanpa bergantung pada snapshot nyata mana pun.
 *
 * Kenapa bukan `genbi_jatim_testbench`: database itu dipakai bersama runner lain.
 * Rehearsal ini membuat DUA database BARU bersufiks run id:
 *
 *   genbi_jatim_rehearsal_src_<runid>  — dibangun dari migrasi + fixture sintetis
 *   genbi_jatim_rehearsal_rt_<runid>   — hasil restore dump fixture tersebut
 *
 * Keduanya melewati guard yang sama dengan testbench (`./guard.cjs`) dan
 * dihapus lagi di akhir kecuali `--keep` diminta.
 *
 * Pemakaian:
 *   TESTBENCH_ALLOW=1 node scripts/testbench/restore-rehearsal.cjs --allow-testbench
 *   TESTBENCH_ALLOW=1 node scripts/testbench/restore-rehearsal.cjs --allow-testbench \
 *     --evidence-dir .scratch/auto-admin-e2e/release/restore-rehearsal --keep
 *
 * Batas kejujuran bukti: rehearsal ini membuktikan ROUND-TRIP dump/restore pada
 * fixture sintetis. Ia TIDAK membuktikan restore snapshot produksi/rekonsiliasi
 * dan tidak menggantikan `verify-backup-file-restore.mjs`.
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');

const {
  assertTestbenchDatabase,
  defaultCloneUrl,
  EXPLICIT_FLAG,
  DENIED_DATABASES,
  CLONE_PREFIX,
} = require('./guard.cjs');

const API_ROOT = path.resolve(__dirname, '..', '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
const DEFAULT_EVIDENCE_DIR = path.join(REPO_ROOT, '.scratch', 'auto-admin-e2e', 'release', 'restore-rehearsal');
const TRIGGER_MIGRATION = path.join(
  REPO_ROOT,
  'apps/api/prisma/migrations/20260922170000_enforce_active_cms_assignment/migration.sql',
);

/** Klon bersama milik runner testbench lain; rehearsal ini dilarang menulisnya. */
const SHARED_TESTBENCH_DATABASE = 'genbi_jatim_testbench';

const FIXTURE_PREFIX = 'rhrs';
const FIXTURE_PASSWORD = 'rehearsal-only-password-not-for-deployment';

const DEFAULT_MYSQL_BIN = 'C:\\laragon\\bin\\mysql\\mysql-8.4.3-winx64\\bin\\mysql.exe';
const DEFAULT_MYSQLDUMP_BIN = 'C:\\laragon\\bin\\mysql\\mysql-8.4.3-winx64\\bin\\mysqldump.exe';
const COMMAND_TIMEOUT_MS = Number(process.env.REHEARSAL_TIMEOUT_MS ?? 300_000);

class RehearsalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RehearsalError';
  }
}

const quoteIdentifier = (value) => {
  if (!/^[a-zA-Z0-9_]+$/.test(value)) throw new RehearsalError(`Unsafe database identifier: ${value}`);
  return `\`${value}\``;
};
const nowIso = () => new Date().toISOString();

function resolvePrismaCli() {
  const pkgPath = require.resolve('prisma/package.json', { paths: [API_ROOT] });
  const pkg = require(pkgPath);
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.prisma;
  const resolved = path.resolve(path.dirname(pkgPath), bin);
  if (!fs.existsSync(resolved)) throw new RehearsalError(`CLI Prisma tidak ditemukan di ${resolved}`);
  return resolved;
}

const resolveMySQLBin = () =>
  process.env.MYSQL_BIN && process.env.MYSQL_BIN.trim()
    ? process.env.MYSQL_BIN.trim()
    : fs.existsSync(DEFAULT_MYSQL_BIN)
      ? DEFAULT_MYSQL_BIN
      : 'mysql';

const resolveMySQLDumpBin = () =>
  process.env.MYSQLDUMP_BIN && process.env.MYSQLDUMP_BIN.trim()
    ? process.env.MYSQLDUMP_BIN.trim()
    : fs.existsSync(DEFAULT_MYSQLDUMP_BIN)
      ? DEFAULT_MYSQLDUMP_BIN
      : 'mysqldump';

function run(command, args, { input, env, cwd, label } = {}) {
  const result = spawnSync(command, args, {
    input,
    env: env ?? process.env,
    cwd: cwd ?? API_ROOT,
    maxBuffer: 512 * 1024 * 1024,
    timeout: COMMAND_TIMEOUT_MS,
    windowsHide: true,
  });
  if (result.error) throw new RehearsalError(`${label} gagal dijalankan: ${result.error.message}`);
  if (result.status !== 0) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : String(result.stderr ?? '');
    throw new RehearsalError(`${label} keluar dengan status ${result.status}: ${stderr.slice(0, 600).trim()}`);
  }
  return result.stdout ?? Buffer.alloc(0);
}

/**
 * Password dibaca dari URL klon yang sudah dibuat guard.
 *
 * Nilainya HANYA dipakai sebagai argumen CLI dan TIDAK PERNAH masuk ke berkas
 * bukti. Guard sengaja tidak mengembalikan password, jadi rehearsal harus
 * mengambilnya sendiri di sini.
 */
function connectionFromUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  return {
    host: parsed.hostname,
    port: parsed.port || '3306',
    user: decodeURIComponent(parsed.username || ''),
    password: decodeURIComponent(parsed.password || ''),
  };
}

function urlWithDatabase(connection, database) {
  const auth = connection.password
    ? `${encodeURIComponent(connection.user)}:${encodeURIComponent(connection.password)}`
    : encodeURIComponent(connection.user);
  return `mysql://${auth}@${connection.host}:${connection.port}/${database}`;
}

function parseArgs(argv) {
  const args = { keep: false, evidenceDir: DEFAULT_EVIDENCE_DIR, runId: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--keep') args.keep = true;
    else if (token === '--evidence-dir') args.evidenceDir = path.resolve(argv[++i]);
    else if (token === '--run-id') args.runId = argv[++i];
    else if (token === '--allow-testbench') continue;
    else throw new RehearsalError(`Argumen tidak dikenal: ${token}`);
  }
  return args;
}

/* -------------------------------------------------------------------------- */
/* Primitif MySQL                                                             */
/* -------------------------------------------------------------------------- */

function makeJournal() {
  const entries = [];
  return {
    entries,
    record: (label, targetDatabase) => entries.push({ label, targetDatabase: targetDatabase ?? null }),
  };
}

function mysqlArgsFor(connection, { database = null } = {}) {
  const args = ['--host', connection.host, '--port', connection.port, '--user', connection.user];
  if (connection.password) args.push(`--password=${connection.password}`);
  if (database) args.push(database);
  return args;
}

function runMysqlSql(connection, sql, targetDatabase, label, journal) {
  journal.record(label, targetDatabase);
  return run(
    resolveMySQLBin(),
    [...mysqlArgsFor(connection, { database: targetDatabase }), '-N', '-B', '--default-character-set=utf8mb4', '-e', sql],
    { label },
  ).toString('utf8');
}

function queryRows(connection, sql, targetDatabase, label, journal) {
  return runMysqlSql(connection, sql, targetDatabase, label, journal)
    .split(/\r?\n/)
    .filter((line) => line.length > 0);
}

const tableList = (connection, database, journal) =>
  queryRows(
    connection,
    `SELECT table_name FROM information_schema.tables WHERE table_schema='${database}' AND table_type='BASE TABLE' ORDER BY table_name;`,
    database,
    `tables(${database})`,
    journal,
  );

const objectInventory = (connection, database, journal) => {
  const sql = [
    `SELECT CONCAT('TRIGGER:', trigger_name) FROM information_schema.triggers WHERE trigger_schema='${database}'`,
    `SELECT CONCAT('ROUTINE:', routine_name) FROM information_schema.routines WHERE routine_schema='${database}'`,
    `SELECT CONCAT('EVENT:', event_name) FROM information_schema.events WHERE event_schema='${database}'`,
  ].join(' UNION ALL ');
  return queryRows(connection, `${sql} ORDER BY 1;`, database, `objects(${database})`, journal).sort();
};

const rowCount = (connection, database, table, journal) =>
  Number(
    queryRows(
      connection,
      `SELECT COUNT(*) FROM ${quoteIdentifier(database)}.${quoteIdentifier(table)};`,
      database,
      `count(${table})`,
      journal,
    )[0],
  );

function tableColumns(connection, database, table, journal) {
  const rows = queryRows(
    connection,
    `SELECT column_name FROM information_schema.columns WHERE table_schema='${database}' AND table_name='${table}' ORDER BY ordinal_position;`,
    database,
    `columns(${table})`,
    journal,
  );
  if (rows.length === 0) throw new RehearsalError(`Tabel ${table} tidak punya kolom terbaca.`);
  return rows;
}

/**
 * Digest isi satu tabel, dihitung di server.
 *
 * Setiap baris di-hash lebih dulu (`MD5(CONCAT_WS('|', ...))`), lalu digest
 * baris diurutkan dan digabung. Bentuknya menghapus dua sumber keraguan:
 * urutan fisik baris tidak berpengaruh, dan gabungan digest berlebar tetap
 * tidak ambigu batas baris. Kolom NULL dibedakan eksplisit dari string, dan
 * seluruh kolom ikut dihitung — termasuk foreign key — sehingga digest yang
 * cocok sekaligus membuktikan RELASI antar baris ikut pulih.
 */
function tableDigest(connection, database, table, journal) {
  const columns = tableColumns(connection, database, table, journal);
  const exprs = columns.map((column) => {
    const ref = quoteIdentifier(column);
    return `IF(${ref} IS NULL, 'NULL', CONCAT('V', CAST(${ref} AS CHAR)))`;
  });
  const sql =
    `SET SESSION group_concat_max_len=1073741824; ` +
    `SELECT IFNULL(MD5(GROUP_CONCAT(rowHash ORDER BY rowHash SEPARATOR '')), 'EMPTY') FROM (` +
    `SELECT MD5(CONCAT_WS('|', ${exprs.join(', ')})) AS rowHash ` +
    `FROM ${quoteIdentifier(database)}.${quoteIdentifier(table)}) AS rows_digest;`;
  const value = queryRows(connection, sql, database, `digest(${table})`, journal)[0];
  if (typeof value !== 'string' || value.length === 0)
    throw new RehearsalError(`Digest ${table} tidak dapat dihitung.`);
  return value;
}

/**
 * Probe relasi.
 *
 * `links` = jumlah baris yang berhasil di-JOIN ke induknya (relasi utuh bila
 * jumlahnya cocok antara sumber dan hasil restore). `orphans` = baris yatim
 * (harus 0). Karena keduanya dihitung dari kunci asing yang sama, pasangan
 * `links` + digest per tabel memberi bukti isi DAN keterkaitan.
 */
function relationshipProbes() {
  return [
    { name: 'period->commissariat', kind: 'links', sql: 'SELECT COUNT(*) FROM period p JOIN commissariat c ON c.id=p.commissariatId' },
    { name: 'division->period+commissariat', kind: 'links', sql: 'SELECT COUNT(*) FROM division d JOIN period p ON p.id=d.periodId JOIN commissariat c ON c.id=d.commissariatId' },
    { name: 'membership->period+commissariat', kind: 'links', sql: 'SELECT COUNT(*) FROM membership m JOIN period p ON p.id=m.periodId JOIN commissariat c ON c.id=m.commissariatId' },
    { name: 'membership->division (tertaut)', kind: 'links', sql: 'SELECT COUNT(*) FROM membership m JOIN division d ON d.id=m.divisionId' },
    { name: 'program->commissariat', kind: 'links', sql: 'SELECT COUNT(*) FROM program_kerja pk JOIN commissariat c ON c.id=pk.commissariatId' },
    { name: 'program->period', kind: 'links', sql: 'SELECT COUNT(*) FROM program_kerja pk JOIN period p ON p.id=pk.periodId' },
    { name: 'program->division', kind: 'links', sql: 'SELECT COUNT(*) FROM program_kerja pk JOIN division d ON d.id=pk.divisionId' },
    { name: 'programartifact->program', kind: 'links', sql: 'SELECT COUNT(*) FROM programartifact pa JOIN program_kerja pk ON pk.id=pa.programKerjaId' },
    { name: 'programartifact(rev)->revisi', kind: 'links', sql: 'SELECT COUNT(*) FROM programartifact pa JOIN programkerjarevision r ON r.id=pa.revisionId' },
    { name: 'program_photo->program', kind: 'links', sql: 'SELECT COUNT(*) FROM program_kerja_photo ph JOIN program_kerja pk ON pk.id=ph.programKerjaId' },
    { name: 'program_media->program', kind: 'links', sql: 'SELECT COUNT(*) FROM program_media_asset pm JOIN program_kerja pk ON pk.id=pm.programKerjaId' },
    { name: 'program_media(rev)->revisi', kind: 'links', sql: 'SELECT COUNT(*) FROM program_media_asset pm JOIN programkerjarevision r ON r.id=pm.revisionId' },
    { name: 'programrevision->program', kind: 'links', sql: 'SELECT COUNT(*) FROM programkerjarevision r JOIN program_kerja pk ON pk.id=r.programKerjaId' },
    { name: 'assignment->account+user', kind: 'links', sql: 'SELECT COUNT(*) FROM cmsassignment a JOIN cmsaccount ca ON ca.id=a.cmsAccountId JOIN user u ON u.id=ca.userId' },
    { name: 'assignment->scope', kind: 'links', sql: 'SELECT COUNT(*) FROM cmsassignment a JOIN commissariat c ON c.id=a.commissariatId JOIN period p ON p.id=a.periodId' },
    { name: 'news->commissariat', kind: 'links', sql: 'SELECT COUNT(*) FROM news n JOIN commissariat c ON c.id=n.commissariatId' },
    { name: 'newsrevision->news', kind: 'links', sql: 'SELECT COUNT(*) FROM newsrevision r JOIN news n ON n.id=r.newsId' },
    { name: 'newscoverasset->news', kind: 'links', sql: 'SELECT COUNT(*) FROM newscoverasset a JOIN news n ON n.id=a.newsId' },
    { name: 'session->account', kind: 'links', sql: 'SELECT COUNT(*) FROM cmssession s JOIN cmsaccount ca ON ca.id=s.cmsAccountId' },
    { name: 'auditevent->account', kind: 'links', sql: 'SELECT COUNT(*) FROM auditevent e JOIN cmsaccount ca ON ca.id=e.cmsAccountId' },

    { name: 'orphan period', kind: 'orphans', sql: 'SELECT COUNT(*) FROM period p LEFT JOIN commissariat c ON c.id=p.commissariatId WHERE c.id IS NULL' },
    { name: 'orphan division', kind: 'orphans', sql: 'SELECT COUNT(*) FROM division d LEFT JOIN period p ON p.id=d.periodId LEFT JOIN commissariat c ON c.id=d.commissariatId WHERE p.id IS NULL OR c.id IS NULL' },
    { name: 'orphan membership', kind: 'orphans', sql: 'SELECT COUNT(*) FROM membership m LEFT JOIN period p ON p.id=m.periodId LEFT JOIN commissariat c ON c.id=m.commissariatId WHERE p.id IS NULL OR c.id IS NULL' },
    { name: 'orphan program', kind: 'orphans', sql: 'SELECT COUNT(*) FROM program_kerja pk LEFT JOIN commissariat c ON c.id=pk.commissariatId WHERE c.id IS NULL' },
    { name: 'orphan programartifact', kind: 'orphans', sql: 'SELECT COUNT(*) FROM programartifact pa LEFT JOIN program_kerja pk ON pk.id=pa.programKerjaId WHERE pk.id IS NULL' },
    { name: 'artifact STAGED tanpa revisi hidup', kind: 'orphans', sql: "SELECT COUNT(*) FROM programartifact pa LEFT JOIN programkerjarevision r ON r.id=pa.revisionId WHERE pa.visibility='STAGED' AND (pa.revisionId IS NULL OR r.id IS NULL)" },
    { name: 'orphan program_photo', kind: 'orphans', sql: 'SELECT COUNT(*) FROM program_kerja_photo ph LEFT JOIN program_kerja pk ON pk.id=ph.programKerjaId WHERE pk.id IS NULL' },
    { name: 'orphan program_media', kind: 'orphans', sql: 'SELECT COUNT(*) FROM program_media_asset pm LEFT JOIN program_kerja pk ON pk.id=pm.programKerjaId WHERE pk.id IS NULL' },
    { name: 'orphan programrevision', kind: 'orphans', sql: 'SELECT COUNT(*) FROM programkerjarevision r LEFT JOIN program_kerja pk ON pk.id=r.programKerjaId WHERE pk.id IS NULL' },
    { name: 'orphan cmsaccount', kind: 'orphans', sql: 'SELECT COUNT(*) FROM cmsaccount ca LEFT JOIN user u ON u.id=ca.userId WHERE u.id IS NULL' },
    { name: 'orphan cmsassignment', kind: 'orphans', sql: 'SELECT COUNT(*) FROM cmsassignment a LEFT JOIN cmsaccount ca ON ca.id=a.cmsAccountId WHERE ca.id IS NULL' },
    { name: 'assignment scope tidak lengkap', kind: 'orphans', sql: 'SELECT COUNT(*) FROM cmsassignment a WHERE a.commissariatId IS NOT NULL AND (a.commissariatId NOT IN (SELECT id FROM commissariat) OR a.periodId IS NULL OR a.periodId NOT IN (SELECT id FROM period))' },
    { name: 'orphan newsrevision', kind: 'orphans', sql: 'SELECT COUNT(*) FROM newsrevision r LEFT JOIN news n ON n.id=r.newsId WHERE n.id IS NULL' },
    { name: 'coverasset tanpa induk', kind: 'orphans', sql: 'SELECT COUNT(*) FROM newscoverasset a LEFT JOIN news n ON n.id=a.newsId LEFT JOIN newsrevision r ON r.id=a.revisionId WHERE n.id IS NULL AND r.id IS NULL' },
    { name: 'orphan auditevent', kind: 'orphans', sql: 'SELECT COUNT(*) FROM auditevent e LEFT JOIN cmsaccount ca ON ca.id=e.cmsAccountId WHERE ca.id IS NULL' },
  ];
}

function probeValues(connection, database, journal) {
  const result = {};
  for (const probe of relationshipProbes())
    result[probe.name] = {
      kind: probe.kind,
      value: Number(queryRows(connection, `${probe.sql};`, database, `probe(${probe.name})`, journal)[0]),
    };
  return result;
}

/* -------------------------------------------------------------------------- */
/* Fixture                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Trigger `CmsAssignment` dibuat migrasi dengan body berakhir `;`. mysqldump
 * menyalin ACTION_STATEMENT apa adanya ke dalam `/*!50003 ... *\/`, sehingga
 * `...NULL); *\/;` memutus komentar versi dan restore gagal dengan
 * `ERROR 1064 near '*\/'`. Ini BUKAN bug baru: `genbi_jatim` sudah diperbaiki
 * lewat `scripts/repair-trigger-definition.mjs`, dan komentar skrip itu
 * menjelaskan gejalanya persis.
 *
 * Database fixture karena itu disiapkan lebih dulu: body trigger dibaca dari
 * berkas migrasi yang sudah direview dan TEPAT satu karakter diubah (buang `;`
 * di akhir), sesuai aturan skrip perbaikan resmi. Tidak ada berkas produk yang
 * disentuh, dan tidak ada database di luar fixture ini yang diubah.
 */
function makeReplayableTriggers(connection, database, journal) {
  if (!fs.existsSync(TRIGGER_MIGRATION)) throw new RehearsalError(`Migrasi trigger tidak ditemukan: ${TRIGGER_MIGRATION}`);
  const migration = fs.readFileSync(TRIGGER_MIGRATION, 'utf8');

  const statements = [];
  const repaired = [];
  const pattern = /CREATE TRIGGER `([^`]+)`\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON `([^`]+)`\s+FOR EACH ROW\s+([\s\S]*?);\s*\n/g;
  let match;
  while ((match = pattern.exec(migration)) !== null) {
    const [, name, timing, event, table, rawBody] = match;
    const body = rawBody.trim();
    if (!/^\s*SET\s/i.test(body))
      throw new RehearsalError(`Body trigger ${name} tidak dikenali; rehearsal menolak menebak.`);
    statements.push(`DROP TRIGGER IF EXISTS ${quoteIdentifier(name)};`);
    statements.push(
      `CREATE TRIGGER ${quoteIdentifier(name)} ${timing} ${event} ON ${quoteIdentifier(table)} FOR EACH ROW ${body};`,
    );
    repaired.push(name);
  }
  if (repaired.length !== 2)
    throw new RehearsalError(`Diharapkan 2 trigger pada migrasi, ditemukan ${repaired.length}.`);

  runMysqlSql(connection, statements.join('\n'), database, 'repair triggers (fixture)', journal);

  const stored = objectInventory(connection, database, journal).filter((entry) => entry.startsWith('TRIGGER:'));
  if (stored.length !== 2)
    throw new RehearsalError(`Trigger fixture tidak terpasang lengkap: ${stored.join(', ') || 'tidak ada'}.`);

  const trailing = queryRows(
    connection,
    `SELECT CONCAT(trigger_name, '|', RIGHT(ACTION_STATEMENT, 1)) FROM information_schema.triggers WHERE trigger_schema='${database}' ORDER BY trigger_name;`,
    database,
    'verify trigger bodies',
    journal,
  );
  for (const row of trailing) {
    const [, last] = row.split('|');
    if (last === ';')
      throw new RehearsalError(`Body trigger ${row} masih berakhir ';'; dump tidak akan dapat di-replay.`);
  }
  return { repaired, reason: 'body migrasi berakhir ";" sehingga dump teksnya tidak dapat di-replay (ERROR 1064 near "*/")' };
}

async function seedFixture(url, runId) {
  process.env.DATABASE_URL = url;
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcrypt');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const prefix = `${FIXTURE_PREFIX}${runId}`;
  const created = { commissariats: [], periods: [], divisions: [], accounts: [], programs: [], artifacts: [] };

  try {
    const passwordHash = await bcrypt.hash(FIXTURE_PASSWORD, 10);

    const commissariatIds = [];
    for (const entry of [
      { slug: `${prefix}-alfa`, name: `Fixture Alfa ${prefix}`, university: 'Universitas Fixture Alfa' },
      { slug: `${prefix}-beta`, name: `Fixture Beta ${prefix}`, university: 'Universitas Fixture Beta' },
    ]) {
      const row = await prisma.commissariat.create({
        data: { ...entry, logo: '/assets/logos/genbi.svg', description: `Fixture rehearsal ${entry.name}; aman dihapus.` },
      });
      commissariatIds.push(row.id);
      created.commissariats.push({ id: row.id, slug: row.slug });
    }

    const periodIds = [];
    for (const spec of [
      { label: 'RHR-2097/2098', commissariatId: commissariatIds[0] },
      { label: 'RHR-2098/2099', commissariatId: commissariatIds[0] },
      { label: 'RHR-2099/2100', commissariatId: commissariatIds[1] },
    ]) {
      const row = await prisma.period.create({ data: spec });
      periodIds.push(row.id);
      created.periods.push({ id: row.id, label: row.label });
    }

    const divisionIds = [];
    for (const spec of [
      { name: `Fixture Divisi Pendidikan ${prefix}`, commissariatId: commissariatIds[0], periodId: periodIds[1] },
      { name: `Fixture Divisi Media ${prefix}`, commissariatId: commissariatIds[0], periodId: periodIds[1] },
      { name: `Fixture Divisi Sosial ${prefix}`, commissariatId: commissariatIds[1], periodId: periodIds[2] },
    ]) {
      const row = await prisma.division.create({
        data: { ...spec, nameKey: spec.name.trim().toLowerCase().replace(/\s+/g, ' ') },
      });
      divisionIds.push(row.id);
      created.divisions.push({ id: row.id, name: row.name });
    }

    for (const spec of [
      { username: `${prefix}-admin`, role: 'ADMIN_GLOBAL', assignment: null },
      {
        username: `${prefix}-umum`,
        role: 'SEKRETARIS_UMUM',
        assignment: { commissariatId: commissariatIds[0], periodId: periodIds[1], divisionId: null },
      },
      {
        username: `${prefix}-divisi`,
        role: 'SEKRETARIS_DIVISI',
        assignment: { commissariatId: commissariatIds[0], periodId: periodIds[1], divisionId: divisionIds[0] },
      },
      {
        username: `${prefix}-beta-divisi`,
        role: 'SEKRETARIS_DIVISI',
        assignment: { commissariatId: commissariatIds[1], periodId: periodIds[2], divisionId: divisionIds[2] },
      },
    ]) {
      const user = await prisma.user.create({
        data: { username: spec.username, password: passwordHash, name: `Fixture ${spec.username}`, role: 'ADMIN' },
      });
      const account = await prisma.cmsAccount.create({
        data: { userId: user.id, role: spec.role, mustChangePassword: false, status: 'ACTIVE' },
      });
      if (spec.assignment)
        await prisma.cmsAssignment.create({ data: { cmsAccountId: account.id, ...spec.assignment, active: true } });
      created.accounts.push({ id: account.id, username: spec.username, role: spec.role });
    }

    for (const spec of [
      { commissariatId: commissariatIds[0], periodId: periodIds[1], divisionId: divisionIds[0], name: `Fixture Anggota ${prefix} A1`, position: 'Staff Divisi' },
      { commissariatId: commissariatIds[0], periodId: periodIds[0], divisionId: null, name: `Fixture Anggota ${prefix} A2`, position: 'Ketua Umum' },
      { commissariatId: commissariatIds[1], periodId: periodIds[2], divisionId: divisionIds[2], name: `Fixture Anggota ${prefix} B1`, position: 'Staff Divisi' },
    ])
      await prisma.membership.create({
        data: { ...spec, studyProgram: 'Ilmu Fixture', publicationStatus: 'PUBLISHED' },
      });

    for (const spec of [
      {
        programKe: 9001,
        namaProker: `Fixture Program Alfa ${prefix}`,
        divisi: `Fixture Divisi Pendidikan ${prefix}`,
        formatPelaksanaan: 'Offline',
        status: 'Selesai',
        deskripsiProker: 'Program fixture rehearsal dengan dokumen privat dan revisi.',
        publicationStatus: 'PUBLISHED',
        executionStatus: 'COMPLETED',
        commissariatId: commissariatIds[0],
        periodId: periodIds[1],
        divisionId: divisionIds[0],
        hasManagedGallery: true,
      },
      {
        programKe: 9002,
        namaProker: `Fixture Program Beta ${prefix}`,
        divisi: `Fixture Divisi Sosial ${prefix}`,
        formatPelaksanaan: 'Online',
        status: 'Rencana',
        deskripsiProker: 'Program fixture komisariat kedua untuk pemeriksaan lintas-tenant.',
        publicationStatus: 'SUBMITTED',
        executionStatus: 'PLANNED',
        commissariatId: commissariatIds[1],
        periodId: periodIds[2],
        divisionId: divisionIds[2],
        hasManagedGallery: false,
      },
    ]) {
      const row = await prisma.programKerja.create({ data: spec });
      created.programs.push({ id: row.id, namaProker: row.namaProker });
    }

    const revision = await prisma.programKerjaRevision.create({
      data: {
        programKerjaId: created.programs[0].id,
        namaProker: `Fixture Usulan Revisi ${prefix}`,
        divisi: `Fixture Divisi Pendidikan ${prefix}`,
        formatPelaksanaan: 'Offline',
        deskripsiProker: 'Usulan revisi fixture untuk menguji cakupan dokumen.',
        publicationStatus: 'SUBMITTED',
        activeClaimKey: `${created.programs[0].id}:ACTIVE`,
      },
    });

    for (const spec of [
      { kind: 'PROPOSAL', visibility: 'LIVE', revisionId: null },
      { kind: 'LPJ', visibility: 'LIVE', revisionId: null },
      { kind: 'PROPOSAL', visibility: 'STAGED', revisionId: revision.id },
      { kind: 'PROPOSAL', visibility: 'SUPERSEDED', revisionId: null },
    ]) {
      const row = await prisma.programArtifact.create({
        data: {
          programKerjaId: created.programs[0].id,
          kind: spec.kind,
          visibility: spec.visibility,
          revisionId: spec.revisionId,
          storageKey: `rehearsal/${runId}/${spec.kind}-${spec.visibility}-${randomBytes(4).toString('hex')}.pdf`,
          originalFilename: `${spec.kind.toLowerCase()}-${spec.visibility.toLowerCase()}.pdf`,
          mimeType: 'application/pdf',
          byteSize: 1024,
        },
      });
      created.artifacts.push({ id: row.id, kind: row.kind, visibility: row.visibility });
    }

    await prisma.programKerjaPhoto.create({
      data: {
        programKerjaId: created.programs[0].id,
        filePath: `/uploads/proker/fixture/dok-${runId}.webp`,
        fileHash: createHash('sha256').update(`photo-${runId}`).digest('hex'),
      },
    });
    await prisma.programMediaAsset.create({
      data: {
        programKerjaId: created.programs[0].id,
        status: 'PUBLIC',
        storageKey: `/uploads/program/${created.programs[0].id}/cover-${runId}.webp`,
        originalFilename: 'cover.webp',
        mimeType: 'image/webp',
        byteSize: 2048,
        alt: 'Fixture cover',
        sortOrder: 0,
        coverKey: `${created.programs[0].id}:LIVE`,
      },
    });
    await prisma.programMediaAsset.create({
      data: {
        programKerjaId: created.programs[0].id,
        revisionId: revision.id,
        status: 'STAGED',
        storageKey: `program/${created.programs[0].id}/${runId}-staged.webp`,
        originalFilename: 'staged.webp',
        mimeType: 'image/webp',
        byteSize: 2048,
        alt: 'Fixture staged',
        sortOrder: 0,
      },
    });

    const news = await prisma.news.create({
      data: {
        title: `Fixture Berita ${prefix}`,
        slug: `${prefix}-berita`,
        content: '<p>Fixture rehearsal</p>',
        image: '/assets/images/raker.jpg',
        author: 'Fixture Author',
        publisher: 'Fixture Alfa',
        excerpt: 'Fixture rehearsal',
        publicationStatus: 'PUBLISHED',
        publishedAt: new Date('2026-01-02T00:00:00.000Z'),
        commissariatId: commissariatIds[0],
      },
    });
    await prisma.newsRevision.create({
      data: {
        newsId: news.id,
        title: news.title,
        slug: news.slug,
        excerpt: news.excerpt,
        content: news.content,
        publicationStatus: 'PUBLISHED',
        publishedAt: news.publishedAt,
      },
    });
    await prisma.newsCoverAsset.create({
      data: {
        newsId: news.id,
        storageKey: `news/${runId}/cover.webp`,
        originalFilename: 'cover.webp',
        mimeType: 'image/webp',
        byteSize: 1024,
        status: 'PUBLIC',
        role: 'COVER',
      },
    });

    const admin = created.accounts.find((account) => account.role === 'ADMIN_GLOBAL');
    await prisma.cmsSession.create({
      data: {
        cmsAccountId: admin.id,
        tokenHash: createHash('sha256').update(`fixture-session-${runId}`).digest('hex'),
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    await prisma.auditEvent.create({
      data: {
        cmsAccountId: admin.id,
        action: 'REHEARSAL_FIXTURE_SEEDED',
        entity: 'REHEARSAL',
        entityId: runId,
        metadata: { runId },
      },
    });

    const counts = {
      commissariats: created.commissariats.length,
      periods: created.periods.length,
      divisions: created.divisions.length,
      accounts: created.accounts.length,
      programs: created.programs.length,
      artifacts: created.artifacts.length,
      memberships: 3,
    };
    if (counts.commissariats !== 2 || counts.periods !== 3 || counts.divisions !== 3 || counts.programs !== 2)
      throw new RehearsalError(`Fixture tidak lengkap: ${JSON.stringify(counts)}`);
    return { prefix, counts, revisionId: revision.id, newsId: news.id };
  } finally {
    await prisma.$disconnect();
  }
}

/* -------------------------------------------------------------------------- */
/* Alur utama                                                                 */
/* -------------------------------------------------------------------------- */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const allowFlag = process.argv.includes('--allow-testbench') ? '1' : process.env[EXPLICIT_FLAG];

  const baseUrl = defaultCloneUrl();
  const baseInfo = assertTestbenchDatabase(baseUrl, { allowFlag });

  const runId = (args.runId ?? `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`).toLowerCase();
  if (!/^[a-z0-9]{4,24}$/.test(runId)) throw new RehearsalError(`Run id tidak aman: ${runId}`);

  const sourceDatabase = `${CLONE_PREFIX}rehearsal_src_${runId}`;
  const restoreDatabase = `${CLONE_PREFIX}rehearsal_rt_${runId}`;

  /*
   * Guard dipanggil untuk SETIAP database yang akan disentuh, bukan hanya untuk
   * URL dasar. Dengan begitu rehearsal tidak dapat diarahkan ke database
   * operasional walau sumber nama diubah.
   */
  const sourceInfo = assertTestbenchDatabase(urlWithDatabase(baseInfo, sourceDatabase), { allowFlag });
  const restoreInfo = assertTestbenchDatabase(urlWithDatabase(baseInfo, restoreDatabase), { allowFlag });
  const touchedDatabases = [sourceInfo.database, restoreInfo.database];
  if (touchedDatabases.includes(SHARED_TESTBENCH_DATABASE))
    throw new RehearsalError('Rehearsal menolak memakai database testbench bersama.');
  const deniedTouched = touchedDatabases.filter((name) => DENIED_DATABASES.has(name));
  if (deniedTouched.length > 0)
    throw new RehearsalError(`Rehearsal menolak database terlarang: ${deniedTouched.join(', ')}`);

  const connection = connectionFromUrl(baseUrl);
  const sourceUrl = urlWithDatabase(connection, sourceDatabase);
  const restoreUrl = urlWithDatabase(connection, restoreDatabase);

  fs.mkdirSync(args.evidenceDir, { recursive: true });
  const evidencePath = path.join(args.evidenceDir, `restore-rehearsal-${runId}.json`);

  const journal = makeJournal();
  const evidence = {
    generatedAt: nowIso(),
    runId,
    purpose: 'round-trip dump/restore fixture terisolasi (T14 / #144)',
    limitations: [
      'Fixture sintetis, bukan snapshot produksi/rekonsiliasi.',
      'Tidak menggantikan scripts/verify-backup-file-restore.mjs untuk backup resmi.',
      'Tidak membuktikan perilaku HTTP; matriks keamanan runtime terpisah.',
      'Pembuktian "tanpa database operasional" bersifat konstruktif (allowlist target + guard), bukan dari audit server.',
    ],
    guard: {
      explicitFlag: EXPLICIT_FLAG,
      clonePrefix: CLONE_PREFIX,
      deniedDatabases: [...DENIED_DATABASES],
      touchedDatabases,
      sourceSanitizedUrl: sourceInfo.sanitizedUrl,
      restoreSanitizedUrl: restoreInfo.sanitizedUrl,
      sharedTestbenchDatabaseNeverWritten: SHARED_TESTBENCH_DATABASE,
    },
    binaries: {
      mysql: path.basename(resolveMySQLBin()),
      mysqldump: path.basename(resolveMySQLDumpBin()),
    },
    fixture: null,
    triggerRepair: null,
    dump: null,
    checks: null,
    operationalSafety: null,
    cleanup: null,
    status: 'failed',
    error: null,
  };
  const writeEvidence = () => fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');

  let sourceCreated = false;
  let restoreCreated = false;

  console.log(`[rehearsal] run     : ${runId}`);
  console.log(`[rehearsal] sumber  : ${sourceInfo.sanitizedUrl}`);
  console.log(`[rehearsal] restore : ${restoreInfo.sanitizedUrl}`);
  console.log(`[rehearsal] bukti   : ${path.relative(REPO_ROOT, evidencePath)}`);

  try {
    /* 1. Bangun database fixture dari MIGRASI repo (bukan db push). */
    console.log('[rehearsal] 1/7 buat database fixture + migrate deploy');
    runMysqlSql(
      connection,
      `DROP DATABASE IF EXISTS ${quoteIdentifier(sourceDatabase)}; CREATE DATABASE ${quoteIdentifier(sourceDatabase)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
      null,
      'create fixture database',
      journal,
    );
    sourceCreated = true;
    run(process.execPath, [resolvePrismaCli(), 'migrate', 'deploy'], {
      label: 'prisma migrate deploy',
      env: { ...process.env, DATABASE_URL: sourceUrl, NODE_ENV: 'test' },
    });
    const sourceTablesAfterMigrate = tableList(connection, sourceDatabase, journal);
    if (sourceTablesAfterMigrate.length === 0)
      throw new RehearsalError('Migrasi tidak menghasilkan tabel apa pun pada database fixture.');

    /* 2. Siapkan trigger yang dapat di-replay, lalu seed fixture sintetis. */
    console.log('[rehearsal] 2/7 siapkan trigger + seed fixture');
    evidence.triggerRepair = makeReplayableTriggers(connection, sourceDatabase, journal);
    const fixture = await seedFixture(sourceUrl, runId);
    evidence.fixture = { prefix: fixture.prefix, counts: fixture.counts };

    /* 3. Dump database fixture (Buffer, tanpa perantara shell). */
    console.log('[rehearsal] 3/7 dump fixture');
    journal.record('mysqldump(fixture)', sourceDatabase);
    const dumpBytes = run(
      resolveMySQLDumpBin(),
      [
        ...mysqlArgsFor(connection),
        '--single-transaction',
        '--skip-lock-tables',
        '--no-tablespaces',
        '--set-gtid-purged=OFF',
        '--skip-comments',
        '--skip-dump-date',
        '--no-create-db',
        '--routines',
        '--events',
        '--triggers',
        '--default-character-set=utf8mb4',
        '--order-by-primary',
        '--skip-extended-insert',
        sourceDatabase,
      ],
      { label: 'mysqldump(fixture)' },
    );
    if (dumpBytes.length === 0) throw new RehearsalError('mysqldump menghasilkan berkas kosong.');
    const dumpSha256 = createHash('sha256').update(dumpBytes).digest('hex');
    const dumpPath = path.join(args.evidenceDir, `fixture-${runId}.sql`);
    fs.writeFileSync(dumpPath, dumpBytes);
    evidence.dump = {
      file: path.relative(REPO_ROOT, dumpPath),
      bytes: dumpBytes.length,
      sha256: dumpSha256,
      mentionsSourceDatabase: dumpBytes.toString('utf8').split(sourceDatabase).length - 1,
    };
    writeEvidence();

    /* 4. Kumpulkan keadaan sumber: tabel, baris, digest, objek, relasi. */
    console.log('[rehearsal] 4/7 inventaris sumber');
    const sourceTables = tableList(connection, sourceDatabase, journal);
    const sourceObjects = objectInventory(connection, sourceDatabase, journal);
    const sourceCounts = {};
    const sourceDigests = {};
    for (const table of sourceTables) {
      sourceCounts[table] = rowCount(connection, sourceDatabase, table, journal);
      sourceDigests[table] = tableDigest(connection, sourceDatabase, table, journal);
    }
    const sourceProbes = probeValues(connection, sourceDatabase, journal);

    /* 5. Restore dump ke database sekali pakai. */
    console.log('[rehearsal] 5/7 restore dump');
    runMysqlSql(
      connection,
      `DROP DATABASE IF EXISTS ${quoteIdentifier(restoreDatabase)}; CREATE DATABASE ${quoteIdentifier(restoreDatabase)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`,
      null,
      'create restore database',
      journal,
    );
    restoreCreated = true;
    /*
     * Dump dialirkan sebagai Buffer UTUH lewat stdin — bukan lewat shell — supaya
     * byte yang masuk ke server persis sama dengan byte yang di-sha256 di atas.
     * Database tujuan diberikan sebagai argumen sehingga setiap pernyataan di
     * dalam dump dijalankan pada database rehearsal, bukan pada `DATABASE_URL`
     * mana pun yang kebetulan aktif.
     */
    run(
      resolveMySQLBin(),
      [...mysqlArgsFor(connection), '--default-character-set=utf8mb4', restoreDatabase],
      { input: dumpBytes, label: 'mysql(restore)' },
    );

    /* 6. Bandingkan sumber vs hasil restore. */
    console.log('[rehearsal] 6/7 bandingkan');
    const restoredTables = tableList(connection, restoreDatabase, journal);
    const restoredObjects = objectInventory(connection, restoreDatabase, journal);
    const restoredCounts = {};
    const restoredDigests = {};
    for (const table of restoredTables) {
      restoredCounts[table] = rowCount(connection, restoreDatabase, table, journal);
      restoredDigests[table] = tableDigest(connection, restoreDatabase, table, journal);
    }
    const restoredProbes = probeValues(connection, restoreDatabase, journal);

    const tableListMatches = JSON.stringify(sourceTables) === JSON.stringify(restoredTables);
    const objectsMatch = JSON.stringify(sourceObjects) === JSON.stringify(restoredObjects);
    const missingTables = sourceTables.filter((table) => !restoredTables.includes(table));
    const extraTables = restoredTables.filter((table) => !sourceTables.includes(table));
    const countMismatches = sourceTables
      .filter((table) => sourceCounts[table] !== restoredCounts[table])
      .map((table) => ({ table, source: sourceCounts[table], restored: restoredCounts[table] }));
    const digestMismatches = sourceTables
      .filter((table) => sourceCounts[table] === restoredCounts[table] && sourceDigests[table] !== restoredDigests[table])
      .map((table) => ({ table, source: sourceDigests[table], restored: restoredDigests[table] }));
    const probeMismatches = Object.keys(sourceProbes)
      .filter((name) => sourceProbes[name].value !== restoredProbes[name].value)
      .map((name) => ({ probe: name, source: sourceProbes[name].value, restored: restoredProbes[name].value }));
    const orphanViolations = Object.entries(restoredProbes)
      .filter(([, probe]) => probe.kind === 'orphans' && probe.value !== 0)
      .map(([name, probe]) => ({ probe: name, orphans: probe.value }));

    evidence.checks = {
      tableCount: sourceTables.length,
      tableListMatches,
      objectsMatch,
      missingTables,
      extraTables,
      sourceObjects,
      restoredObjects,
      rowCountsMatch: countMismatches.length === 0,
      countMismatches,
      contentDigestsMatch: digestMismatches.length === 0,
      digestMismatches,
      relationshipsMatch: probeMismatches.length === 0,
      probeMismatches,
      orphanViolations,
      relationshipProbes: restoredProbes,
      tableDigests: Object.keys(sourceDigests).map((table) => ({
        table,
        source: sourceDigests[table],
        restored: restoredDigests[table],
        rows: sourceCounts[table],
      })),
    };

    const passed =
      tableListMatches &&
      objectsMatch &&
      countMismatches.length === 0 &&
      digestMismatches.length === 0 &&
      probeMismatches.length === 0 &&
      orphanViolations.length === 0;

    /* 7. Keamanan operasional (konstruktif) + bersih-bersih. */
    console.log('[rehearsal] 7/7 keamanan operasional + bersih-bersih');
    const allowedTargets = new Set([sourceDatabase, restoreDatabase]);
    const offendingCommands = journal.entries.filter(
      (entry) => entry.targetDatabase !== null && !allowedTargets.has(entry.targetDatabase),
    );
    evidence.operationalSafety = {
      method: 'allowlist konstruktif: setiap perintah dieksekusi dengan target database eksplisit',
      allowedTargets: [...allowedTargets],
      deniedDatabases: [...DENIED_DATABASES],
      sharedTestbenchDatabase: SHARED_TESTBENCH_DATABASE,
      commandsRecorded: journal.entries.length,
      commandsTargetingAllowedDatabase: journal.entries.filter(
        (entry) => entry.targetDatabase !== null && allowedTargets.has(entry.targetDatabase),
      ).length,
      commandsTargetingOtherDatabase: offendingCommands,
      operationalDatabaseTouched: offendingCommands.length > 0,
      note: 'server-side audit trail (general log) tidak diaktifkan, sehingga jaminan bersifat konstruktif.',
    };
    if (offendingCommands.length > 0)
      throw new RehearsalError(`Ada perintah dengan target di luar allowlist: ${JSON.stringify(offendingCommands)}`);

    if (!args.keep) {
      runMysqlSql(connection, `DROP DATABASE IF EXISTS ${quoteIdentifier(restoreDatabase)};`, null, 'drop restore database', journal);
      runMysqlSql(connection, `DROP DATABASE IF EXISTS ${quoteIdentifier(sourceDatabase)};`, null, 'drop fixture database', journal);
      sourceCreated = false;
      restoreCreated = false;
      const leftover = queryRows(
        connection,
        `SELECT schema_name FROM information_schema.schemata WHERE schema_name IN ('${sourceDatabase}','${restoreDatabase}');`,
        null,
        'verify cleanup',
        journal,
      );
      evidence.cleanup = { dropped: true, leftover };
      if (leftover.length > 0) throw new RehearsalError(`Database rehearsal masih ada setelah drop: ${leftover.join(', ')}`);
    } else {
      evidence.cleanup = { dropped: false, keptDatabases: [sourceDatabase, restoreDatabase] };
    }

    evidence.status = passed ? 'verified' : 'failed';
    evidence.finishedAt = nowIso();
    evidence.evidenceFile = path.relative(REPO_ROOT, evidencePath);
    writeEvidence();

    console.log('');
    console.log(`[rehearsal] tabel        : ${sourceTables.length}`);
    console.log(`[rehearsal] daftar tabel : ${tableListMatches ? 'cocok' : 'BEDA'}`);
    console.log(`[rehearsal] objek schema : ${objectsMatch ? 'cocok' : 'BEDA'}`);
    console.log(`[rehearsal] jumlah baris : ${countMismatches.length === 0 ? 'cocok' : `${countMismatches.length} beda`}`);
    console.log(`[rehearsal] digest isi   : ${digestMismatches.length === 0 ? 'cocok' : `${digestMismatches.length} beda`}`);
    console.log(`[rehearsal] relasi       : ${probeMismatches.length === 0 ? 'cocok' : `${probeMismatches.length} beda`}`);
    console.log(`[rehearsal] yatim         : ${orphanViolations.length === 0 ? 'tidak ada' : `${orphanViolations.length} probe`}`);
    console.log(`[rehearsal] status       : ${evidence.status}`);
    console.log(`[rehearsal] bukti        : ${path.relative(REPO_ROOT, evidencePath)}`);
    if (!passed) process.exitCode = 1;
  } catch (error) {
    evidence.error = error.message;
    evidence.status = 'failed';
    evidence.finishedAt = nowIso();
    try {
      evidence.operationalSafety = evidence.operationalSafety ?? {
        method: 'allowlist konstruktif: setiap perintah dieksekusi dengan target database eksplisit',
        allowedTargets: [sourceDatabase, restoreDatabase],
        commandsTargetingOtherDatabase: journal.entries.filter(
          (entry) => entry.targetDatabase !== null && ![sourceDatabase, restoreDatabase].includes(entry.targetDatabase),
        ),
      };
    } catch {
      /* biarkan bukti apa adanya */
    }
    writeEvidence();
    throw error;
  } finally {
    if (!args.keep) {
      for (const [name, created] of [
        [restoreDatabase, restoreCreated],
        [sourceDatabase, sourceCreated],
      ]) {
        if (!created) continue;
        try {
          runMysqlSql(connection, `DROP DATABASE IF EXISTS ${quoteIdentifier(name)};`, null, `cleanup drop ${name}`, journal);
        } catch {
          console.error(`[rehearsal] peringatan: gagal drop ${name}; periksa manual.`);
        }
      }
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    if (error && error.name === 'TestbenchGuardError') console.error(`[rehearsal] DITOLAK: ${error.message}`);
    else console.error(`[rehearsal] GAGAL: ${error && error.stack ? error.stack : error}`);
    process.exit(1);
  });
}

module.exports = { main, FIXTURE_PREFIX, FIXTURE_PASSWORD };
