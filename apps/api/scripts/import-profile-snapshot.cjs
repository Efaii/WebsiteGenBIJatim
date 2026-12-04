#!/usr/bin/env node
/**
 * Impor snapshot Profil ke database + penyimpanan publik produksi.
 *
 * Jalur ini adalah kebalikan dari `scripts/export-profile-snapshot.mjs`: konten
 * ditulis apa adanya (bukan disusun ulang dari fixture), dan memakai modul hasil
 * build yang sudah ada di image API (`dist/`) sehingga **tidak perlu membangun
 * ulang image**. Dirancang untuk dijalankan di dalam container API produksi yang
 * sudah berjalan, tempat `DATABASE_URL`, `PUBLIC_STORAGE_ROOT`, dan volume media
 * sudah benar.
 *
 * Berkas dikirim dengan `docker cp` (bukan base64 lewat argv), jadi tidak ada
 * batas ukuran perintah dan hash tetap dapat diverifikasi di sisi penerima.
 *
 * Guard (semua wajib lulus; tidak ada --force):
 *  1. `NODE_ENV=production` dan host database bukan loopback;
 *  2. hash setiap berkas media harus cocok dengan yang tercatat di snapshot;
 *  3. konten periode yang sudah ada TIDAK ditimpa kecuali `--replace` diberikan;
 *  4. tiap `src` di dalam konten divalidasi lewat `validateProfileContent` —
 *     jalur yang sama dengan editor CMS — sebelum satu baris pun ditulis.
 *
 * Pemakaian (di dalam container API):
 *   node scripts/import-profile-snapshot.cjs --snapshot /tmp/profil/profile-snapshot.json --dry-run
 *   node scripts/import-profile-snapshot.cjs --snapshot /tmp/profil/profile-snapshot.json --replace
 *
 * Aman diulang: tanpa `--replace`, periode yang sudah punya konten hanya
 * dilaporkan dan tidak disentuh.
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = process.env.PROFILE_IMPORT_API_ROOT
  ? path.resolve(process.env.PROFILE_IMPORT_API_ROOT)
  : path.resolve(__dirname, '..');
const DIST = path.join(API_ROOT, 'dist');

const fail = (message) => {
  console.error(`❌ ${message}`);
  process.exit(1);
};

const info = (message) => console.log(message);
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) fail(`${name} butuh sebuah nilai.`);
  return value;
};

const snapshotArg = argValue('--snapshot');
const mediaRootArg = argValue('--media-root');
const dryRun = args.includes('--dry-run');
const replace = args.includes('--replace');
const rehearsal = args.includes('--rehearsal');

for (let index = 0; index < args.length; index += 1) {
  if (['--snapshot', '--media-root'].includes(args[index])) {
    index += 1;
    continue;
  }
  if (!['--dry-run', '--replace', '--rehearsal'].includes(args[index])) {
    fail(`Argumen tidak dikenal: ${args[index]}.`);
  }
}
if (!snapshotArg) fail('--snapshot <berkas profile-snapshot.json> wajib diisi.');
if (process.env.NODE_ENV !== 'production') fail('Impor ini hanya untuk produksi (NODE_ENV=production).');

/* ---------------- Konfigurasi runtime ---------------- */

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) fail('DATABASE_URL tidak diisi.');
const parsedDatabase = new URL(databaseUrl);
const databaseName = decodeURIComponent(parsedDatabase.pathname.replace(/^\//, ''));
const databaseHost = parsedDatabase.hostname || 'localhost';

// Dua mode yang saling mengecualikan. Mode produksi wajib host remote dan
// menolak nama database gladi; mode gladi (--rehearsal) wajib loopback dan
// DILARANG memakai nama database produksi. Karena itu opsi gladi tidak dapat
// dipakai untuk menyentuh produksi dari laptop, termasuk lewat terowongan SSH
// yang memetakan 3306 VPS ke loopback.
const PRODUCTION_DATABASES = new Set(['genbi_jatim_initial_production']);
if (rehearsal) {
  if (!LOOPBACK.has(databaseHost)) {
    fail(`Mode gladi hanya untuk host loopback, bukan "${databaseHost}".`);
  }
  if (PRODUCTION_DATABASES.has(databaseName)) {
    fail(`Mode gladi menolak database produksi "${databaseName}".`);
  }
} else {
  if (LOOPBACK.has(databaseHost)) {
    fail(`DATABASE_URL menunjuk loopback (${databaseHost}); impor ini untuk produksi.`);
  }
  if (!PRODUCTION_DATABASES.has(databaseName)) {
    fail(
      `Database target "${databaseName}" bukan database produksi yang dikenal ` +
        `(${[...PRODUCTION_DATABASES].join(', ')}).`,
    );
  }
}

const storageRoot = process.env.PUBLIC_STORAGE_ROOT?.trim();
if (!storageRoot) fail('PUBLIC_STORAGE_ROOT tidak diisi.');
if (!fs.existsSync(storageRoot) || !fs.statSync(storageRoot).isDirectory()) {
  fail(`PUBLIC_STORAGE_ROOT tidak ada atau bukan direktori: ${storageRoot}`);
}

/* ---------------- Baca snapshot ---------------- */

const snapshotFile = path.resolve(snapshotArg);
if (!fs.existsSync(snapshotFile)) fail(`Berkas snapshot tidak ada: ${snapshotFile}`);
let snapshot;
try {
  snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
} catch (error) {
  fail(`Snapshot bukan JSON yang sah: ${error.message}`);
}
if (snapshot.kind !== 'profile-snapshot' || snapshot.version !== 1) {
  fail(`Jenis/versi snapshot tidak dikenal: ${snapshot.kind ?? '(kosong)'} v${snapshot.version ?? '?'}.`);
}

// Berkas media dicari relatif terhadap akar yang ditentukan pemanggil, lalu
// dicoba juga relatif terhadap direktori snapshot (kasus `docker cp` seluruh
// folder sekaligus).
const mediaRootCandidates = [
  mediaRootArg ? path.resolve(mediaRootArg) : null,
  path.join(path.dirname(snapshotFile), 'media'),
  path.dirname(snapshotFile),
].filter(Boolean);
const mediaRoot = mediaRootCandidates.find(
  (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isDirectory(),
);
if (!mediaRoot) {
  fail(
    `Direktori media tidak ditemukan. Dicoba: ${mediaRootCandidates.join(', ')}. ` +
      'Kirim folder media bersama snapshot, atau isi --media-root.',
  );
}

const { validateProfileContent } = require(path.join(DIST, 'domain', 'profile-content.js'));
const { prisma } = require(path.join(DIST, 'lib', 'prisma.js'));

info('=== Impor snapshot Profil ke produksi ===');
info(`mode       : ${dryRun ? 'DRY-RUN (tanpa tulis)' : replace ? 'APPLY (REPLACE diizinkan)' : 'APPLY'}${rehearsal ? '  [GLADI — bukan produksi]' : ''}`);
info(`database   : ${databaseName} @ ${databaseHost}`);
info(`storage    : ${storageRoot}`);
info(`snapshot   : ${snapshotFile}`);
info(`media      : ${mediaRoot}`);
info('');

/* ---------------- Verifikasi berkas media ---------------- */

const missing = [];
const mismatched = [];
const verified = [];
for (const descriptor of snapshot.files) {
  const relative = descriptor.path.replace(/^\/uploads\//, '');
  const absolute = path.join(mediaRoot, relative);
  if (!fs.existsSync(absolute)) {
    missing.push(descriptor.path);
    continue;
  }
  const payload = fs.readFileSync(absolute);
  const actual = crypto.createHash('sha256').update(payload).digest('hex');
  if (actual !== descriptor.sha256 || payload.length !== descriptor.bytes) {
    mismatched.push(`${descriptor.path} (sha ${actual.slice(0, 12)} vs ${String(descriptor.sha256).slice(0, 12)})`);
    continue;
  }
  verified.push({ ...descriptor, absolute });
}
if (missing.length > 0) {
  fail(`Ada ${missing.length} berkas media hilang, contoh: ${missing.slice(0, 3).join(', ')}.`);
}
if (mismatched.length > 0) {
  fail(`Ada ${mismatched.length} berkas media berubah, contoh: ${mismatched.slice(0, 3).join(', ')}.`);
}
info(`✅ ${verified.length} berkas media lolos verifikasi SHA-256.`);

/* ---------------- Validasi konten ---------------- */

const planned = [];
for (const period of snapshot.periods) {
  const periodSlug = period.periodSlug;
  const validated = validateProfileContent(period.content, periodSlug);
  const owned = snapshot.assets.filter((asset) => asset.periodSlug === periodSlug);
  const ownedPaths = new Set(owned.map((asset) => asset.path));
  for (const referenced of validated.referencedPaths) {
    if (!ownedPaths.has(referenced)) {
      fail(`Konten ${periodSlug} merujuk ${referenced} yang tidak ada di daftar aset snapshot.`);
    }
  }
  planned.push({ periodSlug, content: validated.content, assets: owned });
  info(`✅ ${periodSlug}: ${validated.referencedPaths.length} media dirujuk, ${owned.length} aset, validasi lolos.`);
}
info('');

/* ---------------- Tulis ---------------- */

async function main() {
  const existingRows = await prisma.profileContent.findMany({
    where: { periodSlug: { in: planned.map((entry) => entry.periodSlug) } },
    select: { periodSlug: true },
  });
  const alreadyPresent = new Set(existingRows.map((row) => row.periodSlug));
  const toWrite = planned.filter((entry) => !alreadyPresent.has(entry.periodSlug) || replace);

  for (const entry of planned) {
    if (alreadyPresent.has(entry.periodSlug)) {
      info(
        replace
          ? `♻️  ${entry.periodSlug}: konten lama akan DITIMPA (--replace).`
          : `⏭️  ${entry.periodSlug}: konten sudah ada; tambahkan --replace untuk menimpanya.`,
      );
    }
  }

  if (toWrite.length === 0) {
    info('\nTidak ada periode yang perlu ditulis. Selesai tanpa perubahan.');
    return;
  }

  if (dryRun) {
    info('\n🔎 Dry-run: tidak ada yang ditulis. Rencana:');
    for (const entry of toWrite) {
      const action = alreadyPresent.has(entry.periodSlug) ? 'TIMPEN' : 'BARU';
      info(`   [${action}] ${entry.periodSlug}: ${entry.assets.length} aset, ${entry.content ? 'konten valid' : 'konten kosong'}`);
    }
    return;
  }

  // Media lebih dulu: konten yang tersimpan langsung membuat periode tampil di
  // halaman publik, jadi seluruh berkasnya harus sudah ada saat itu.
  const resolvedStorage = path.resolve(storageRoot);
  let copied = 0;
  for (const file of verified) {
    const relative = file.path.replace(/^\/uploads\//, '');
    const destination = path.join(resolvedStorage, relative);
    if (!destination.startsWith(`${resolvedStorage}${path.sep}`)) {
      fail(`Tujuan media keluar dari storage root: ${destination}`);
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file.absolute, destination);
    copied += 1;
  }
  info(`\n✅ ${copied} berkas media disalin ke ${resolvedStorage}.`);

  for (const entry of toWrite) {
    await prisma.$transaction(async (tx) => {
      for (const asset of entry.assets) {
        const data = {
          periodSlug: entry.periodSlug,
          status: asset.status === 'LIVE' ? 'LIVE' : 'STAGED',
          alt: asset.alt ?? '',
          mimeType: asset.mimeType ?? null,
          width: asset.width ?? null,
          height: asset.height ?? null,
          bytes: asset.bytes ?? null,
        };
        await tx.profileMediaAsset.upsert({
          where: { path: asset.path },
          update: data,
          create: { path: asset.path, ...data },
        });
      }
      await tx.profileContent.upsert({
        where: { periodSlug: entry.periodSlug },
        update: { content: entry.content },
        create: { periodSlug: entry.periodSlug, content: entry.content },
      });
    });
    info(`✅ ${entry.periodSlug}: ${entry.assets.length} aset + konten tersimpan.`);
  }
}

main()
  .catch((error) => fail(error instanceof Error ? error.message : String(error)))
  .finally(async () => {
    await prisma.$disconnect();
  });
