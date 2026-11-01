import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');
import { buildAdditivePlan, buildProgramSchemaPlan, compareRestore, legacyPhotoReferences, migrationHistoryReady, migrationPlanHash, missingRequiredTables, parseDatabaseUrl, requiredLegacyTables, sanitizeBackupSql, validateLegacyRestoreDatabaseName, stagingAcceptance, stagingAcceptanceReason, structuralSchemaDiscrepancies } from './legacy-schema-preflight.mjs';
import { assertSchemaReady, normalizeMigrationSql, prismaMigrationSet, prismaMigrationSetHash, restoreEvidenceSha256, validateRestoreEvidence, validateSchemaReadiness } from './check-schema-readiness.mjs';
import { repositorySchemaDiscrepancies } from './legacy-schema-preflight.mjs';
import { parseMysqlCommandArgs } from './mysql-command.mjs';
import { EventEmitter } from 'node:events';
import { createRestoreDatabaseName, validateBackupRestoreConfig, validateRestoreDatabaseName, verifyMysqlBackupRestore } from './verify-mysql-backup-restore.mjs';

test('parses mysql connection details without exposing the password', () => {
  assert.deepEqual(parseDatabaseUrl('mysql://operator:p%40ss@localhost:3307/legacy_db'), {
    host: 'localhost', port: '3307', user: 'operator', password: 'p@ss', database: 'legacy_db',
  });
});

test('validates optional mysql command prefixes for private container use', () => {
  assert.deepEqual(parseMysqlCommandArgs(JSON.stringify(['compose', 'exec', '-T', 'db', 'mysql'])), ['compose', 'exec', '-T', 'db', 'mysql']);
  assert.deepEqual(parseMysqlCommandArgs(''), []);
  assert.throws(() => parseMysqlCommandArgs('not-json'), /JSON array of command-line strings/);
  assert.throws(() => parseMysqlCommandArgs('["compose",4]'), /JSON array of command-line strings/);
});

test('counts populated legacy photo references', () => {
  assert.equal(legacyPhotoReferences({ foto1: '/a.webp', foto2: '', foto3: null, foto4: '/b.webp' }), 2);
});

test('enforces the explicit required legacy table set', () => {
  assert.equal(requiredLegacyTables.length, 20);
  assert.deepEqual(missingRequiredTables(['program_kerja']), requiredLegacyTables.filter((table) => table !== 'program_kerja'));
  assert.deepEqual(missingRequiredTables(requiredLegacyTables), []);
});

test('prepares only additive operations and never destructive SQL', () => {
  const actions = buildAdditivePlan({ tables: ['program_kerja', 'commissariat'], columns: { program_kerja: ['id', 'foto1'] } });
  assert.equal(actions.length, 2);
  assert.ok(actions.every(({ sql }) => /^\s*(ALTER TABLE|CREATE TABLE)/i.test(sql)));
  assert.ok(actions.every(({ sql }) => !/^\s*(DROP|TRUNCATE|DELETE|RENAME|ALTER TABLE .*\b(MODIFY|DROP|RENAME)\b)/i.test(sql)));
  const compatibleColumns = {
    program_kerja: [{ name: 'id', type: 'varchar(191)', nullable: 'NO' }, { name: 'dateLabel', type: 'varchar(191)', nullable: 'YES' }],
    program_kerja_photo: [
      { name: 'id', type: 'varchar(191)', nullable: 'NO' }, { name: 'programKerjaId', type: 'varchar(191)', nullable: 'NO' },
      { name: 'filePath', type: 'varchar(191)', nullable: 'NO' }, { name: 'fileHash', type: 'varchar(64)', nullable: 'NO' }, { name: 'createdAt', type: 'datetime(3)', nullable: 'NO' },
    ],
  };
  const compatibleIndexes = [
    { tableName: 'program_kerja_photo', indexName: 'PRIMARY', nonUnique: 0, seqInIndex: 1, columnName: 'id' },
    { tableName: 'program_kerja_photo', indexName: 'program_kerja_photo_programKerjaId_fileHash_key', nonUnique: 0, seqInIndex: 1, columnName: 'programKerjaId' },
    { tableName: 'program_kerja_photo', indexName: 'program_kerja_photo_programKerjaId_fileHash_key', nonUnique: 0, seqInIndex: 2, columnName: 'fileHash' },
    { tableName: 'program_kerja_photo', indexName: 'program_kerja_photo_programKerjaId_createdAt_idx', nonUnique: 1, seqInIndex: 1, columnName: 'programKerjaId' },
    { tableName: 'program_kerja_photo', indexName: 'program_kerja_photo_programKerjaId_createdAt_idx', nonUnique: 1, seqInIndex: 2, columnName: 'createdAt' },
  ];
  const compatibleForeignKeys = [{ tableName: 'program_kerja_photo', constraintName: 'program_kerja_photo_programKerjaId_fkey', columnName: 'programKerjaId', referencedTableName: 'program_kerja', referencedColumnName: 'id', deleteRule: 'CASCADE', updateRule: 'CASCADE' }];
  assert.deepEqual(buildAdditivePlan({ tables: ['program_kerja', 'program_kerja_photo'], columns: compatibleColumns, indexes: compatibleIndexes, foreignKeys: compatibleForeignKeys }), []);
  assert.throws(() => buildAdditivePlan({ tables: ['program_kerja', 'program_kerja_photo'], columns: {
    program_kerja: ['id'], program_kerja_photo: ['id'],
  } }), /incompatible/);
  assert.throws(() => buildAdditivePlan({ tables: ['commissariat'], columns: {} }), /program_kerja is missing/);
});

