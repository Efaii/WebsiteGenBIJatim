'use strict';
// Read-only manifest of [UJI] test records that must be reviewed before cleanup.
// Guarantees: local DB only, SELECT-only via readSQL guard, never DELETE/UPDATE/INSERT.
// The produced ID list is what an operator approves; cleanup itself is a separate,
// explicitly approved, backed-up step (see docs/production-deployment.md).
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
require('dotenv').config({ path: path.join(root, 'apps/api/.env') });
const { PrismaClient } = require('@prisma/client');

const url = new URL(process.env.DATABASE_URL || 'mysql://invalid');
const allowedDatabases = ['/genbi_jatim', '/genbi_jatim_initial_production'];
if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.hostname !== '[::1]') {
  throw new Error('Manifest refuses non-local DATABASE_URL. No credentials printed.');
}
if (!allowedDatabases.includes(url.pathname)) {
  throw new Error('Manifest refuses an unexpected database name. No credentials printed.');
}

const prisma = new PrismaClient();
const readSQL = async sql => {
  if (!/^(SELECT|SHOW)\b/i.test(sql.trim())) throw new Error('Read-only SQL required');
  return prisma.$queryRawUnsafe(sql);
};
const scalar = async sql => Number(Object.values((await readSQL(sql))[0])[0]);
const serializable = value => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? Number(v) : v)));

const tableExists = async name => {
  const rows = await readSQL(
    `SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME)=LOWER('${name.replace(/'/g, "''")}')`,
  );
  return Number(Object.values(rows[0])[0]) > 0;
};

