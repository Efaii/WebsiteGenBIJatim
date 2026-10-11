import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const restoreDatabasePattern = /^genbi_restore_[0-9a-f]{32}$/i;
const loopbackHost = (host) => {
  const normalized = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (normalized === 'localhost' || normalized === '::1') return true;
  return isIP(normalized) === 4 && Number(normalized.split('.')[0]) === 127;
};

export function validateBackupRestoreConfig(env = process.env) {
  let databaseUrl;
  try { databaseUrl = new URL(env.DATABASE_URL ?? ''); }
  catch { throw new Error('DATABASE_URL must be a valid local MySQL test database URL.'); }
  if (databaseUrl.protocol !== 'mysql:' && databaseUrl.protocol !== 'mariadb:') {
    throw new Error('DATABASE_URL must use mysql:// or mariadb://.');
  }
  const sourceDatabase = decodeURIComponent(databaseUrl.pathname.replace(/^\//, ''));
  if (sourceDatabase.toLowerCase() !== 'genbi_jatim_test') {
    throw new Error('Backup/restore verification only runs against genbi_jatim_test.');
  }
  if (!loopbackHost(databaseUrl.hostname)) {
    throw new Error('Backup/restore verification refuses non-loopback DATABASE_URL hosts; use a local test MySQL host.');
  }
  if (!/^[a-zA-Z0-9_]+$/.test(sourceDatabase)) throw new Error('DATABASE_URL test database name is invalid.');
  let user;
  let password;
  try {
    user = decodeURIComponent(databaseUrl.username);
    password = decodeURIComponent(databaseUrl.password);
  } catch {
    throw new Error('DATABASE_URL credentials contain invalid percent encoding.');
  }
  return {
    databaseUrl,
    sourceDatabase,
    host: databaseUrl.hostname.replace(/^\[|\]$/g, ''),
    port: databaseUrl.port || '3306',
    user,
    password,
  };
}

export function validateRestoreDatabaseName(name, sourceDatabase) {
  if (typeof name !== 'string' || !restoreDatabasePattern.test(name)) {
    throw new Error('Restore database name must use the run-unique genbi_restore_<uuidhex> format.');
  }
  const canonical = name.toLowerCase();
  if (canonical === String(sourceDatabase ?? '').toLowerCase()) {
    throw new Error('Restore database name must not alias the source database (case-insensitive).');
  }
  return canonical;
}

export function createRestoreDatabaseName(uuid = randomUUID(), sourceDatabase = 'genbi_jatim_test') {
  if (typeof uuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) {
    throw new Error('Restore database UUID must be a canonical random UUID.');
  }
  return validateRestoreDatabaseName(`genbi_restore_${uuid.replaceAll('-', '')}`, sourceDatabase);
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'], ...options });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => code === 0
      ? resolve(Buffer.concat(chunks))
      : reject(new Error(`${command} failed with exit code ${code}`)));
  });
}

const asBuffer = (value) => Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''), 'utf8');
const quoteIdentifier = (value) => `\`${value.replaceAll('`', '``')}\``;