test('compares restored counts and required table inventory', () => {
  const source = { tables: ['commissariat', 'program_kerja'], programCount: 148, programsWithLegacyPhotos: 50, legacyPhotoReferenceCount: 224 };
  assert.deepEqual(compareRestore(source, { ...source }), []);
  assert.match(compareRestore(source, { ...source, programCount: 147 })[0], /count differs/);
});

test('analyzes executable comments and strips only expected source database directives', () => {
  const dump = 'CREATE DATABASE /*!32312 IF NOT EXISTS*/ `genbi_jatim` /*!40100 DEFAULT CHARACTER SET utf8mb4 */;\nUSE `GENBI_JATIM`;\nINSERT INTO program_kerja VALUES (1);';
  assert.equal(sanitizeBackupSql(dump, 'genbi_jatim'), '\n\nINSERT INTO program_kerja VALUES (1);');
  assert.equal(sanitizeBackupSql('/*!40101 SET @OLD_SQL_MODE=@@SESSION.SQL_MODE */;\n/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;', 'genbi_jatim'), '/*!40101 SET @OLD_SQL_MODE=@@SESSION.SQL_MODE */;\n/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;');
  const escapedValues = "/*!40101 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;\nINSERT INTO program_kerja VALUES ('O\\'Brien');";
  assert.equal(sanitizeBackupSql(escapedValues, 'genbi_jatim'), escapedValues);
  assert.throws(() => sanitizeBackupSql("/*!99999 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;\nINSERT INTO program_kerja VALUES ('O\\'Brien');", 'genbi_jatim'), /before a safe SQL_MODE/);
  assert.equal(sanitizeBackupSql('CREATE SCHEMA IF NOT EXISTS `GENBI_JATIM`; USE genbi_jatim; INSERT INTO program_kerja VALUES (1);', 'genbi_jatim'), '  INSERT INTO program_kerja VALUES (1);');
  const commentedDump = '-- preserve header\nCREATE DATABASE genbi_jatim;\n-- preserve adjacent note\nUSE genbi_jatim;\nINSERT INTO program_kerja VALUES (1);';
  const sanitizedCommentedDump = sanitizeBackupSql(commentedDump, 'genbi_jatim');
  assert.match(sanitizedCommentedDump, /-- preserve header/);
  assert.match(sanitizedCommentedDump, /-- preserve adjacent note/);
  assert.doesNotMatch(sanitizedCommentedDump, /CREATE DATABASE|USE genbi_jatim/i);
  assert.equal(sanitizeBackupSql('CREATE TRIGGER `t` BEFORE UPDATE ON `program_kerja` FOR EACH ROW SET NEW.x=OLD.x, @v=@@SESSION.sql_mode; INSERT INTO program_kerja VALUES (1);', 'genbi_jatim'), 'CREATE TRIGGER `t` BEFORE UPDATE ON `program_kerja` FOR EACH ROW SET NEW.x=OLD.x, @v=@@SESSION.sql_mode; INSERT INTO program_kerja VALUES (1);');
  assert.equal(sanitizeBackupSql('INSERT INTO program_kerja VALUES ("genbi_jatim.other_table"); -- not executable: DROP DATABASE prod_db\n', 'genbi_jatim'), 'INSERT INTO program_kerja VALUES ("genbi_jatim.other_table"); -- not executable: DROP DATABASE prod_db\n');
});

