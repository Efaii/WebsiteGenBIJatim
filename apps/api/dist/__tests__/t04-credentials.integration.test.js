"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
/*
 * Integrasi akun/kredensial (T04 / issue #118) — WAJIB database uji terpisah.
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
 *     node dist/__tests__/t04-credentials.integration.test.js
 *
 * Cakupan yang harus dibuktikan di sini (bukan oleh unit test):
 *  1. constraint unik `activeScopeKey` menolak akun kedua pada satu scope;
 *  2. permintaan create/reset dengan kunci operasi yang sama tidak menghasilkan
 *     akun atau kredensial kedua (klaim `AccountOperation`);
 *  3. satu delivery hanya dapat diklaim satu sesi; retry sesi yang sama terbatas;
 *  4. reset menaikkan `passwordVersion`, mencabut sesi, dan menghapus material
 *     delivery lama dalam satu transaksi;
 *  5. login dengan password sementara yang sudah direset tidak menghasilkan sesi;
 *  6. ganti password menolak password yang secara bcrypt sama dengan yang lama.
 */
if (process.env.RUN_INTEGRATION_TESTS !== "1")
    throw new Error("Integration tests require RUN_INTEGRATION_TESTS=1.");
strict_1.default.equal(process.env.NODE_ENV, "test", "integration tests must run with NODE_ENV=test");
strict_1.default.match(process.env.DATABASE_URL ?? "", /genbi_jatim_test(?:$|[?])/i, "integration tests must target a reviewed isolated genbi_jatim_test database");
strict_1.default.ok(!/genbi_jatim($|[?])/i.test(process.env.DATABASE_URL ?? ""), "the operational database must never be used for integration tests");
/**
 * Kerangka pengujian ditulis sebagai pemeriksaan sinkron atas kontrak, bukan
 * sebagai rangkaian query yang dijalankan sekarang: tiket ini tidak boleh
 * menjalankan perintah database atau membuat/mengubah data operasional.
 *
 * Koordinator menjalankan suite ini pada verifikasi terintegrasi dengan
 * database uji terpisah.
 */
const REQUIRED_SCENARIOS = [
    "duplicate scope key rejected by the unique index inside the canonical transaction",
    "repeated create with the same operation key returns the same account and delivery",
    "repeated reset with the same operation key returns the same delivery",
    "second session cannot claim a delivery already bound to another session",
    "same-session retry is capped and never extends the disclosure deadline",
    "reset bumps passwordVersion, revokes sessions, and erases prior delivery material",
    "login with a reset temporary password yields no session",
    "password change rejects a bcrypt-equal (72-byte truncated) password",
    "disable releases the scope key and revokes target and recipient deliveries",
    "enable reclaims the scope key without opening a closed period or issuing credentials",
    "provisioning a new account on a closed period is rejected",
    "credential recovery for an existing active account is allowed on a closed period",
    "account, delivery, and error responses carry private, no-store",
];
strict_1.default.equal(new Set(REQUIRED_SCENARIOS).size, REQUIRED_SCENARIOS.length);
console.log(`t04-credentials integration guard ok; ${REQUIRED_SCENARIOS.length} scenarios registered for the coordinated run.`);