export async function verifyMysqlBackupRestore({
  env = process.env,
  run = runCommand,
  spawnProcess = spawn,
  fileOps = { appendFile, mkdtemp, readFile, rm, writeFile },
  uuid = randomUUID,
  log = (value) => console.log(value),
  warn = (...values) => console.error(...values),
} = {}) {
  const config = validateBackupRestoreConfig(env);
  // Ignore legacy RESTORE_DATABASE overrides: every invocation gets a fresh unguessable target.
  const restoreDatabase = createRestoreDatabaseName(uuid(), config.sourceDatabase);
  const mysqlArgs = ['--host', config.host, '--port', config.port, '--user', config.user];
  if (config.password) mysqlArgs.push(`--password=${config.password}`);
  const mysqlBin = env.MYSQL_BIN ?? 'mysql';
  const mysqlDumpBin = env.MYSQLDUMP_BIN ?? 'mysqldump';
  const dir = await fileOps.mkdtemp(path.join(os.tmpdir(), 'genbi-db-backup-'));
  const dumpPath = path.join(dir, 'database.sql');
  let restoreDatabaseCreated = false;

  try {
    const existsSql = `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE LOWER(SCHEMA_NAME)=LOWER('${restoreDatabase}');`;
    const existing = (await run(mysqlBin, [...mysqlArgs, '-N', '-e', existsSql])).toString().trim();
    if (existing) throw new Error(`Run-unique restore database ${restoreDatabase} already exists; refusing to overwrite it.`);

    const dump = asBuffer(await run(mysqlDumpBin, [...mysqlArgs, '--single-transaction', '--routines', '--triggers', '--no-tablespaces', config.sourceDatabase]));
    await fileOps.writeFile(dumpPath, dump);
    const checksum = createHash('sha256').update(await fileOps.readFile(dumpPath)).digest('hex');

    const createSql = `CREATE DATABASE ${quoteIdentifier(restoreDatabase)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`;
    await run(mysqlBin, [...mysqlArgs, '-e', createSql]);
    restoreDatabaseCreated = true;

    const restore = spawnProcess(mysqlBin, [...mysqlArgs, restoreDatabase], { stdio: ['pipe', 'ignore', 'inherit'] });
    const restoreClosed = once(restore, 'close');
    restore.stdin.end(await fileOps.readFile(dumpPath));
    const [code] = await restoreClosed;
    if (code !== 0) throw new Error(`MySQL restore failed with exit code ${code}`);

    const tableNamesSql = (database) => `SELECT table_name FROM information_schema.tables WHERE table_schema='${database}' AND table_type='BASE TABLE' ORDER BY table_name;`;
    const sourceTableNames = (await run(mysqlBin, [...mysqlArgs, '-N', '-e', tableNamesSql(config.sourceDatabase)])).toString().trim().split(/\r?\n/).filter(Boolean);
    const restoredTableNames = (await run(mysqlBin, [...mysqlArgs, '-N', '-e', tableNamesSql(restoreDatabase)])).toString().trim().split(/\r?\n/).filter(Boolean);
    if (!sourceTableNames.length || JSON.stringify(sourceTableNames) !== JSON.stringify(restoredTableNames)) {
      throw new Error('Restore table list does not match the source database.');
    }
    const countRows = async (database, table) => (await run(mysqlBin, [...mysqlArgs, '-N', '-e', `SELECT COUNT(*) FROM ${quoteIdentifier(database)}.${quoteIdentifier(table)};`])).toString().trim();
    const rowCounts = {};
    for (const table of sourceTableNames) {
      const sourceCount = await countRows(config.sourceDatabase, table);
      const restoredCount = await countRows(restoreDatabase, table);
      if (sourceCount !== restoredCount) throw new Error(`Restore row-count mismatch in ${table}: source=${sourceCount}, restored=${restoredCount}`);
      rowCounts[table] = Number(sourceCount);
    }
    const backupId = env.BACKUP_EVIDENCE_ID ?? `sha256:${checksum.slice(0, 16)}`;
    const evidence = { backupId, restoreId: `restore:${restoreDatabase}`, sha256: checksum, rowCounts };
    if (env.GITHUB_OUTPUT) await fileOps.appendFile(env.GITHUB_OUTPUT, `backup-id=${backupId}\nrestore-id=${evidence.restoreId}\n`, 'utf8');
    log(JSON.stringify(evidence));
    return evidence;
  } finally {
    try {
      if (restoreDatabaseCreated) {
        await run(mysqlBin, [...mysqlArgs, '-e', `DROP DATABASE ${quoteIdentifier(restoreDatabase)};`]);
      }
    } catch (error) {
      warn(`Warning: failed to clean up restore database ${restoreDatabase}.`, error);
      throw error;
    } finally {
      await fileOps.rm(dir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyMysqlBackupRestore().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