test('accepts the mysqldump trigger block that captures and restores its own session sql_mode', () => {
  // Bentuk asli dari mysqldump 8.4 dengan --triggers/--routines/--events.
  const triggerBlock = [
    '/*!50003 SET @saved_cs_client      = @@character_set_client */ ;',
    "/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;",
    "/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES' */ ;",
    'DELIMITER ;;',
    '/*!50003 CREATE*/ /*!50017 DEFINER=`root`@`localhost`*/ /*!50003 TRIGGER `t_ai` BEFORE INSERT ON `cmsassignment` FOR EACH ROW SET NEW.`k` = 1; */;;',
    'DELIMITER ;',
    '/*!50003 SET sql_mode              = @saved_sql_mode */ ;',
  ].join('\n');
  const sanitized = sanitizeBackupSql(triggerBlock, 'genbi_jatim');
  assert.match(sanitized, /CREATE\*\/ \/\*!50017 DEFINER=`root`@`localhost`\*\/ \/\*!50003 TRIGGER `t_ai`/);
  assert.match(sanitized, /SET sql_mode\s+= @saved_sql_mode/);
  // Tetap membuang arahan database sumber, dan tetap menerima header @OLD_SQL_MODE.
  assert.doesNotMatch(sanitizeBackupSql(`CREATE DATABASE genbi_jatim;\nUSE genbi_jatim;\n${triggerBlock}`, 'genbi_jatim'), /CREATE DATABASE|^USE /m);
});

test('restores escape rules across a trigger block only as far as the dump itself proved them', () => {
  // Bentuk nyata dump 8.4: header menetapkan mode, blok trigger menyimpan dan
  // memulihkannya, lalu INSERT memakai escape backslash.
  const dump = [
    "/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;",
    '/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;',
    "/*!50003 SET sql_mode              = 'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES' */ ;",
    '/*!50003 SET sql_mode              = @saved_sql_mode */ ;',
    "INSERT INTO `membership` VALUES ('O\\'Brien');",
  ].join('\n');
  assert.equal(sanitizeBackupSql(dump, 'genbi_jatim'), dump);

  // Tanpa literal mode apa pun sebelumnya, statusnya tetap tidak diketahui,
  // sehingga escape backslash sesudahnya tetap ditolak.
  const unproven = [
    '/*!50003 SET @saved_sql_mode       = @@sql_mode */ ;',
    '/*!50003 SET sql_mode              = @saved_sql_mode */ ;',
    "INSERT INTO `membership` VALUES ('O\\'Brien');",
  ].join('\n');
  assert.throws(() => sanitizeBackupSql(unproven, 'genbi_jatim'), /before a safe SQL_MODE/);
});

test('still refuses a session sql_mode restored from a variable this dump never captured', () => {
  assert.throws(
    () => sanitizeBackupSql('/*!50003 SET sql_mode = @saved_sql_mode */ ;', 'genbi_jatim'),
    /unsupported dynamic SQL_MODE assignment/,
  );
  assert.throws(
    () => sanitizeBackupSql('INSERT INTO t VALUES (1);\n/*!50003 SET sql_mode = @attacker_mode */ ;', 'genbi_jatim'),
    /unsupported dynamic SQL_MODE assignment/,
  );
  assert.throws(
    () => sanitizeBackupSql('/*!50003 SET @saved_sql_mode = @@global.sql_mode */ ;', 'genbi_jatim'),
    /@saved_sql_mode from an unverified value/,
  );
});

test('rejects database-control DDL hidden in executable MySQL comments', () => {
  for (const sql of [
    '/*!50000 DROP DATABASE prod_db */;',
    '/*!50000 DROP SCHEMA `prod_db` */;',
    '/*!50000 ALTER DATABASE prod_db READ ONLY = 1 */;',
    '/*!50000 RENAME DATABASE prod_db TO staging_db */;',
    'CREATE DATABASE /*!32312 IF NOT EXISTS*/ other_db;',
    'CREATE DATABASE /* ordinary */ genbi_jatim; USE other_db;',
    'USE /* ordinary */ other_db;',
  ]) assert.throws(() => sanitizeBackupSql(sql, 'genbi_jatim'), /database|schema|selection/i, sql);
});

