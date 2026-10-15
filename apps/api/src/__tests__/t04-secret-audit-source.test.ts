import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/*
 * Audit sumber untuk jalur rahasia akun (T04 / issue #118).
 *
 * Ini BUKAN bukti runtime: pengujian membaca berkas sumber dan memastikan
 * aturan yang mudah dilanggar kembali tetap ada. Perilaku sesungguhnya
 * diverifikasi pada suite integrasi/browser di verifikasi terkoordinasi.
 */

const apiRoot = path.resolve(__dirname, '..', '..');

const read = (relative: string): string => readFileSync(path.join(apiRoot, relative), 'utf8');

test('the account provisioning flow never accepts a client-supplied password', () => {
  const controller = read('src/controllers/cms-account.controller.ts');
  /*
   * Controller memang MENYEBUT `body.password`/`body.newPassword` — untuk
   * menolaknya. Yang harus dibuktikan adalah tidak ada jalur yang MEMAKAI nilai
   * itu: setiap kemunculannya harus berada pada pemeriksaan tolak dan bukan
   * diteruskan sebagai argumen pembuatan akun.
   */
  const passwordReads = controller.match(/body\.(new)?[Pp]assword/g) ?? [];
  assert.ok(passwordReads.length > 0, 'controller must explicitly reject client passwords');
  for (const line of controller.split('\n')) {
    if (!/body\.(new)?[Pp]assword/.test(line)) continue;
    assert.match(
      line,
      /(=== undefined|!== undefined|!==|===)/,
      'any body password reference must be a presence check that rejects the request',
    );
  }
  assert.ok(
    !/password:\s*body\./.test(controller),
    'a client-supplied password must never be passed into persistence',
  );
  assert.ok(/findClientSuppliedSecret|assertNoClientSecrets/.test(
    read('src/services/cms-account-provisioning.service.ts'),
  ));
  // Penolakan eksplisit tetap menjadi pesan yang dilihat operator.
  assert.match(controller, /Password tidak boleh dikirim dari client/);
});

test('temporary passwords are generated with a cryptographic source', () => {
  const service = read('src/services/credential-delivery.service.ts');
  assert.match(service, /randomBytes\(24\)\.toString\("base64url"\)/);
  // Tidak ada Math.random pada jalur rahasia.
  assert.ok(!/Math\.random/.test(service), 'delivery service must not use Math.random');
});

test('delivery material is encrypted with AES-256-GCM and erased on terminal transitions', () => {
  const service = read('src/services/credential-delivery.service.ts');
  /*
   * Pola tidak mengikat format satu baris: `createDecipheriv(...)` ditulis
   * multi-baris oleh formatter, dan uji ini memeriksa ALGORITMA serta langkah
   * pengikatan AAD/tag, bukan posisi argumennya.
   */
  assert.match(service, /createCipheriv\(\s*["']aes-256-gcm["']/, 'encryption must use AES-256-GCM');
  assert.match(service, /createDecipheriv\(\s*["']aes-256-gcm["']/, 'decryption must use AES-256-GCM');
  assert.match(service, /cipher\.setAAD/, 'ciphertext must be bound to its metadata');
  assert.match(service, /decipher\.setAuthTag/, 'GCM tag must be verified on read');
  // Penghapusan material selalu mengosongkan ketiga kolom ciphertext.
  assert.match(service, /encryptedPayload: null/);
  assert.match(service, /encryptionNonce: null/);
  assert.match(service, /encryptionTag: null/);
});

test('the migration is additive and does not drop or rewrite existing constraints', () => {
  const migration = read(
    'prisma/migrations/20261015090000_account_credential_delivery/migration.sql',
  );
  /*
   * Pernyataan diperiksa TANPA komentar: penjelasan "trigger `activeAccountKey`
   * tidak disentuh" justru dokumentasi yang diinginkan, dan mencocokkan teks
   * mentah akan menghukum kalimat itu alih-alih DDL-nya. Yang penting adalah
   * tidak ada pernyataan SQL yang menyentuh kunci lama tersebut.
   */
  const statements = migration.replace(/--[^\n]*/g, '');
  assert.ok(!/DROP\s+(TABLE|COLUMN|INDEX|TRIGGER)/i.test(statements), 'migration must be additive');
  assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(statements), 'migration must not destroy data');
  assert.ok(
    !/activeAccountKey/i.test(statements),
    'existing activeAccountKey trigger-backed key stays untouched',
  );
  assert.match(migration, /ADD COLUMN `activeScopeKey` VARCHAR\(191\) NULL/);
  assert.match(migration, /CREATE UNIQUE INDEX `CmsAssignment_one_active_scope_key`/);
  assert.match(migration, /ADD COLUMN `passwordVersion` INTEGER NOT NULL DEFAULT 0/);
  assert.match(migration, /ADD COLUMN `passwordChangedAt` DATETIME\(3\) NULL/);
  assert.match(migration, /CREATE TABLE `CredentialDelivery`/);
  assert.match(migration, /CREATE TABLE `AccountOperation`/);
  // Tidak ada kolom plaintext/hash password pada tabel delivery.
  assert.ok(!/`password`\s/i.test(statements), 'delivery tables must not store a password column');
});

test('account scripts bump the password version and revoke delivery material', () => {
  const resetScript = read('src/scripts/reset_dev_admin_password.ts');
  assert.match(resetScript, /passwordVersion: \{ increment: 1 \}/);
  assert.match(resetScript, /credentialDelivery\.updateMany/);
  assert.match(resetScript, /status: "REVOKED"/);

  const provisionScript = read('src/scripts/provision_production_admin.ts');
  assert.match(provisionScript, /passwordVersion/);
  assert.match(provisionScript, /credentialDelivery\.updateMany/);
  // Guard role conversion: akun berscope tidak boleh diubah menjadi global.
  assert.match(provisionScript, /menolak mengubahnya menjadi ADMIN_GLOBAL/);
  // Rilis kunci scope saat menonaktifkan akun pengembangan.
  assert.match(provisionScript, /activeScopeKey: null/);

  const seed = read('prisma/seed.ts');
  assert.match(seed, /menolak mengubahnya menjadi ADMIN_GLOBAL/);
});