async function main() {
  const manifest = {
    collectedAt: new Date().toISOString(),
    scope: 'Read-only inventory of [UJI] test records in the local configured snapshot. Not remote production.',
    database: url.pathname.slice(1),
    destructiveOperations: 0,
    server: serializable(await readSQL('SELECT VERSION() AS version, @@lower_case_table_names AS lowerCaseTableNames')),
  };

  // Legacy snapshot may predate several migrations; only query tables that exist.
  const optional = {};
  for (const table of ['ProgramKerjaRevision', 'ProgramArtifact', 'NewsRevision', 'NewsCoverAsset', 'NewsSlugAlias', 'MembershipImportPreview', 'MembershipImportRow', 'MembershipImportAlias']) {
    optional[table] = await tableExists(table);
  }
  manifest.tablesPresent = optional;

  // ---- program_kerja [UJI] ----
  manifest.programs = serializable(await readSQL(`
    SELECT p.id, p.programKe, p.namaProker, p.status, p.executionStatus, p.publicationStatus,
           p.commissariatId, p.periodId, p.divisionId,
           (SELECT COUNT(*) FROM program_kerja_photo ph WHERE ph.programKerjaId = p.id) AS photoRows
    FROM program_kerja p
    WHERE p.namaProker LIKE '%[UJI]%'
    ORDER BY p.programKe ASC, p.id ASC`));

  // ---- membership [UJI] (IDs and scope only; member names are personal data) ----
  manifest.memberships = serializable(await readSQL(`
    SELECT m.id, m.publicationStatus, m.membershipStatus, m.commissariatId, m.periodId, m.divisionId,
           m.createdAt
    FROM Membership m
    WHERE m.name LIKE '%[UJI]%'
    ORDER BY m.createdAt ASC, m.id ASC`));

  // ---- news [UJI] ----
  const newsSelect = [
    'n.id', 'n.title', 'n.slug', 'n.publicationStatus', 'n.deletedAt', 'n.featuredOrder',
    'n.commissariatId', 'n.publishedAt', 'n.createdAt',
    optional.NewsRevision ? '(SELECT COUNT(*) FROM NewsRevision r WHERE r.newsId = n.id) AS revisionRows' : '0 AS revisionRows',
    optional.NewsCoverAsset ? '(SELECT COUNT(*) FROM NewsCoverAsset a WHERE a.newsId = n.id) AS coverAssetRows' : '0 AS coverAssetRows',
    optional.NewsSlugAlias ? '(SELECT COUNT(*) FROM NewsSlugAlias s WHERE s.newsId = n.id) AS slugAliasRows' : '0 AS slugAliasRows',
  ].join(', ');
  manifest.news = serializable(await readSQL(`
    SELECT ${newsSelect}
    FROM news n
    WHERE n.title LIKE '%[UJI]%' OR n.slug LIKE 'uji-%'
    ORDER BY n.createdAt ASC, n.id ASC`));

  // ---- membership import batches ----
  manifest.membershipImports = {};
  if (optional.MembershipImportPreview) {
    manifest.membershipImports.previews = serializable(await readSQL(
      'SELECT id, commissariatId, periodId, sourceFilename, status, totalRows, committedAt, createdAt FROM MembershipImportPreview ORDER BY createdAt ASC',
    ));
    manifest.membershipImports.previewCount = manifest.membershipImports.previews.length;
  } else {
    manifest.membershipImports.previews = [];
    manifest.membershipImports.previewCount = 0;
  }
  manifest.membershipImports.rowCount = optional.MembershipImportRow ? await scalar('SELECT COUNT(*) FROM MembershipImportRow') : 0;
  manifest.membershipImports.aliasCount = optional.MembershipImportAlias ? await scalar('SELECT COUNT(*) FROM MembershipImportAlias') : 0;

  // ---- summary vs audit baseline ----
  manifest.summary = {
    programUji: manifest.programs.length,
    programUjiPublished: manifest.programs.filter(p => p.publicationStatus === 'PUBLISHED').length,
    programUjiPhotoRows: manifest.programs.reduce((total, p) => total + Number(p.photoRows || 0), 0),
    membershipUji: manifest.memberships.length,
    membershipUjiPublished: manifest.memberships.filter(m => m.publicationStatus === 'PUBLISHED').length,
    newsUjiMarked: manifest.news.length,
    newsUjiPubliclyVisible: manifest.news.filter(n => n.publicationStatus === 'PUBLISHED' && n.deletedAt === null).length,
    newsUjiFeatured: manifest.news.filter(n => n.featuredOrder !== null).length,
    importPreviews: manifest.membershipImports.previewCount,
    importRows: manifest.membershipImports.rowCount,
  };

  manifest.cleanupOrder = [
    'Back up database and media off-host; record the dump SHA-256 before any deletion.',
    'Approve this manifest (hash below) as the exact ID allow-list; ids not listed must never be deleted.',
    'Delete only the listed news rows first (cascades to revisions/cover assets/slug aliases where those tables exist).',
    'Delete only the listed program_kerja rows (cascades to program_kerja_photo; also removes their media references, not the files on disk).',
    'Delete only the listed Membership rows.',
    'Review membership import preview/row/alias leftovers; delete only if the approved manifest says so.',
    'Re-run scripts/verify-initial-production.mjs and node docs/optimization/audit-readonly-db.cjs to confirm 153 programs / 431 photos / 623 memberships.',
    'Media files are NOT deleted by this plan; any file cleanup needs its own reviewed manifest.',
  ];
  manifest.destructiveOperations = 0;

  const canonical = {
    database: manifest.database,
    programs: manifest.programs.map(p => p.id),
    memberships: manifest.memberships.map(m => m.id),
    news: manifest.news.map(n => n.id),
    importPreviews: (manifest.membershipImports.previews || []).map(p => p.id),
  };
  manifest.manifestSha256 = crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');

  const output = path.join(__dirname, 'test-data-manifest.json');
  fs.writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    output: path.relative(root, output),
    database: manifest.database,
    manifestSha256: manifest.manifestSha256,
    summary: manifest.summary,
    tablesPresent: manifest.tablesPresent,
  }, null, 2));
}

main()
  .catch(error => {
    console.error('Manifest failed:', error.code || error.name, String(error.message).split('\n').slice(-1)[0].replace(/mysql:\/\/[^\s]+/g, '<REDACTED>'));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