test('rejects schema-qualified cross-database object references despite quoting, whitespace, and comments', () => {
  for (const sql of [
    'DROP TABLE other_prod.cmsaccount;',
    'DROP TABLE `other_prod` . `cmsaccount`;',
    'DROP/* comment */TABLE /* comment */ other_prod /* comment */ . /* comment */ cmsaccount;',
    'INSERT INTO other_prod.program_kerja VALUES (1);',
    'INSERT INTO `other_prod` . `program_kerja` VALUES (1);',
    'INSERT INTO `genbi_jatim`.`program_kerja` VALUES (1);',
    'INSERT INTO genbi_jatim . program_kerja VALUES (1);',
    'INSERT/*x*/INTO/*x*/other_prod/*x*/./*x*/program_kerja VALUES (1);',
    '/*!50000 INSERT INTO `other_prod`.`program_kerja` VALUES (1) */;',
    'CREATE VIEW local_view AS SELECT * FROM other_prod.program_kerja;',
    'DROP TABLE local_table, other_prod.cmsaccount;',
    'LOCK TABLES local_table WRITE, other_prod.cmsaccount READ;',
    'UPDATE local_table, other_prod.membership SET id=1;',
    'DELETE local_table FROM other_prod.program_kerja AS local_table;',
    'ALTER TABLE local_table RENAME TO other_prod.table2;',
    'CREATE TABLE local_copy LIKE other_prod.program_kerja;',
    'TRUNCATE other_prod.cmsaccount;',
    'TRUNCATE TABLE `other_prod`.`cmsaccount`;',
    'SELECT other_prod.membership.name FROM local_table;',
    'CREATE VIEW local_view AS SELECT other_prod.membership.name FROM local_table;',
    'CREATE VIEW local_view AS SELECT other_prod.get_secret();',
    'INSERT INTO local_table VALUES (other_prod.t.col);',
    'UPDATE local_table SET c=other_prod.t.col;',
  ]) assert.throws(() => sanitizeBackupSql(sql, 'genbi_jatim'), /schema-qualified object reference/i, sql);
  assert.equal(sanitizeBackupSql('UPDATE local_table SET c=local_alias.col;', 'genbi_jatim'), 'UPDATE local_table SET c=local_alias.col;');
});

test('fails closed on malformed comments and server-wide SET controls', () => {
  assert.throws(() => sanitizeBackupSql('INSERT INTO t VALUES (1); /* unterminated', 'genbi_jatim'), /unterminated block comment/);
  assert.throws(() => sanitizeBackupSql("/*!40101 SET @@GLOBAL.SQL_MODE='x' */;", 'genbi_jatim'), /server-wide SET/);
  assert.throws(() => sanitizeBackupSql("INSERT INTO t VALUES ('O\\'Brien');", 'genbi_jatim'), /before a safe SQL_MODE/);
  assert.throws(() => sanitizeBackupSql("/*!40101 SET SQL_MODE='NO_BACKSLASH_ESCAPES' */;", 'genbi_jatim'), /NO_BACKSLASH_ESCAPES/);
  assert.throws(() => sanitizeBackupSql('\\! rm -rf /tmp/backup;', 'genbi_jatim'), /mysql-client commands/);
  assert.throws(() => sanitizeBackupSql('\\. /tmp/other.sql;', 'genbi_jatim'), /mysql-client commands/);
  assert.throws(() => sanitizeBackupSql('source /tmp/other.sql;', 'genbi_jatim'), /mysql-client commands/);
  assert.throws(() => sanitizeBackupSql('quit;', 'genbi_jatim'), /mysql-client commands/);
});

test('requires a run-unique case-insensitive isolated restore database name', () => {
  const name = 'genbi_restore_11111111111141118111111111111111';
  assert.equal(validateLegacyRestoreDatabaseName(name, 'genbi_jatim'), name);
  assert.equal(validateLegacyRestoreDatabaseName(name.toUpperCase(), 'genbi_jatim'), name);
  assert.throws(() => validateLegacyRestoreDatabaseName('genbi_restore_issue18', 'genbi_jatim'), /run-unique/);
  assert.throws(() => validateLegacyRestoreDatabaseName(name, name.toUpperCase()), /alias.*case-insensitive/);
});

