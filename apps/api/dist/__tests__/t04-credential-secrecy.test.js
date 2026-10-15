"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const node_crypto_1 = require("node:crypto");
const account_scope_1 = require("../domain/account-scope");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
/*
 * Pemeriksaan kebijakan rahasia akun (T04 / issue #118) — murni, tanpa Prisma.
 *
 * Yang diuji di sini adalah aturan yang dapat diverifikasi tanpa database:
 * bentuk password, penolakan rahasia dari client, dan bentuk kunci enkripsi.
 * Pengujian ini TIDAK membuktikan transaksi database maupun perilaku browser.
 */
(0, node_test_1.default)('password shape rejects too-short and bcrypt-truncated inputs', () => {
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)(''), 'MIN_LENGTH');
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('pendek'), 'MIN_LENGTH');
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('1234567'), 'MIN_LENGTH');
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('12345678'), null);
    // 72 byte diterima; lebih panjang ditolak supaya tidak dipotong bcrypt.
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('a'.repeat(72)), null);
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('a'.repeat(73)), 'TOO_LONG');
    // Panjang karakter tidak sama dengan panjang byte: multibyte dihitung byte.
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('é'.repeat(37)), 'TOO_LONG');
    strict_1.default.equal((0, account_scope_1.passwordShapeIssue)('é'.repeat(36)), null);
});
(0, node_test_1.default)('bcrypt cost stays at the existing project value', () => {
    strict_1.default.equal(account_scope_1.BCRYPT_COST, 10);
});
(0, node_test_1.default)('client-supplied passwords are detected so provisioning can reject them', () => {
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({}), null);
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ username: 'sekum', name: 'Sekretaris Umum' }), null);
    // Field kosong/null bukan rahasia yang dikirim.
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ password: '' }), null);
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ password: null }), null);
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ password: 'apa-saja' }), 'password');
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ newPassword: 'apa-saja' }), 'newPassword');
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ initialPassword: 'x' }), 'initialPassword');
    strict_1.default.equal((0, account_scope_1.findClientSuppliedSecret)({ temporaryPassword: 'x' }), 'temporaryPassword');
});
(0, node_test_1.default)('username shape is strict lowercase so accounts stay addressable', () => {
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('sekum-its-2027'), true);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('sekdiv.its_medkom'), true);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('abc'), true);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('ab'), false);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('-abc'), false);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('Sekum-ITS'), false, 'uppercase must be normalized before validation');
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('a'.repeat(32)), false);
    strict_1.default.equal((0, account_scope_1.isValidAccountUsername)('a'.repeat(31)), true);
});
(0, node_test_1.default)('key bytes are compared in constant time and mismatches are rejected', () => {
    const key = (0, node_crypto_1.randomBytes)(32);
    // Kunci yang sama cocok; satu byte berbeda tidak.
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryKeyMatches)(key, Buffer.from(key)), true);
    const other = Buffer.from(key);
    other[0] = other[0] ^ 0xff;
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryKeyMatches)(key, other), false);
    // Panjang berbeda tidak pernah dianggap cocok (tidak ada prefix match).
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryKeyMatches)(key, key.subarray(0, 31)), false);
});
(0, node_test_1.default)('two distinct keys produce distinct config objects and never share key material', () => {
    const keyA = (0, node_crypto_1.randomBytes)(32).toString('base64');
    const keyB = (0, node_crypto_1.randomBytes)(32).toString('base64');
    strict_1.default.notEqual(keyA, keyB);
    const build = (value) => (0, credential_delivery_config_1.loadCredentialDeliveryConfig)({
        CREDENTIAL_DELIVERY_KEY: value,
        CREDENTIAL_DELIVERY_KEY_VERSION: 'v1',
        CMS_LOGIN_URL: 'https://cms.example.test/admin/login',
    });
    const configA = build(keyA);
    const configB = build(keyB);
    strict_1.default.equal((0, credential_delivery_config_1.credentialDeliveryKeyMatches)(configA.key, configB.key), false);
    // Versi kunci ikut tersimpan agar rotasi dapat dilacak tanpa menyimpan kunci.
    strict_1.default.equal(configA.keyVersion, 'v1');
    strict_1.default.equal(configA.key.length, 32);
});
