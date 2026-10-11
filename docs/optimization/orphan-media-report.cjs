'use strict';
// Read-only report: which files under the API public upload root are no longer referenced
// by any database row. Reporting only — this script never deletes media.
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../..');
require('dotenv').config({ path: path.join(root, 'apps/api/.env') });
const { PrismaClient } = require('@prisma/client');

const url = new URL(process.env.DATABASE_URL || 'mysql://invalid');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
  throw new Error('Orphan report refuses a non-loopback DATABASE_URL. No credentials printed.');
}

const uploadRoot = path.join(root, 'apps/api/public/uploads');
const prisma = new PrismaClient();
const serializable = (value) => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? Number(v) : v)));

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});

async function main() {
  if (!fs.existsSync(uploadRoot)) throw new Error(`Upload root not found: ${uploadRoot}`);

  const [news, coverAssets, testimonials, homeAssets, artifacts] = await Promise.all([
    prisma.news.findMany({ select: { image: true } }),
    prisma.newsCoverAsset.findMany({ select: { storageKey: true } }),
    prisma.testimonial.findMany({ select: { image: true } }),
    prisma.homeMediaAsset.findMany({ select: { path: true } }),
    prisma.programArtifact.findMany({ select: { storageKey: true } }),
  ]);

  const references = [
    ...news.map((row) => row.image),
    ...coverAssets.map((row) => row.storageKey),
    ...testimonials.map((row) => row.image),
    ...homeAssets.map((row) => row.path),
    ...artifacts.map((row) => row.storageKey),
  ].filter(Boolean).map((value) => String(value).replace(/\\/g, '/'));

  const referenceSet = new Set(references);
  const basenames = new Set(references.map((value) => value.split('/').pop()));

  const files = walk(uploadRoot);
  const orphans = [];
  for (const file of files) {
    const relative = path.relative(uploadRoot, file).replace(/\\/g, '/');
    const basename = relative.split('/').pop();
    const referenced = referenceSet.has(relative)
      || referenceSet.has(`/uploads/${relative}`)
      || references.some((value) => value.endsWith(`/${relative}`))
      || basenames.has(basename);
    if (!referenced) orphans.push({ relative, bytes: fs.statSync(file).size });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    database: decodeURIComponent(url.pathname.replace(/^\//, '')),
    uploadRoot: path.relative(root, uploadRoot),
    filesOnDisk: files.length,
    referenceCount: references.length,
    orphanCount: orphans.length,
    orphanBytes: orphans.reduce((sum, entry) => sum + entry.bytes, 0),
    orphans,
    destructiveOperations: 0,
    note: 'Reporting only. Media files are never deleted by this script or by the test-record purge.',
  };
  const output = path.join(__dirname, 'orphan-media-report.json');
  fs.writeFileSync(output, `${JSON.stringify(serializable(report), null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(serializable({
    output: path.relative(root, output),
    uploadRoot: report.uploadRoot,
    filesOnDisk: report.filesOnDisk,
    orphanCount: report.orphanCount,
    orphanBytes: report.orphanBytes,
    sample: orphans.slice(0, 10).map((entry) => entry.relative),
  }), null, 2));
}

main()
  .catch((error) => { console.error('Orphan report failed:', error.code || error.name, String(error.message).split('\n').slice(-1)[0].replace(/mysql:\/\/[^\s]+/g, '<REDACTED>')); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
