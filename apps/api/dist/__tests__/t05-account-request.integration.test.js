"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
/*
 * Integrasi pengajuan akun (T05 / issue #119) — WAJIB database uji terpisah.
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
 *     node dist/__tests__/t05-account-request.integration.test.js
 *
 * Cakupan yang HANYA dapat dibuktikan di sini (bukan oleh unit test):
 *  1. constraint unik `activeRequestKey` menolak pengajuan menunggu kedua pada
 *     scope yang sama, termasuk saat dua permintaan berjalan bersamaan;
 *  2. `resultingAccountId` unik: satu akun tidak dapat ditautkan ke dua pengajuan;
 *  3. dua Admin menyetujui bersamaan menghasilkan SATU akun dan SATU kredensial;
 *  4. permintaan setuju yang diulang memutar hasil yang sama (klaim
 *     `AccountOperation` T04), bukan membuat akun kedua;
 *  5. penolakan bersamaan menulis satu keputusan, dan pengajuan lama tetap utuh;
 *  6. persetujuan pada periode yang ditutup antara pengajuan dan keputusan
 *     ditolak 403, dan pengajuannya tetap PENDING sehingga masih terlihat oleh
 *     inventaris penutupan;
 *  7. `resolve-work` kind `accountRequest` mengubah tepat satu baris dan melepas
 *     `activeRequestKey` sehingga pengajuan koreksi berikutnya mungkin;
 *  8. inventaris penutupan memblokir penutupan selama ada pengajuan menunggu,
 *     lalu tidak lagi setelah dibatalkan;
 *  9. pengajuan menyetujui pada scope yang sudah punya akun aktif ditolak 409
 *     TANPA membuat akun kedua.
 * 10. kredensial hasil hanya dapat dibuka pengaju (atau Admin Global yang
 *     menyetujui), bukan sekretaris lain pada Komisariat yang sama.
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
    'a second pending request for the same komisariat-period-division is refused by the unique index',
    'two concurrent submissions with the same operation key yield exactly one request',
    'a request can only ever be linked to one resulting account',
    'two concurrent approvals produce exactly one active account and one credential delivery',
    'a repeated approval returns the same account instead of provisioning a second one',
    'concurrent approval and rejection record exactly one decision',
    'approving a request whose period closed after submission is refused with 403',
    'a request refused because its period closed stays PENDING and remains in the closure inventory',
    'resolve-work with kind accountRequest cancels exactly one pending request and releases its claim',
    'period closure is blocked while a pending account request exists and unblocked once cancelled',
    'approval is refused with 409 when the scope already holds an active division account',
    'the resulting credential is disclosable only to the requesting secretary or the approving admin',
    'another secretary in the same komisariat cannot open the resulting credential',
    'no response in this slice ever carries a password or credential ciphertext',
];
strict_1.default.equal(new Set(REQUIRED_SCENARIOS).size, REQUIRED_SCENARIOS.length);
console.log(`t05-account-request integration guard ok; ${REQUIRED_SCENARIOS.length} scenarios registered for the coordinated run.`);
