"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
// Impor modul skrip tidak pernah menjalankan CLI-nya (ada guard require.main).
const reset = require('../scripts/reset_dev_admin_password');
/*
 * Regresi yang dikunci di sini: skrip reset password hanya boleh menyentuh akun
 * pengembangan, menolak lingkungan staging/produksi, dan menolak berjalan tanpa
 * sumber password. Bug aslinya adalah password dev yang salah ubah di UI admin
 * tidak dapat dipulihkan dari .env karena login memakai hash di tabel `user`.
 */
async function main() {
    strict_1.default.deepEqual(reset.DEV_ACCOUNTS, [
        'admin-dev',
        'sekdiv-dev',
        'sekdiv-its',
        'sekretaris-dev',
        'disabled-dev',
    ]);
    reset.assertDevAccount('admin-dev');
    reset.assertDevAccount('ADMIN-DEV');
    strict_1.default.throws(() => reset.assertDevAccount('genbijatim-admin'), /bukan akun pengembangan/);
    strict_1.default.throws(() => reset.assertDevAccount('  '), /bukan akun pengembangan/);
    reset.assertDevEnvironment(undefined);
    reset.assertDevEnvironment('development');
    reset.assertDevEnvironment('test');
    strict_1.default.throws(() => reset.assertDevEnvironment('production'), /hanya untuk pengembangan/);
    strict_1.default.throws(() => reset.assertDevEnvironment('staging'), /hanya untuk pengembangan/);
    strict_1.default.equal(reset.resolveDevPassword({ DEV_ADMIN_PASSWORD: 'dev-only-value' }), 'dev-only-value');
    strict_1.default.throws(() => reset.resolveDevPassword({}), /DEV_ADMIN_PASSWORD belum diisi/);
    // ADMIN_PASSWORD produksi sengaja bukan sumber: nilai produksi tidak boleh
    // menjadi password akun pengembangan.
    strict_1.default.throws(() => reset.resolveDevPassword({ ADMIN_PASSWORD: 'production-value' }), /DEV_ADMIN_PASSWORD belum diisi/);
    console.log('reset_dev_admin_password: semua pemeriksaan lulus');
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
