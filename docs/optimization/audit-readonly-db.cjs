'use strict';
// Audit helper: local SELECT/SHOW/EXPLAIN only; never import/seed/migrate.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
require('dotenv').config({ path: path.join(root, 'apps/api/.env') });
const { PrismaClient } = require('@prisma/client');
const { publicProgramWhere } = require(path.join(root, 'apps/api/dist/domain/public-program'));
const url = new URL(process.env.DATABASE_URL || 'mysql://invalid');
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['/genbi_jatim', '/genbi_jatim_initial_production'].includes(url.pathname)) {
  throw new Error('Audit refuses non-local or unexpected database. No credentials printed.');
}
const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
const queryEvents = [];
let capture = false;
prisma.$on('query', event => { if (capture) queryEvents.push(event); });
const readSQL = sql => {
  if (!/^(SELECT|SHOW|EXPLAIN)\b/i.test(sql.trim())) throw new Error('Read-only SQL required');
  return prisma.$queryRawUnsafe(sql);
};
const scalar = async sql => Number(Object.values((await readSQL(sql))[0])[0]);
const serializable = value => JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'bigint' ? Number(v) : v));
async function main() {
  const evidence = { collectedAt: new Date().toISOString(), scope: 'Local configured DB, read-only audit; not remote deployed production; aggregate data only', database: url.pathname.slice(1) };
  evidence.server = await readSQL('SELECT VERSION() AS version, @@lower_case_table_names AS lowerCaseTableNames, @@max_connections AS maxConnections');
  evidence.poolLimitConfigured = url.searchParams.get('connection_limit') || 'not explicitly set';
  evidence.variables = await readSQL("SHOW VARIABLES WHERE Variable_name IN ('innodb_buffer_pool_size','innodb_buffer_pool_instances','performance_schema','slow_query_log','long_query_time','tmp_table_size','max_heap_table_size','innodb_flush_log_at_trx_commit')");
  evidence.connectionStatusBefore = await readSQL("SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Max_used_connections','Threads_running')");
  evidence.counts = {};
  for (const [key, sql] of Object.entries({
    programs: 'SELECT COUNT(*) FROM program_kerja',
    publicPrograms: "SELECT COUNT(*) FROM program_kerja WHERE publicationStatus='PUBLISHED' AND executionStatus <> 'CANCELLED' AND status NOT LIKE '%cancel%'",
    photos: 'SELECT COUNT(*) FROM program_kerja_photo',
    memberships: 'SELECT COUNT(*) FROM Membership',
    activePublishedMemberships: "SELECT COUNT(*) FROM Membership WHERE publicationStatus='PUBLISHED' AND membershipStatus='ACTIVE'",
    news: 'SELECT COUNT(*) FROM news',
    publishedNews: "SELECT COUNT(*) FROM news WHERE publicationStatus='PUBLISHED' AND deletedAt IS NULL",
    testPrograms: "SELECT COUNT(*) FROM program_kerja WHERE namaProker LIKE '%[UJI]%'",
    testMemberships: "SELECT COUNT(*) FROM Membership WHERE name LIKE '%[UJI]%'",
    testNews: "SELECT COUNT(*) FROM news WHERE title LIKE '%[UJI]%'",
    markedPublishedNews: "SELECT COUNT(*) FROM news WHERE publicationStatus='PUBLISHED' AND deletedAt IS NULL AND (title LIKE '%[UJI]%' OR slug LIKE 'uji-%')"
  })) evidence.counts[key] = await scalar(sql);
  evidence.statusDistribution = await readSQL('SELECT status, executionStatus, publicationStatus, COUNT(*) AS total FROM program_kerja GROUP BY status, executionStatus, publicationStatus');
  evidence.membershipDistribution = await readSQL('SELECT c.slug, m.publicationStatus, m.membershipStatus, COUNT(*) AS total FROM Membership m JOIN Commissariat c ON c.id=m.commissariatId GROUP BY c.slug,m.publicationStatus,m.membershipStatus');
  evidence.invariants = {};
  for (const [key, sql] of Object.entries({
    publishedCancelled: "SELECT COUNT(*) FROM program_kerja WHERE publicationStatus='PUBLISHED' AND (executionStatus='CANCELLED' OR status LIKE '%cancel%')",
    statusDisagreement: "SELECT COUNT(*) FROM program_kerja WHERE (executionStatus='CANCELLED') <> (status LIKE '%cancel%')",
    programsMissingPeriod: 'SELECT COUNT(*) FROM program_kerja WHERE periodId IS NULL',
    programDivisionScopeMismatch: 'SELECT COUNT(*) FROM program_kerja p JOIN Division d ON d.id=p.divisionId WHERE p.commissariatId<>d.commissariatId OR (p.periodId IS NOT NULL AND p.periodId<>d.periodId)',
    membershipDivisionScopeMismatch: 'SELECT COUNT(*) FROM Membership m JOIN Division d ON d.id=m.divisionId WHERE m.commissariatId<>d.commissariatId OR m.periodId<>d.periodId',
    membershipPeriodScopeMismatch: 'SELECT COUNT(*) FROM Membership m JOIN Period p ON p.id=m.periodId WHERE m.commissariatId<>p.commissariatId'
  })) evidence.invariants[key] = await scalar(sql);
  evidence.indexes = {};
  for (const table of ['program_kerja','news','Membership','program_kerja_photo']) evidence.indexes[table] = await readSQL(`SHOW INDEX FROM \`${table}\``);
  capture = true;
  const programs = await prisma.programKerja.findMany({
    where: publicProgramWhere(),
    orderBy: [{ tanggalProker: 'desc' }, { programKe: 'asc' }],
    include: { commissariat: { select: { name: true, slug: true } }, photos: { orderBy: { createdAt: 'asc' } } }
  });
  capture = false;
  evidence.actualProgramList = { rows: programs.length, databaseQueries: queryEvents.length, queries: queryEvents.map(e => ({ sql: e.query, prismaDurationMs: e.duration })) };
  evidence.queryPlans = [];
  for (const event of queryEvents) {
    if (!/^SELECT/i.test(event.query)) continue;
    const params = JSON.parse(event.params);
    const plan = await prisma.$queryRawUnsafe(`EXPLAIN ${event.query}`, ...params);
    const entry = { sql: event.query, explain: plan };
    if (/^8\./.test(evidence.server[0].version)) {
      try { entry.analyze = await prisma.$queryRawUnsafe(`EXPLAIN ANALYZE ${event.query}`, ...params); }
      catch (error) { entry.analyzeUnavailable = error.code || error.name; }
    }
    evidence.queryPlans.push(entry);
  }
  for (const [name, sql] of Object.entries({
    publicNews: "SELECT id,title,slug,publishedAt FROM news WHERE publicationStatus='PUBLISHED' AND deletedAt IS NULL ORDER BY publishedAt DESC,id DESC LIMIT 25",
    featuredNews: "SELECT id,title,slug,featuredOrder FROM news WHERE publicationStatus='PUBLISHED' AND deletedAt IS NULL AND featuredOrder IS NOT NULL ORDER BY featuredOrder ASC,id ASC LIMIT 3",
    cmsNews: 'SELECT id,title,updatedAt FROM news WHERE deletedAt IS NULL ORDER BY updatedAt DESC,id DESC LIMIT 25'
  })) evidence.queryPlans.push({ name, sql, explain: await readSQL(`EXPLAIN ${sql}`), note: 'Representative parent SELECT, not full Prisma include workload' });
  const photos = await prisma.programKerjaPhoto.findMany({ select: { filePath: true, fileHash: true } });
  const publicRoot = path.join(root, 'apps/web/public');
  evidence.photoIntegrity = { checked: photos.length, missing: 0, hashMismatches: 0, unsafePaths: 0, hashedBasenames: 0 };
  for (const photo of photos) {
    const file = path.resolve(publicRoot, photo.filePath.replace(/^\/+/, ''));
    if (!file.startsWith(publicRoot + path.sep)) { evidence.photoIntegrity.unsafePaths++; continue; }
    if (/[a-f0-9]{32,64}/i.test(path.basename(file))) evidence.photoIntegrity.hashedBasenames++;
    if (!fs.existsSync(file)) { evidence.photoIntegrity.missing++; continue; }
    if (crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== photo.fileHash) evidence.photoIntegrity.hashMismatches++;
  }
  evidence.connectionStatusAfter = await readSQL("SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Max_used_connections','Threads_running')");
  evidence.connectionsByCommand = await readSQL('SELECT COMMAND, COUNT(*) AS total FROM information_schema.PROCESSLIST WHERE DB=DATABASE() GROUP BY COMMAND');
  evidence.duplicateMembershipGroups = await scalar('SELECT COUNT(*) FROM (SELECT commissariatId,periodId,name,position FROM Membership GROUP BY commissariatId,periodId,name,position HAVING COUNT(*)>1) AS duplicates');
  evidence.duplicateFeaturedSlots = await readSQL("SELECT featuredOrder,COUNT(*) AS total FROM news WHERE publicationStatus='PUBLISHED' AND deletedAt IS NULL AND featuredOrder IS NOT NULL GROUP BY featuredOrder HAVING COUNT(*)>1");
  const output = path.join(__dirname, 'evidence-database.json');
  fs.writeFileSync(output, JSON.stringify(serializable(evidence), null, 2) + '\n');
  console.log(JSON.stringify(serializable({ output: path.relative(root, output), server: evidence.server, counts: evidence.counts, invariants: evidence.invariants, photoIntegrity: evidence.photoIntegrity }), null, 2));
}
main().catch(error => { console.error('Audit failed:', error.code || error.name, String(error.message).split('\n').slice(-1)[0].replace(/mysql:\/\/[^\s]+/g, '<REDACTED>')); process.exitCode = 1; }).finally(() => prisma.$disconnect());
