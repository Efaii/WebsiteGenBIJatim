import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { BCRYPT_COST, findClientSuppliedSecret, passwordShapeIssue, isValidAccountUsername } from '../domain/account-scope';
import {
  credentialDeliveryKeyMatches,
  loadCredentialDeliveryConfig,
} from '../lib/credential-delivery-config';

/*
 * Pemeriksaan kebijakan rahasia akun (T04 / issue #118) — murni, tanpa Prisma.
 *
 * Yang diuji di sini adalah aturan yang dapat diverifikasi tanpa database:
 * bentuk password, penolakan rahasia dari client, dan bentuk kunci enkripsi.
 * Pengujian ini TIDAK membuktikan transaksi database maupun perilaku browser.
 */

test('password shape rejects too-short and bcrypt-truncated inputs', () => {
  assert.equal(passwordShapeIssue(''), 'MIN_LENGTH');
  assert.equal(passwordShapeIssue('pendek'), 'MIN_LENGTH');
  assert.equal(passwordShapeIssue('1234567'), 'MIN_LENGTH');
  assert.equal(passwordShapeIssue('12345678'), null);

  // 72 byte diterima; lebih panjang ditolak supaya tidak dipotong bcrypt.
  assert.equal(passwordShapeIssue('a'.repeat(72)), null);
  assert.equal(passwordShapeIssue('a'.repeat(73)), 'TOO_LONG');
  // Panjang karakter tidak sama dengan panjang byte: multibyte dihitung byte.
  assert.equal(passwordShapeIssue('é'.repeat(37)), 'TOO_LONG');
  assert.equal(passwordShapeIssue('é'.repeat(36)), null);
});

test('bcrypt cost stays at the existing project value', () => {
  assert.equal(BCRYPT_COST, 10);
});

test('client-supplied passwords are detected so provisioning can reject them', () => {
  assert.equal(findClientSuppliedSecret({}), null);
  assert.equal(findClientSuppliedSecret({ username: 'sekum', name: 'Sekretaris Umum' }), null);
  // Field kosong/null bukan rahasia yang dikirim.
  assert.equal(findClientSuppliedSecret({ password: '' }), null);
  assert.equal(findClientSuppliedSecret({ password: null }), null);
  assert.equal(findClientSuppliedSecret({ password: 'apa-saja' }), 'password');
  assert.equal(findClientSuppliedSecret({ newPassword: 'apa-saja' }), 'newPassword');
  assert.equal(findClientSuppliedSecret({ initialPassword: 'x' }), 'initialPassword');
  assert.equal(findClientSuppliedSecret({ temporaryPassword: 'x' }), 'temporaryPassword');
});

test('username shape is strict lowercase so accounts stay addressable', () => {
  assert.equal(isValidAccountUsername('sekum-its-2027'), true);
  assert.equal(isValidAccountUsername('sekdiv.its_medkom'), true);
  assert.equal(isValidAccountUsername('abc'), true);
  assert.equal(isValidAccountUsername('ab'), false);
  assert.equal(isValidAccountUsername('-abc'), false);
  assert.equal(isValidAccountUsername('Sekum-ITS'), false, 'uppercase must be normalized before validation');
  assert.equal(isValidAccountUsername('a'.repeat(32)), false);
  assert.equal(isValidAccountUsername('a'.repeat(31)), true);
});

test('key bytes are compared in constant time and mismatches are rejected', () => {
  const key = randomBytes(32);
  // Kunci yang sama cocok; satu byte berbeda tidak.
  assert.equal(credentialDeliveryKeyMatches(key, Buffer.from(key)), true);
  const other = Buffer.from(key);
  other[0] = other[0] ^ 0xff;
  assert.equal(credentialDeliveryKeyMatches(key, other), false);
  // Panjang berbeda tidak pernah dianggap cocok (tidak ada prefix match).
  assert.equal(credentialDeliveryKeyMatches(key, key.subarray(0, 31)), false);
});

test('two distinct keys produce distinct config objects and never share key material', () => {
  const keyA = randomBytes(32).toString('base64');
  const keyB = randomBytes(32).toString('base64');
  assert.notEqual(keyA, keyB);

  const build = (value: string) =>
    loadCredentialDeliveryConfig({
      CREDENTIAL_DELIVERY_KEY: value,
      CREDENTIAL_DELIVERY_KEY_VERSION: 'v1',
      CMS_LOGIN_URL: 'https://cms.example.test/admin/login',
    } as NodeJS.ProcessEnv);

  const configA = build(keyA);
  const configB = build(keyB);
  assert.equal(credentialDeliveryKeyMatches(configA.key, configB.key), false);
  // Versi kunci ikut tersimpan agar rotasi dapat dilacak tanpa menyimpan kunci.
  assert.equal(configA.keyVersion, 'v1');
  assert.equal(configA.key.length, 32);
});
