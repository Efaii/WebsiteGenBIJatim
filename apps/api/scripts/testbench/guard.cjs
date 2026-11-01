'use strict';

/**
 * Guard database testbench (T01 / #131).
 *
 * Satu-satunya tujuan modul ini: membuat tidak mungkin menjalankan skenario
 * testbench terhadap database operasional. Guard ini TIDAK boleh dianggap
 * formalitas — ia dipanggil oleh setiap entry point testbench sebelum ada satu
 * baris pun yang menyentuh database.
 *
 * Tiga syarat yang harus lulus bersamaan:
 *   1. host koneksi harus lokal;
 *   2. nama database harus klon (berprefix `genbi_jatim_`) dan tidak ada di
 *      daftar tolak;
 *   3. flag eksekusi eksplisit harus dipasang oleh pemanggil.
 *
 * Syarat (3) ada karena variabel shell bisa saja sudah terisi tanpa sengaja
 * oleh `.env` pengembang; flag eksplisit tidak bisa "kebetulan" terpasang.
 */

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** Database operasional dan snapshot data nyata: tidak boleh disentuh testbench. */
const DENIED_DATABASES = new Set([
  'genbi_jatim',
  'genbi_jatim_initial_production',
  'genbi_jatim_restore_final',
  'genbi_jatim_production',
  'genbi_jatim_staging',
]);

const CLONE_PREFIX = 'genbi_jatim_';
const EXPLICIT_FLAG = 'TESTBENCH_ALLOW';

class TestbenchGuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TestbenchGuardError';
  }
}

function inspectDatabaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    throw new TestbenchGuardError('DATABASE_URL tidak diberikan; testbench menolak berjalan tanpa target yang eksplisit.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new TestbenchGuardError('DATABASE_URL tidak dapat diparse sebagai URL koneksi.');
  }
  if (!/^mysql:/.test(parsed.protocol)) {
    throw new TestbenchGuardError(`Protokol ${parsed.protocol} tidak didukung testbench; hanya mysql.`);
  }
  const database = parsed.pathname.replace(/^\//, '').split('?')[0];
  return {
    protocol: parsed.protocol.replace(':', ''),
    host: parsed.hostname,
    port: parsed.port || '3306',
    user: decodeURIComponent(parsed.username || ''),
    database,
  };
}

/**
 * Melempar TestbenchGuardError bila target bukan klon yang boleh dipakai.
 * Mengembalikan info koneksi yang sudah tersanitasi (tanpa password) bila lolos.
 */
function assertTestbenchDatabase(rawUrl, options = {}) {
  const flagValue = options.allowFlag ?? process.env[EXPLICIT_FLAG];
  const info = inspectDatabaseUrl(rawUrl);

  if (flagValue !== '1') {
    throw new TestbenchGuardError(
      `Testbench menolak berjalan tanpa flag eksplisit. Setel ${EXPLICIT_FLAG}=1 pada perintah yang menjalankannya.`,
    );
  }
  if (!LOCAL_HOSTS.has(info.host)) {
    throw new TestbenchGuardError(
      `Testbench hanya boleh menyentuh host lokal; host yang diberikan: ${info.host}.`,
    );
  }
  if (DENIED_DATABASES.has(info.database)) {
    throw new TestbenchGuardError(
      `Testbench menolak database operasional atau snapshot data nyata: ${info.database}.`,
    );
  }
  if (!info.database.startsWith(CLONE_PREFIX) || info.database === CLONE_PREFIX) {
    throw new TestbenchGuardError(
      `Testbench hanya menerima nama database klon berprefix "${CLONE_PREFIX}"; nama yang diberikan: ${info.database}.`,
    );
  }

  return { ...info, sanitizedUrl: `mysql://${info.user ? info.user + '@' : ''}${info.host}:${info.port}/${info.database}` };
}

/**
 * Membangun URL klon default bila pemanggil tidak menyediakan yang eksplisit.
 * Sengaja TIDAK membaca `.env` apa pun supaya tidak pernah mewarisi target nyata.
 */
function defaultCloneUrl(env = process.env) {
  if (env.TESTBENCH_DB_URL && env.TESTBENCH_DB_URL.trim() !== '') return env.TESTBENCH_DB_URL.trim();
  const database = (env.TESTBENCH_DB && env.TESTBENCH_DB.trim()) || 'genbi_jatim_testbench';
  const user = (env.TESTBENCH_DB_USER && env.TESTBENCH_DB_USER.trim()) || 'root';
  const password = env.TESTBENCH_DB_PASSWORD ?? '';
  const host = (env.TESTBENCH_DB_HOST && env.TESTBENCH_DB_HOST.trim()) || '127.0.0.1';
  const port = (env.TESTBENCH_DB_PORT && env.TESTBENCH_DB_PORT.trim()) || '3306';
  const auth = password ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}` : encodeURIComponent(user);
  return `mysql://${auth}@${host}:${port}/${database}`;
}

module.exports = {
  TestbenchGuardError,
  EXPLICIT_FLAG,
  CLONE_PREFIX,
  DENIED_DATABASES,
  LOCAL_HOSTS,
  assertTestbenchDatabase,
  defaultCloneUrl,
  inspectDatabaseUrl,
};
