"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const node_fs_1 = require("node:fs");
const node_path_1 = __importDefault(require("node:path"));
/*
 * Audit sumber untuk jalur rahasia akun (T04 / issue #118).
 *
 * Ini BUKAN bukti runtime: pengujian membaca berkas sumber dan memastikan
 * aturan yang mudah dilanggar kembali tetap ada. Perilaku sesungguhnya
 * diverifikasi pada suite integrasi/browser di verifikasi terkoordinasi.
 */
const apiRoot = node_path_1.default.resolve(__dirname, '..', '..');
const read = (relative) => (0, node_fs_1.readFileSync)(node_path_1.default.join(apiRoot, relative), 'utf8');
(0, node_test_1.default)('the account provisioning flow never accepts a client-supplied password', () => {
    const controller = read('src/controllers/cms-account.controller.ts');
    /*
     * Controller memang MENYEBUT `body.password`/`body.newPassword` — untuk
     * menolaknya. Yang harus dibuktikan adalah tidak ada jalur yang MEMAKAI nilai
     * itu: setiap kemunculannya harus berada pada pemeriksaan tolak dan bukan
     * diteruskan sebagai argumen pembuatan akun.
     */
    const passwordReads = controller.match(/body\.(new)?[Pp]assword/g) ?? [];
    strict_1.default.ok(passwordReads.length > 0, 'controller must explicitly reject client passwords');
    for (const line of controller.split('\n')) {
        if (!/body\.(new)?[Pp]assword/.test(line))
            continue;
        strict_1.default.match(line, /(=== undefined|!== undefined|!==|===)/, 'any body password reference must be a presence check that rejects the request');
    }
    strict_1.default.ok(!/password:\s*body\./.test(controller), 'a client-supplied password must never be passed into persistence');
    strict_1.default.ok(/findClientSuppliedSecret|assertNoClientSecrets/.test(read('src/services/cms-account-provisioning.service.ts')));
    // Penolakan eksplisit tetap menjadi pesan yang dilihat operator.
    strict_1.default.match(controller, /Password tidak boleh dikirim dari client/);
});
(0, node_test_1.default)('temporary passwords are generated with a cryptographic source', () => {
    const service = read('src/services/credential-delivery.service.ts');
    strict_1.default.match(service, /randomBytes\(24\)\.toString\("base64url"\)/);
    // Tidak ada Math.random pada jalur rahasia.
    strict_1.default.ok(!/Math\.random/.test(service), 'delivery service must not use Math.random');
});
(0, node_test_1.default)('delivery material is encrypted with AES-256-GCM and erased on terminal transitions', () => {
    const service = read('src/services/credential-delivery.service.ts');
    /*
     * Pola tidak mengikat format satu baris: `createDecipheriv(...)` ditulis
     * multi-baris oleh formatter, dan uji ini memeriksa ALGORITMA serta langkah
     * pengikatan AAD/tag, bukan posisi argumennya.
     */
    strict_1.default.match(service, /createCipheriv\(\s*["']aes-256-gcm["']/, 'encryption must use AES-256-GCM');
    strict_1.default.match(service, /createDecipheriv\(\s*["']aes-256-gcm["']/, 'decryption must use AES-256-GCM');
    strict_1.default.match(service, /cipher\.setAAD/, 'ciphertext must be bound to its metadata');
    strict_1.default.match(service, /decipher\.setAuthTag/, 'GCM tag must be verified on read');
    // Penghapusan material selalu mengosongkan ketiga kolom ciphertext.
    strict_1.default.match(service, /encryptedPayload: null/);
    strict_1.default.match(service, /encryptionNonce: null/);
    strict_1.default.match(service, /encryptionTag: null/);
});
(0, node_test_1.default)('the migration is additive and does not drop or rewrite existing constraints', () => {
    const migration = read('prisma/migrations/20261015090000_account_credential_delivery/migration.sql');
    /*
     * Pernyataan diperiksa TANPA komentar: penjelasan "trigger `activeAccountKey`
     * tidak disentuh" justru dokumentasi yang diinginkan, dan mencocokkan teks
     * mentah akan menghukum kalimat itu alih-alih DDL-nya. Yang penting adalah
     * tidak ada pernyataan SQL yang menyentuh kunci lama tersebut.
     */
    const statements = migration.replace(/--[^\n]*/g, '');
    strict_1.default.ok(!/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER)/i.test(statements), 'migration must be additive');
    strict_1.default.ok(!/DELETE\s+FROM|TRUNCATE/i.test(statements), 'migration must not destroy data');
    strict_1.default.ok(!/activeAccountKey/i.test(statements), 'existing activeAccountKey trigger-backed key stays untouched');
    strict_1.default.match(migration, /ADD COLUMN `activeScopeKey` VARCHAR\(191\) NULL/);
    strict_1.default.match(migration, /CREATE UNIQUE INDEX `CmsAssignment_one_active_scope_key`/);
    strict_1.default.match(migration, /ADD COLUMN `passwordVersion` INTEGER NOT NULL DEFAULT 0/);
    strict_1.default.match(migration, /ADD COLUMN `passwordChangedAt` DATETIME\(3\) NULL/);
    strict_1.default.match(migration, /CREATE TABLE `CredentialDelivery`/);
    strict_1.default.match(migration, /CREATE TABLE `AccountOperation`/);
    // Tidak ada kolom plaintext/hash password pada tabel delivery.
    strict_1.default.ok(!/`password`\s/i.test(statements), 'delivery tables must not store a password column');
});
(0, node_test_1.default)('account scripts bump the password version and revoke delivery material', () => {
    const resetScript = read('src/scripts/reset_dev_admin_password.ts');
    strict_1.default.match(resetScript, /passwordVersion: \{ increment: 1 \}/);
    strict_1.default.match(resetScript, /credentialDelivery\.updateMany/);
    strict_1.default.match(resetScript, /status: "REVOKED"/);
    const provisionScript = read('src/scripts/provision_production_admin.ts');
    strict_1.default.match(provisionScript, /passwordVersion/);
    strict_1.default.match(provisionScript, /credentialDelivery\.updateMany/);
    // Guard role conversion: akun berscope tidak boleh diubah menjadi global.
    strict_1.default.match(provisionScript, /menolak mengubahnya menjadi ADMIN_GLOBAL/);
    // Rilis kunci scope saat menonaktifkan akun pengembangan.
    strict_1.default.match(provisionScript, /activeScopeKey: null/);
    const seed = read('prisma/seed.ts');
    strict_1.default.match(seed, /menolak mengubahnya menjadi ADMIN_GLOBAL/);
});
