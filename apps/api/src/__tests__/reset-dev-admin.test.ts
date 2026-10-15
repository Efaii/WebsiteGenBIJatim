import assert from 'node:assert/strict';

// Impor modul skrip tidak pernah menjalankan CLI-nya (ada guard require.main).
const reset: typeof import('../scripts/reset_dev_admin_password') = require('../scripts/reset_dev_admin_password');

/*
 * Regresi yang dikunci di sini: skrip reset password hanya boleh menyentuh akun
 * pengembangan, menolak lingkungan staging/produksi, dan menolak berjalan tanpa
 * sumber password. Bug aslinya adalah password dev yang salah ubah di UI admin
 * tidak dapat dipulihkan dari .env karena login memakai hash di tabel `user`.
 */
async function main() {
  assert.deepEqual(reset.DEV_ACCOUNTS, [
    'admin-dev',
    'sekdiv-dev',
    'sekdiv-its',
    'sekretaris-dev',
    'disabled-dev',
  ]);

  reset.assertDevAccount('admin-dev');
  reset.assertDevAccount('ADMIN-DEV');
  assert.throws(() => reset.assertDevAccount('genbijatim-admin'), /bukan akun pengembangan/);
  assert.throws(() => reset.assertDevAccount('  '), /bukan akun pengembangan/);

  reset.assertDevEnvironment(undefined);
  reset.assertDevEnvironment('development');
  reset.assertDevEnvironment('test');
  assert.throws(() => reset.assertDevEnvironment('production'), /hanya untuk pengembangan/);
  assert.throws(() => reset.assertDevEnvironment('staging'), /hanya untuk pengembangan/);

  assert.equal(reset.resolveDevPassword({ DEV_ADMIN_PASSWORD: 'dev-only-value' }), 'dev-only-value');
  assert.throws(() => reset.resolveDevPassword({}), /DEV_ADMIN_PASSWORD belum diisi/);
  // ADMIN_PASSWORD produksi sengaja bukan sumber: nilai produksi tidak boleh
  // menjadi password akun pengembangan.
  assert.throws(() => reset.resolveDevPassword({ ADMIN_PASSWORD: 'production-value' }), /DEV_ADMIN_PASSWORD belum diisi/);

  console.log('reset_dev_admin_password: semua pemeriksaan lulus');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
