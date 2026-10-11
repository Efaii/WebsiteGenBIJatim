import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowedDatabases = new Set(['genbi_jatim', 'genbi_jatim_initial_production']);
const manifestPath = path.join(root, 'docs/optimization/test-data-manifest.json');

const fail = (message) => { throw new Error(message); };
const tag = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const sorted = (ids) => [...ids].sort();

async function loadDatabaseUrl() {
  const raw = await readFile(path.join(root, 'apps/api/.env'), 'utf8');
  const line = raw.split(/\r?\n/).find((entry) => /^\s*DATABASE_URL\s*=/.test(entry));
  if (!line) fail('apps/api/.env has no DATABASE_URL entry.');
  return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
}

function assertGuards({ env, connection, manifest, backup }) {
  if (!env.PURGE_APPROVAL) {
    fail('Refusing to delete: set PURGE_APPROVAL to the approved manifestSha256 from docs/optimization/test-data-manifest.json.');
  }
  if (env.PURGE_APPROVAL !== manifest.manifestSha256) {
    fail(`Refusing to delete: PURGE_APPROVAL does not match the reviewed manifest (${manifest.manifestSha256}).`);
  }
  if (!backup) {
    fail('Refusing to delete: set PURGE_BACKUP_MANIFEST to a verified database backup manifest created by scripts/backup-local-snapshot.mjs.');
  }
  if (backup.database !== connection.database) {
    fail(`Refusing to delete: backup manifest is for "${backup.database}", not "${connection.database}".`);
  }
  if (!/^[a-f0-9]{64}$/i.test(String(backup.sha256 ?? ''))) {
    fail('Refusing to delete: backup manifest has no valid SHA-256.');
  }
  if (!(Number(backup.bytes) > 0)) {
    fail('Refusing to delete: backup manifest reports an empty dump.');
  }
}

async function deriveTestIds(prisma) {
  const [programs, memberships, news, previews] = await Promise.all([
    prisma.programKerja.findMany({ where: { namaProker: { contains: '[UJI]' } }, select: { id: true } }),
    prisma.membership.findMany({ where: { name: { contains: '[UJI]' } }, select: { id: true } }),
    prisma.news.findMany({
      where: { OR: [{ title: { contains: '[UJI]' } }, { slug: { startsWith: 'uji-' } }] },
      select: { id: true },
    }),
    prisma.membershipImportPreview.findMany({ select: { id: true } }),
  ]);
  return {
    programIds: sorted(programs.map((row) => row.id)),
    membershipIds: sorted(memberships.map((row) => row.id)),
    newsIds: sorted(news.map((row) => row.id)),
    previewIds: sorted(previews.map((row) => row.id)),
  };
}

function assertManifestMatchesReviewedIds(manifest, current) {
  const reviewed = {
    programIds: sorted(manifest.programs.map((row) => row.id)),
    membershipIds: sorted(manifest.memberships.map((row) => row.id)),
    newsIds: sorted(manifest.news.map((row) => row.id)),
    previewIds: sorted((manifest.membershipImports?.previews ?? []).map((row) => row.id)),
  };
  for (const key of Object.keys(reviewed)) {
    const extra = current[key].filter((id) => !reviewed[key].includes(id));
    const missing = reviewed[key].filter((id) => !current[key].includes(id));
    if (extra.length) fail(`Refusing to delete: database has ${extra.length} unreviewed ${key} (manifest is stale). Re-run the manifest first.`);
    if (missing.length) fail(`Refusing to delete: manifest lists ${missing.length} ${key} that no longer exist. Re-run the manifest first.`);
  }
  return reviewed;
}

async function counts(prisma) {
  const [programs, photos, memberships, news, publicNews, previews, rows, aliases] = await Promise.all([
    prisma.programKerja.count(),
    prisma.programKerjaPhoto.count(),
    prisma.membership.count(),
    prisma.news.count(),
    prisma.news.count({ where: { publicationStatus: 'PUBLISHED', deletedAt: null } }),
    prisma.membershipImportPreview.count(),
    prisma.membershipImportRow.count(),
    prisma.membershipImportAlias.count(),
  ]);
  return { programs, photos, memberships, news, publicNews, importPreviews: previews, importRows: rows, importAliases: aliases };
}

export async function purgeTestRecords({ env = process.env } = {}) {
  const databaseUrl = await loadDatabaseUrl();
  const url = new URL(databaseUrl);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) fail('Purge refuses a non-loopback database host.');
  if (!allowedDatabases.has(database)) fail(`Purge refuses database "${database}".`);

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const backup = env.PURGE_BACKUP_MANIFEST
    ? JSON.parse(await readFile(path.resolve(root, env.PURGE_BACKUP_MANIFEST), 'utf8'))
    : null;
  assertGuards({ env, connection: { database }, manifest, backup });

  process.env.DATABASE_URL = databaseUrl;
  const prisma = new PrismaClient();
  try {
    const current = await deriveTestIds(prisma);
    const ids = assertManifestMatchesReviewedIds(manifest, current);
    const before = await counts(prisma);

    const deleted = await prisma.$transaction(async (tx) => {
      const result = {};
      // Children first, so the purge never depends on cascade behaviour.
      result.newsRevisions = (await tx.newsRevision.deleteMany({ where: { newsId: { in: ids.newsIds } } })).count;
      result.newsCoverAssets = (await tx.newsCoverAsset.deleteMany({ where: { newsId: { in: ids.newsIds } } })).count;
      result.newsSlugAliases = (await tx.newsSlugAlias.deleteMany({ where: { newsId: { in: ids.newsIds } } })).count;
      result.news = (await tx.news.deleteMany({ where: { id: { in: ids.newsIds } } })).count;

      result.programRevisions = (await tx.programKerjaRevision.deleteMany({ where: { programKerjaId: { in: ids.programIds } } })).count;
      result.programArtifacts = (await tx.programArtifact.deleteMany({ where: { programKerjaId: { in: ids.programIds } } })).count;
      result.programPhotos = (await tx.programKerjaPhoto.deleteMany({ where: { programKerjaId: { in: ids.programIds } } })).count;
      result.programs = (await tx.programKerja.deleteMany({ where: { id: { in: ids.programIds } } })).count;

      result.memberships = (await tx.membership.deleteMany({ where: { id: { in: ids.membershipIds } } })).count;

      result.importRows = (await tx.membershipImportRow.deleteMany({ where: { previewId: { in: ids.previewIds } } })).count;
      result.importPreviews = (await tx.membershipImportPreview.deleteMany({ where: { id: { in: ids.previewIds } } })).count;
      return result;
    }, { timeout: 120000 });

    const after = await counts(prisma);
    const report = {
      purgedAt: new Date().toISOString(),
      database,
      approvalManifestSha256: manifest.manifestSha256,
      backupManifest: env.PURGE_BACKUP_MANIFEST,
      backupSha256: backup.sha256,
      reviewedIds: ids,
      deleted,
      before,
      after,
      untouchedByDesign: ['MembershipImportAlias', 'AuditEvent', 'CmsSession', 'uploaded media files on disk'],
      note: 'Test records removed after a verified backup. Media files referenced by removed rows are now orphaned but were not deleted.',
    };
    const outputDir = path.resolve(env.BACKUP_DIR ?? path.join(root, 'backups'));
    await mkdir(outputDir, { recursive: true });
    const reportFile = path.join(outputDir, `purge-report-${tag()}.json`);
    await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return { ...report, reportFile: path.relative(root, reportFile) };
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  purgeTestRecords()
    .then((result) => { console.log(JSON.stringify(result, null, 2)); })
    .catch((error) => { console.error(`Purge aborted: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
