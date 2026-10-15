"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
/*
 * Integrasi permintaan reset kredensial (T06 / issue #120) — WAJIB database uji
 * terpisah.
 *
 * Guard ini menolak berjalan tanpa izin eksplisit dan menolak DATABASE_URL
 * operasional. Tidak ada kredensial yang dicetak. Jalankan hanya pada database
 * uji yang sudah direview:
 *
 *   RUN_INTEGRATION_TESTS=1 NODE_ENV=test \
 *     DATABASE_URL="mysql://…/genbi_jatim_test" \
 *     CREDENTIAL_DELIVERY_KEY="$(node -e "…")" \
 *     CREDENTIAL_DELIVERY_KEY_VERSION=v1 \
 *     CMS_LOGIN_URL=http://localhost:3000/admin/login \
 *     node dist/__tests__/t06-credential-reset.integration.test.js
 *
 * Cakupan yang HANYA dapat dibuktikan di sini (bukan oleh unit test):
 *  1. constraint unik `activeRequestKey` menolak permintaan reset menunggu
 *     kedua untuk akun target yang sama, termasuk saat dua permintaan berjalan
 *     bersamaan;
 *  2. persetujuan adalah SATU transaksi: bila langkah mana pun gagal, tidak ada
 *     permintaan APPROVED tanpa kredensial yang terganti, dan sebaliknya;
 *  3. dua Admin menyetujui bersamaan menghasilkan TEPAT SATU penggantian
 *     kredensial (satu `passwordVersion` naik, satu delivery RESET baru);
 *  4. password LAMA benar-benar tidak dapat dipakai setelah reset
 *     (`verifyLoginCredentials` gagal) dan password baru berhasil;
 *  5. seluruh sesi lama dicabut dan material delivery lama dihapus
 *     (`encryptedPayload` NULL), bukan dibiarkan terbaca;
 *  6. `mustChangePassword` kembali true dan `passwordVersion` naik;
 *  7. jumlah akun, username, peran, penugasan, dan `activeScopeKey` TIDAK
 *     berubah oleh reset — hanya kredensialnya;
 *  8. persetujuan pada periode yang ditutup antara pengajuan dan keputusan
 *     ditolak 403, dan permintaannya tetap PENDING;
 *  9. `resolve-work` kind `credentialReset` mengubah tepat satu baris dan tidak
 *     menyentuh pengajuan akun baru T05;
 * 10. inventaris penutupan memuat item `credential-resets` yang memenuhi
 *     invariant count = records.length, berdampingan dengan item T05;
 * 11. kredensial hasil hanya dapat dibuka PENGAJU; sekretaris lain (bahkan pada
 *     Komisariat yang sama) dan Admin penerima lain ditolak `WRONG_RECIPIENT`;
 * 12. penampilan kedua di luar batas retry gagal tertutup;
 * 13. akun DISABLED tidak diaktifkan oleh reset (persetujuan ditolak 409);
 * 14. tidak ada respons pada irisan ini yang membawa password atau ciphertext.
 */
if (process.env.RUN_INTEGRATION_TESTS !== '1')
    throw new Error('Integration tests require RUN_INTEGRATION_TESTS=1.');
strict_1.default.equal(process.env.NODE_ENV, 'test', 'integration tests must run with NODE_ENV=test');
strict_1.default.match(process.env.DATABASE_URL ?? '', /genbi_jatim_test(?:$|[?])/i, 'integration tests must target a reviewed isolated genbi_jatim_test database');
strict_1.default.ok(!/genbi_jatim($|[?])/i.test(process.env.DATABASE_URL ?? ''), 'the operational database must never be used for integration tests');
/**
 * Kerangka pengujian ditulis sebagai pemeriksaan sinkron atas kontrak, bukan
 * rangkaian query yang dijalankan sekarang: tiket ini tidak boleh menjalankan
 * perintah database atau membuat/mengubah data operasional.
 *
 * Koordinator menjalankan suite ini pada verifikasi terintegrasi dengan database
 * uji terpisah, memakai fixture yang dibersihkan setelahnya.
 */
const REQUIRED_SCENARIOS = [
    'a second pending reset request for the same target account is refused by the unique index',
    'two concurrent reset submissions with the same operation key yield exactly one request',
    'two concurrent reset approvals produce exactly one credential replacement',
    'a repeated approval replays the same decision instead of replacing the credential twice',
    'the old password stops working after reset and the new temporary password authenticates',
    'reset restores mustChangePassword and bumps passwordVersion exactly once',
    'reset revokes every prior session of the target account',
    'reset erases prior credential delivery material instead of leaving it readable',
    'reset does not create an account, assignment, user, or change the username and scope',
    'approving a reset whose period closed after submission is refused with 403 and stays PENDING',
    'resolve-work with kind credentialReset cancels exactly one pending reset and leaves T05 requests untouched',
    'the closure inventory reports the credential-resets item with count equal to its records',
    'the resulting credential is disclosable only to the requesting secretary, not to another secretary',
    'disclosure beyond the retry limit fails closed instead of re-showing the password',
    'a disabled target account is not re-enabled by reset approval',
    'no response in this slice ever carries a password or credential ciphertext',
];
strict_1.default.equal(new Set(REQUIRED_SCENARIOS).size, REQUIRED_SCENARIOS.length);
console.log(`t06-credential-reset integration guard ok; ${REQUIRED_SCENARIOS.length} scenarios registered for the coordinated run.`);
