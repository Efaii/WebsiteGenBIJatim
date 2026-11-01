'use strict';

/**
 * Skenario 00 — guard menolak target yang tidak boleh disentuh.
 *
 * Ini bukan uji gaya: tanpa skenario ini, "guard ada" hanya klaim source-level.
 * Yang dibuktikan di sini adalah bahwa guard benar-benar melempar pada database
 * operasional, pada host non-lokal, dan pada nama non-klon — dan menerima klon
 * yang sah.
 */

const { assertTestbenchDatabase, TestbenchGuardError, defaultCloneUrl } = require('../guard.cjs');

const OPERATIONAL = 'mysql://root:@127.0.0.1:3306/genbi_jatim';
const REMOTE = 'mysql://root:@db.example.com:3306/genbi_jatim_testbench';
const NON_CLONE = 'mysql://root:@127.0.0.1:3306/genbi_jatim';

function expectRejected(url, label, record) {
  let rejected = false;
  let message = null;
  try {
    assertTestbenchDatabase(url, { allowFlag: '1' });
  } catch (error) {
    rejected = error instanceof TestbenchGuardError;
    message = error.message;
  }
  record(`tolak: ${label}`, { url: url.replace(/:[^:@/]*@/, ':***@'), rejected, message });
  return rejected;
}

module.exports = {
  name: '00-guard-menolak-target-terlarang',
  async run({ record, assert, log }) {
    const accepted = assertTestbenchDatabase(defaultCloneUrl(), { allowFlag: '1' });
    record('terima klon sah', { database: accepted.database, host: accepted.host, url: accepted.sanitizedUrl });
    assert(accepted.database.startsWith('genbi_jatim_'), 'klon sah harus diterima');

    assert(expectRejected(OPERATIONAL, 'database operasional genbi_jatim', record), 'database operasional harus ditolak');
    assert(expectRejected(REMOTE, 'host non-lokal', record), 'host non-lokal harus ditolak');
    assert(expectRejected(NON_CLONE, 'nama non-klon', record), 'nama non-klon harus ditolak');

    // Flag eksplisit: tanpa flag, target klon yang sah pun harus ditolak.
    let flagRejected = false;
    let flagMessage = null;
    try {
      assertTestbenchDatabase(defaultCloneUrl(), { allowFlag: undefined });
    } catch (error) {
      flagRejected = error instanceof TestbenchGuardError;
      flagMessage = error.message;
    }
    record('tolak: tanpa flag eksplisit', { rejected: flagRejected, message: flagMessage });
    assert(flagRejected, 'tanpa flag eksplisit testbench harus menolak');

    log('guard menolak operasional, host remote, nama non-klon, dan tanpa flag');
  },
};
