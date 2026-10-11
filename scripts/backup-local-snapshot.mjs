import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { closeSync, openSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDatabaseUrl } from './legacy-schema-preflight.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowedDatabases = new Set(['genbi_jatim', 'genbi_jatim_initial_production']);
const defaultDumpBin = 'C:\\laragon\\bin\\mysql\\mysql-8.4.3-winx64\\bin\\mysqldump.exe';

const fail = (message) => { throw new Error(message); };

async function loadDatabaseUrl(env = process.env) {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const envFile = path.join(root, 'apps/api/.env');
  let raw;
  try { raw = await readFile(envFile, 'utf8'); }
  catch { fail('DATABASE_URL is not set and apps/api/.env could not be read.'); }
  const line = raw.split(/\r?\n/).find((entry) => /^\s*DATABASE_URL\s*=/.test(entry));
  if (!line) fail('apps/api/.env has no DATABASE_URL entry.');
  return line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
}

export function validateLocalBackupTarget(databaseUrl) {
  const connection = parseDatabaseUrl(databaseUrl);
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(connection.host);
  if (!loopback) fail('Local snapshot backup refuses a non-loopback database host.');
  if (!allowedDatabases.has(connection.database)) {
    fail(`Local snapshot backup refuses database "${connection.database}"; expected one of: ${[...allowedDatabases].join(', ')}.`);
  }
  return connection;
}

export const timestampTag = (date = new Date()) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

async function sha256File(file) {
  const hash = createHash('sha256');
  const handle = await import('node:fs').then(({ createReadStream }) => createReadStream(file));
  handle.on('data', (chunk) => hash.update(chunk));
  await once(handle, 'end');
  return hash.digest('hex');
}

function run(command, args, { stdoutFile } = {}) {
  return new Promise((resolve, reject) => {
    // An open file descriptor is required: spawn rejects a not-yet-open WriteStream.
    const stdoutFd = stdoutFile ? openSync(stdoutFile, 'w') : null;
    const child = spawn(command, args, { stdio: ['ignore', stdoutFd ?? 'pipe', 'pipe'] });
    const errors = [];
    if (child.stderr) child.stderr.on('data', (chunk) => errors.push(chunk));
    child.on('error', (error) => {
      if (stdoutFd !== null) closeSync(stdoutFd);
      reject(error);
    });
    child.on('close', (code) => {
      if (stdoutFd !== null) closeSync(stdoutFd);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} exited with code ${code}: ${Buffer.concat(errors).toString('utf8').slice(0, 400)}`));
    });
  });
}

export async function backupLocalSnapshot({ env = process.env } = {}) {
  const databaseUrl = await loadDatabaseUrl(env);
  const connection = validateLocalBackupTarget(databaseUrl);
  const dumpBin = env.MYSQLDUMP_BIN || defaultDumpBin;
  const outputDir = path.resolve(env.BACKUP_DIR ?? path.join(root, 'backups'));
  await mkdir(outputDir, { recursive: true });

  const tag = timestampTag();
  const dumpFile = path.join(outputDir, `${connection.database}-${tag}.sql`);
  const optionFile = path.join(outputDir, `.mysqldump-${tag}.cnf`);
  const credentialFile = [
    '[client]',
    `host=${connection.host}`,
    `port=${connection.port}`,
    `user=${connection.user}`,
    ...(connection.password ? [`password=${connection.password}`] : []),
    '',
  ].join('\n');

  try {
    await writeFile(optionFile, credentialFile, { encoding: 'utf8', mode: 0o600 });
    await run(dumpBin, [
      `--defaults-extra-file=${optionFile}`,
      '--single-transaction',
      '--routines',
      '--triggers',
      '--events',
      '--default-character-set=utf8mb4',
      '--databases',
      connection.database,
    ], { stdoutFile: dumpFile });
  } finally {
    await rm(optionFile, { force: true });
  }

  const info = await stat(dumpFile);
  if (info.size === 0) fail('mysqldump produced an empty file; refusing to treat it as a backup.');
  const sha256 = await sha256File(dumpFile);
  const manifest = {
    createdAt: new Date().toISOString(),
    database: connection.database,
    host: connection.host,
    dumpFile: path.relative(root, dumpFile),
    bytes: info.size,
    sha256,
    note: 'Private local backup. Contains personal data; never commit or upload this file.',
  };
  const manifestFile = path.join(outputDir, `${connection.database}-${tag}.backup-manifest.json`);
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { ...manifest, manifestFile: path.relative(root, manifestFile) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  backupLocalSnapshot()
    .then((result) => { console.log(JSON.stringify(result, null, 2)); })
    .catch((error) => { console.error(`Backup failed: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
}