test('validates backup verifier targets and restricts database hosts to loopback', () => {
  assert.deepEqual(validateBackupRestoreConfig({ DATABASE_URL: 'mysql://operator:p%40ss@127.0.0.1:3307/genbi_jatim_test' }), {
    databaseUrl: new URL('mysql://operator:p%40ss@127.0.0.1:3307/genbi_jatim_test'),
    sourceDatabase: 'genbi_jatim_test', host: '127.0.0.1', port: '3307', user: 'operator', password: 'p@ss',
  });
  assert.equal(validateBackupRestoreConfig({ DATABASE_URL: 'mysql://root@localhost/genbi_jatim_test' }).host, 'localhost');
  const ipv6Config = validateBackupRestoreConfig({ DATABASE_URL: 'mysql://root@[::1]/GENBI_JATIM_TEST' });
  assert.equal(ipv6Config.sourceDatabase, 'GENBI_JATIM_TEST');
  assert.equal(ipv6Config.host, '::1');
  assert.throws(() => validateBackupRestoreConfig({ DATABASE_URL: 'mysql://root@mysql/genbi_jatim_test' }), /non-loopback/);
  assert.throws(() => validateBackupRestoreConfig({ DATABASE_URL: 'mysql://root@127.0.0.1/genbi_jatim' }), /only runs against genbi_jatim_test/);

  const name = createRestoreDatabaseName('11111111-1111-4111-8111-111111111111');
  assert.equal(name, 'genbi_restore_11111111111141118111111111111111');
  assert.equal(validateRestoreDatabaseName(name.toUpperCase(), 'genbi_jatim_test'), name);
  assert.throws(() => validateRestoreDatabaseName('genbi_jatim', 'genbi_jatim_test'), /run-unique/);
  assert.throws(() => validateRestoreDatabaseName(name, name.toUpperCase()), /case-insensitive/);
  assert.throws(() => createRestoreDatabaseName('not-a-uuid'), /canonical random UUID/);
});

