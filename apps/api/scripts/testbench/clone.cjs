#!/usr/bin/env node
'use strict';

/**
 * Klon + fixture sintetis testbench (T01 / #131).
 *
 * `--force-reset` sengaja dipakai: klon testbench selalu dimulai dari skema
 * bersih, sehingga tidak ada sisa state antar-run. Guard memastikan perintah
 * ini tidak pernah bisa diarahkan ke database operasional.
 *
 * Pemakaian:
 *   TESTBENCH_ALLOW=1 node scripts/testbench/clone.cjs
 */

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { assertTestbenchDatabase, defaultCloneUrl, EXPLICIT_FLAG } = require('./guard.cjs');

const API_ROOT = path.resolve(__dirname, '..', '..');
const EVIDENCE_ROOT = path.resolve(API_ROOT, '..', '..', '.checkpoints', 'testbench');

const FIXTURE_PREFIX = 'tb';
const FIXTURE_PASSWORD = 'testbench-only-password';

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: API_ROOT, env, stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} ${args.join(' ')} gagal dengan status ${result.status}`);
}

/**
 * Node 20+ menolak menjalankan shim `.cmd` lewat spawnSync tanpa shell.
 * Karena itu CLI Prisma dipanggil sebagai skrip JS dengan node yang sama.
 */
function resolvePrismaCli() {
  const pkgPath = require.resolve('prisma/package.json', { paths: [API_ROOT] });
  const pkg = require(pkgPath);
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.prisma;
  const resolved = path.resolve(path.dirname(pkgPath), bin);
  if (!fs.existsSync(resolved)) throw new Error(`CLI Prisma tidak ditemukan di ${resolved}`);
  return resolved;
}

async function seed(url, info) {
  // @prisma/client membaca DATABASE_URL saat instantiasi.
  process.env.DATABASE_URL = url;
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcrypt');
  const prisma = new PrismaClient({ datasources: { db: { url } } });

  try {
    const commissariats = [
      { slug: `${FIXTURE_PREFIX}-alfa`, name: 'TB Komisariat Alfa', university: 'Universitas Testbench Alfa' },
      { slug: `${FIXTURE_PREFIX}-beta`, name: 'TB Komisariat Beta', university: 'Universitas Testbench Beta' },
    ];
    const periodLabelsBySlug = {
      [`${FIXTURE_PREFIX}-alfa`]: ['TB-2097/2098', 'TB-2098/2099', 'TB-2099/2100'],
      [`${FIXTURE_PREFIX}-beta`]: ['TB-2099/2100'],
    };
    const divisionNames = [
      'TB Divisi Pendidikan',
      'TB Divisi Kesehatan',
      'TB Divisi Lingkungan',
      'TB Divisi Media Komunikasi',
      'TB Divisi Kewirausahaan',
      'TB Divisi Sosial',
    ];
    const nameKey = (value) => value.trim().toLowerCase().replace(/\s+/g, ' ');

    const created = { commissariats: [], periods: [], divisions: [] };

    for (const c of commissariats) {
      const commissariat = await prisma.commissariat.create({
        data: {
          slug: c.slug,
          name: c.name,
          university: c.university,
          logo: '/assets/logos/genbi.svg',
          description: `Fixture testbench ${c.name}. Aman untuk dihapus.`,
        },
      });
      created.commissariats.push({ id: commissariat.id, slug: commissariat.slug });

      for (const label of periodLabelsBySlug[c.slug]) {
        const period = await prisma.period.create({
          data: { label, commissariatId: commissariat.id },
        });
        created.periods.push({ id: period.id, label, commissariatId: commissariat.id });
      }
    }

    // Enam Divisi pada Periode terbaru Komisariat Alfa.
    const alfa = created.commissariats.find((c) => c.slug === `${FIXTURE_PREFIX}-alfa`);
    const alfaNewest = created.periods
      .filter((p) => p.commissariatId === alfa.id)
      .sort((a, b) => a.label.localeCompare(b.label))
      .pop();

    for (const name of divisionNames) {
      const division = await prisma.division.create({
        data: {
          name,
          nameKey: nameKey(name),
          commissariatId: alfa.id,
          periodId: alfaNewest.id,
        },
      });
      created.divisions.push({ id: division.id, name: division.name, periodId: division.periodId });
    }

    // Akun Admin global untuk skenario; kredensial hanya berlaku di klon.
    const passwordHash = await bcrypt.hash(FIXTURE_PASSWORD, 10);
    const admin = await prisma.user.create({
      data: {
        username: `${FIXTURE_PREFIX}-admin`,
        password: passwordHash,
        name: 'TB Admin Global',
        role: 'ADMIN',
      },
    });
    const adminAccount = await prisma.cmsAccount.create({
      data: { userId: admin.id, role: 'ADMIN_GLOBAL', mustChangePassword: false, status: 'ACTIVE' },
    });

    fs.mkdirSync(EVIDENCE_ROOT, { recursive: true });
    const manifest = {
      generatedAt: new Date().toISOString(),
      database: info.database,
      host: info.host,
      prefix: FIXTURE_PREFIX,
      counts: {
        commissariats: created.commissariats.length,
        periods: created.periods.length,
        divisions: created.divisions.length,
      },
      admin: { username: `${FIXTURE_PREFIX}-admin`, cmsAccountId: adminAccount.id, passwordHint: 'lihat FIXTURE_PASSWORD di scripts/testbench/clone.cjs' },
      created,
    };
    const manifestPath = path.join(EVIDENCE_ROOT, 'fixture-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    return { manifest, manifestPath };
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  const url = defaultCloneUrl();
  const allowFlag = process.argv.includes('--allow-testbench') ? '1' : process.env[EXPLICIT_FLAG];
  const info = assertTestbenchDatabase(url, { allowFlag });

  console.log(`[testbench] target klon: ${info.sanitizedUrl}`);
  console.log('[testbench] langkah 1/3 — reset skema pada klon (db push --force-reset)');

  const env = {
    ...process.env,
    DATABASE_URL: url,
    NODE_ENV: 'test',
  };
  const prismaCli = resolvePrismaCli();

  run(process.execPath, [prismaCli, 'db', 'push', '--force-reset', '--skip-generate', '--accept-data-loss'], env);

  console.log('[testbench] langkah 2/3 — seed fixture sintetis');
  const { manifest, manifestPath } = await seed(url, info);

  console.log('[testbench] langkah 3/3 — manifest');
  console.log(`  komisariat: ${manifest.counts.commissariats}`);
  console.log(`  periode   : ${manifest.counts.periods}`);
  console.log(`  divisi    : ${manifest.counts.divisions}`);
  console.log(`  manifest  : ${manifestPath}`);
  console.log('[testbench] selesai.');
}

if (require.main === module) {
  main().catch((error) => {
    if (error.name === 'TestbenchGuardError') {
      console.error(`[testbench] DITOLAK: ${error.message}`);
    } else {
      console.error(`[testbench] GAGAL: ${error.stack || error.message}`);
    }
    process.exit(1);
  });
}

module.exports = { main, FIXTURE_PREFIX, FIXTURE_PASSWORD, EVIDENCE_ROOT };