test('restore runner checks absence, creates plainly, and only cleans up its own created target', async () => {
  const name = 'genbi_restore_11111111111141118111111111111111';
  const fileData = new Map();
  const calls = [];
  const fileOps = {
    mkdtemp: async () => '/virtual/genbi-db-backup-test',
    writeFile: async (file, contents) => fileData.set(file, Buffer.from(contents)),
    readFile: async (file) => fileData.get(file),
    rm: async (directory) => calls.push({ op: 'rm', directory }),
    appendFile: async () => {},
  };
  const run = async (command, args) => {
    const sql = args[args.indexOf('-e') + 1] ?? '';
    calls.push({ op: 'run', command, args, sql });
    if (command === 'mysqldump') return Buffer.from('test SQL dump');
    if (sql.startsWith('SELECT SCHEMA_NAME')) return Buffer.alloc(0);
    if (sql.startsWith('SELECT table_name')) return Buffer.from('cmsaccount\nprogram_kerja');
    if (sql.startsWith('SELECT COUNT(*)')) return Buffer.from('2');
    return Buffer.alloc(0);
  };
  let restoredInput;
  const spawnProcess = (command, args) => {
    calls.push({ op: 'restore', command, args });
    const child = new EventEmitter();
    child.stdin = { end: (value) => { restoredInput = Buffer.from(value); queueMicrotask(() => child.emit('close', 0)); } };
    return child;
  };
  const evidence = await verifyMysqlBackupRestore({
    env: { DATABASE_URL: 'mysql://root@127.0.0.1/genbi_jatim_test', RESTORE_DATABASE: 'production_schema' },
    uuid: () => '11111111-1111-4111-8111-111111111111',
    run, spawnProcess, fileOps, log: () => {}, warn: () => {},
  });
  const sqlCalls = calls.filter((call) => call.op === 'run').map((call) => call.sql);
  const existence = sqlCalls.findIndex((sql) => sql.startsWith('SELECT SCHEMA_NAME'));
  const create = sqlCalls.findIndex((sql) => sql.startsWith('CREATE DATABASE'));
  const drop = sqlCalls.findIndex((sql) => sql.startsWith('DROP DATABASE'));
  assert.ok(existence >= 0 && create > existence && drop > create);
  assert.equal(sqlCalls[create], 'CREATE DATABASE `' + name + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;');
  assert.equal(sqlCalls[drop], 'DROP DATABASE `' + name + '`;');
  assert.doesNotMatch(sqlCalls[create], /IF NOT EXISTS/i);
  assert.equal(evidence.restoreId, `restore:${name}`);
  assert.equal(restoredInput.toString(), 'test SQL dump');
  assert.equal(calls.some((call) => call.command === 'mysqldump' && call.args.at(-1) === 'genbi_jatim_test'), true);
  assert.equal(calls.some((call) => call.op === 'rm'), true);
});

test('existing restore target is refused without CREATE, DROP, or mysqldump', async () => {
  const calls = [];
  const run = async (command, args) => {
    const sql = args[args.indexOf('-e') + 1] ?? '';
    calls.push({ command, sql });
    return sql.startsWith('SELECT SCHEMA_NAME') ? Buffer.from('GENBI_RESTORE_11111111111141118111111111111111') : Buffer.alloc(0);
  };
  await assert.rejects(() => verifyMysqlBackupRestore({
    env: { DATABASE_URL: 'mysql://root@localhost/genbi_jatim_test' },
    uuid: () => '11111111-1111-4111-8111-111111111111',
    run,
    fileOps: { mkdtemp: async () => '/virtual/backup-test', rm: async () => {}, readFile: async () => Buffer.alloc(0), writeFile: async () => {} },
    spawnProcess: () => assert.fail('restore must not start when target already exists'),
    log: () => {}, warn: () => {},
  }), /already exists; refusing to overwrite/);
  assert.equal(calls.some(({ command, sql }) => command === 'mysqldump' || sql.startsWith('CREATE DATABASE') || sql.startsWith('DROP DATABASE')), false);
});

test('failed CREATE never authorizes cleanup of a pre-existing target', async () => {
  const calls = [];
  const run = async (command, args) => {
    const sql = args[args.indexOf('-e') + 1] ?? '';
    calls.push({ command, sql });
    if (sql.startsWith('CREATE DATABASE')) throw new Error('CREATE denied');
    return Buffer.alloc(0);
  };
  await assert.rejects(() => verifyMysqlBackupRestore({
    env: { DATABASE_URL: 'mysql://root@127.0.0.1/genbi_jatim_test' },
    uuid: () => '11111111-1111-4111-8111-111111111111',
    run,
    fileOps: { mkdtemp: async () => '/virtual/backup-test', rm: async () => {}, readFile: async () => Buffer.from('dump'), writeFile: async () => {} },
    spawnProcess: () => assert.fail('restore must not start after CREATE failure'),
    log: () => {}, warn: () => {},
  }), /CREATE denied/);
  assert.equal(calls.some(({ sql }) => sql.startsWith('DROP DATABASE')), false);
});

test('hashes the exact sorted SQL files in the Prisma migration inventory', async () => {
  const migrations = await prismaMigrationSet(fileURLToPath(new URL('../apps/api/prisma/migrations', import.meta.url)));
  const repositoryMigrations = (await readdir(fileURLToPath(new URL('../apps/api/prisma/migrations', import.meta.url)), { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  assert.equal(migrations.length, repositoryMigrations.length);
  assert.deepEqual(migrations.map(({ name }) => name), [...migrations.map(({ name }) => name)].sort());
  assert.ok(migrations.every(({ sha256 }) => /^[a-f0-9]{64}$/.test(sha256)));
  assert.match(prismaMigrationSetHash(migrations), /^[a-f0-9]{64}$/);
});

// Regression: evidence produced on a Windows checkout (CRLF) must match the digest computed
// inside a Linux release image (LF) built from the same commit. Before this normalisation the
// release image rejected its own evidence, so a fresh VPS could never pass `preflight`.
test('migration inventory digest is independent of line endings', () => {
  const sql = '-- migration\r\nCREATE TABLE a (id INT);\r\n';
  assert.equal(normalizeMigrationSql(sql), '-- migration\nCREATE TABLE a (id INT);\n');
  assert.equal(normalizeMigrationSql(sql.replace(/\r\n/g, '\n')), normalizeMigrationSql(sql));

  const crlfSet = [{ name: '20260101000000_example', sha256: sha256Hex(normalizeMigrationSql(sql)) }];
  const lfSet = [{ name: '20260101000000_example', sha256: sha256Hex(normalizeMigrationSql(sql.replace(/\r\n/g, '\n'))) }];
  assert.equal(prismaMigrationSetHash(crlfSet), prismaMigrationSetHash(lfSet));
});

test('schema plan hash binds exact Prisma migration set digest', () => {
  const base = { database: 'db', actions: [], schemaFingerprint: 'schema', migrationDiscrepancies: {}, migrationSetHash: 'a'.repeat(64) };
  assert.notEqual(migrationPlanHash(base), migrationPlanHash({ ...base, migrationSetHash: 'b'.repeat(64) }));
});

test('fails closed when schema readiness evidence is absent', async () => {
  await assert.rejects(() => assertSchemaReady(), /Schema readiness evidence is missing|Schema readiness is/);
});

test('rejects expired or mismatched readiness and restore evidence', () => {
  const now = Date.parse('2026-09-23T00:00:00.000Z');
  const legacyTables = ['auditevent', 'cmsaccount', 'cmsassignment', 'cmssession', 'commissariat', 'contact_messages', 'division', 'faq', 'membership', 'membershipimportalias', 'membershipimportpreview', 'membershipimportrow', 'news', 'newscoverasset', 'newsrevision', 'newsslugalias', 'period', 'program_kerja', 'testimonial', 'user'];
  const validRestoreUnsigned = { status: 'verified', sourceDatabase: 'db', restoreDatabase: 'genbi_restore_11111111111141118111111111111111', backupSha256: 'a'.repeat(64), verifiedAt: '2026-09-22T00:00:00.000Z', expiresAt: '2026-09-24T00:00:00.000Z', source: { database: 'db', requiredLegacyTables: legacyTables, missingRequiredTables: [], tables: legacyTables.map((table) => table.toUpperCase()), programCount: 1, programsWithLegacyPhotos: 1, legacyPhotoReferenceCount: 1 }, restoredDatabase: { database: 'genbi_restore_11111111111141118111111111111111', requiredLegacyTables: legacyTables, missingRequiredTables: [], tables: legacyTables, programCount: 1, programsWithLegacyPhotos: 1, legacyPhotoReferenceCount: 1 }, sourceAfter: { database: 'db', requiredLegacyTables: legacyTables, missingRequiredTables: [], tables: legacyTables, programCount: 1, programsWithLegacyPhotos: 1, legacyPhotoReferenceCount: 1 } };
  const validRestore = { ...validRestoreUnsigned, evidenceSha256: restoreEvidenceSha256(validRestoreUnsigned) };
  const validReadiness = { status: 'ready', planHash: 'abc', migrationApplied: true, dataMigrationReady: true, schemaApproval: 'SETUJUI SCHEMA MIGRASI', restoreEvidence: { status: validRestore.status, sourceDatabase: validRestore.sourceDatabase, restoreDatabase: validRestore.restoreDatabase, backupSha256: validRestore.backupSha256, verifiedAt: validRestore.verifiedAt, expiresAt: validRestore.expiresAt, evidenceSha256: validRestore.evidenceSha256 } };
  const migrationSet = [{ name: '20260222133426_init_genbi_schema', sha256: 'c'.repeat(64) }];
  const migrationReadiness = { migrationSet, migrationSetHash: prismaMigrationSetHash(migrationSet) };
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, database: 'db', expiresAt: '2026-09-22T23:59:00.000Z' }, { database: 'db', now }), /expired/);
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, database: 'db', expiresAt: 'not-a-date' }, { database: 'db', now }), /expired|invalid/);
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, database: 'other', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', now }), /targets/);
  const expiredRestore = { ...validRestoreUnsigned, expiresAt: '2026-09-22T23:59:00.000Z' };
  assert.throws(() => validateRestoreEvidence({ ...expiredRestore, evidenceSha256: restoreEvidenceSha256(expiredRestore) }, { database: 'db', now }), /expired/);
  const invalidTimestampRestore = { ...validRestoreUnsigned, verifiedAt: 'not-a-date' };
  assert.throws(() => validateRestoreEvidence({ ...invalidTimestampRestore, evidenceSha256: restoreEvidenceSha256(invalidTimestampRestore) }, { database: 'db', now }), /timestamp/);
  assert.doesNotThrow(() => validateRestoreEvidence(validRestore, { database: 'db', now }));
  const reusableRestore = { ...validRestoreUnsigned, restoreDatabase: 'genbi_restore_test' };
  assert.throws(() => validateRestoreEvidence({ ...reusableRestore, evidenceSha256: restoreEvidenceSha256(reusableRestore) }, { database: 'db', now }), /run-unique isolated restore database/);
  const partialRestore = { ...validRestoreUnsigned, source: { ...validRestoreUnsigned.source, tables: undefined } };
  assert.throws(() => validateRestoreEvidence({ ...partialRestore, evidenceSha256: restoreEvidenceSha256(partialRestore) }, { database: 'db', now }), /partial/);
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, ...migrationReadiness, database: 'db', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', restoreEvidence: { ...validRestore, backupSha256: 'b'.repeat(64) }, now }), /does not match/);
  assert.throws(() => validateSchemaReadiness({ status: 'ready', database: 'db', planHash: 'abc', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', now }), /does not confirm deployed migration history/);
  assert.throws(() => validateSchemaReadiness({ status: 'ready', ...migrationReadiness, database: 'db', planHash: 'abc', expiresAt: '2026-09-24T00:00:00.000Z', migrationApplied: true, dataMigrationReady: true }, { database: 'db', now }), /missing exact schema approval/);
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, database: 'db', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', restoreEvidence: validRestore, now }), /migration inventory/);
  assert.doesNotThrow(() => validateSchemaReadiness({ ...validReadiness, ...migrationReadiness, database: 'db', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', restoreEvidence: validRestore, now }));
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, ...migrationReadiness, database: 'db', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', planHash: 'different-reviewed-plan', restoreEvidence: validRestore, now }), /planHash/);
  assert.throws(() => validateSchemaReadiness({ ...validReadiness, ...migrationReadiness, migrationSet: [{ ...migrationSet[0], sha256: 'd'.repeat(64) }], database: 'db', expiresAt: '2026-09-24T00:00:00.000Z' }, { database: 'db', restoreEvidence: validRestore, now }), /inventory digest/);
});

test('reports nullable-date migration discrepancies without auto-modifying legacy columns', () => {
  const discrepancies = repositorySchemaDiscrepancies({
    tables: ['program_kerja', 'commissariat'],
    columns: { program_kerja: [{ name: 'tanggalProker', type: 'datetime(3)', nullable: 'NO' }] },
    repositoryMigrations: ['20260923120000_program_kerja_photos'],
  });
  assert.ok(discrepancies.some((item) => item.includes('tanggalProker is NOT NULL')));
});

test('keeps Program Kerja preflight scoped to legacy-compatible additive changes', () => {
  const actions = buildProgramSchemaPlan({
    tables: requiredLegacyTables,
    columns: {
      program_kerja: [
        { name: 'id', type: 'varchar(191)', nullable: 'NO' },
        { name: 'tanggalProker', type: 'datetime(3)', nullable: 'NO' },
      ],
      cmsassignment: [{ name: 'active', type: 'tinyint(1)', nullable: 'NO' }],
    },
    indexes: [],
    foreignKeys: [],
    triggers: [],
  });
  assert.ok(!actions.some(({ sql }) => sql.includes('MODIFY `tanggalProker` DATETIME(3) NULL')));
  assert.ok(actions.some(({ sql }) => sql.includes('CREATE TABLE `program_kerja_photo`')));
  assert.ok(!actions.some(({ sql }) => sql.includes('ProgramKerjaRevision')));
  assert.ok(!actions.some(({ sql }) => sql.includes('CmsAssignment')));
  assert.ok(actions.every(({ sql }) => !/^\s*(DROP|TRUNCATE|DELETE|RENAME)\b/i.test(sql)));
});

test('blocks schema verification when Prisma migration history is absent or incomplete', () => {
  assert.equal(migrationHistoryReady({ migrationTablePresent: false, migrationDiscrepancies: {} }), false);
  assert.equal(migrationHistoryReady({ migrationTablePresent: true, migrationDiscrepancies: { missingFromDatabase: ['pending'], appliedButNotInRepository: [], failedOrRolledBack: [] } }), false);
  assert.equal(migrationHistoryReady({ migrationTablePresent: true, migrationDiscrepancies: { missingFromDatabase: [], appliedButNotInRepository: [], failedOrRolledBack: [] } }), true);
  assert.deepEqual(structuralSchemaDiscrepancies(['Active schema conflicts: incompatible date', 'Repository migration expects a nullable field']), ['Active schema conflicts: incompatible date']);
});

test('keeps staging deferred without treating it as a failed local schema gate', () => {
  assert.equal(stagingAcceptance, 'deferred');
  assert.match(stagingAcceptanceReason, /retained staging tooling/);
});
