"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const credential_delivery_1 = require("../domain/credential-delivery");
/*
 * Kebijakan "satu sesi penampilan terbatas" (T04 / issue #118).
 *
 * Pengujian ini murni dan mengunci batas-batas yang paling mudah salah:
 * penerima lain, sesi lain, batas retry, dan deadline yang tidak boleh
 * diperpanjang. Kebijakan ini TIDAK mengklaim bahwa manusia benar-benar
 * menyimpan berkasnya.
 */
const NOW = new Date('2027-01-01T00:00:00.000Z');
const minutes = (count) => count * 60000;
const facts = (overrides = {}) => ({
    status: 'AVAILABLE',
    expiresAt: new Date(NOW.getTime() + minutes(60)),
    disclosureExpiresAt: null,
    claimedSessionId: null,
    retryCount: 0,
    passwordVersion: 3,
    currentPasswordVersion: 3,
    recipientAccountId: 'admin-1',
    createdByAccountId: 'admin-1',
    targetAccountActive: true,
    ...overrides,
});
const decide = (delivery, extras = {}) => (0, credential_delivery_1.decideDisclosure)({
    delivery,
    requestingRecipientAccountId: 'admin-1',
    requestingSessionId: 'session-1',
    now: NOW,
    disclosureTtlSeconds: 300,
    ...extras,
});
(0, node_test_1.default)('an available delivery opens once with a deadline capped by the original expiry', () => {
    const decision = decide(facts());
    strict_1.default.equal(decision.kind, 'open');
    strict_1.default.ok(decision.kind === 'open');
    // 300 detik lebih pendek dari sisa 60 menit: deadline memakai jendela tampil.
    strict_1.default.equal(decision.deadline.getTime(), NOW.getTime() + minutes(5));
    // Bila masa berlaku asli lebih pendek, deadline tidak boleh melewatinya.
    const shortLived = decide(facts({ expiresAt: new Date(NOW.getTime() + minutes(1)) }));
    strict_1.default.ok(shortLived.kind === 'open');
    strict_1.default.equal(shortLived.deadline.getTime(), NOW.getTime() + minutes(1));
});
(0, node_test_1.default)('another recipient can never read the credential, even while disclosing', () => {
    const decision = decide(facts({ status: 'DISCLOSING', claimedSessionId: 'session-9' }), {
        requestingRecipientAccountId: 'admin-2',
    });
    strict_1.default.equal(decision.kind, 'deny');
    strict_1.default.ok(decision.kind === 'deny');
    strict_1.default.equal(decision.reason, 'WRONG_RECIPIENT');
    strict_1.default.equal(decision.status, 403);
});
(0, node_test_1.default)('the requesting secretary AND the approving admin may both disclose', () => {
    /*
     * Kredensial hasil PERSETUJUAN pengajuan diserahkan oleh Sekretaris umum
     * pengaju (langkah runbook), sedangkan Admin Global yang menyetujui tetap
     * dapat membukanya. Sebelumnya hanya pembuat delivery yang dikenali, sehingga
     * tombol "Serahkan kredensial" yang ditawarkan ke pengaju selalu 403.
     */
    const fromRequest = facts({ recipientAccountId: 'sekum-1', createdByAccountId: 'admin-1' });
    const requester = decide(fromRequest, { requestingRecipientAccountId: 'sekum-1' });
    strict_1.default.equal(requester.kind, 'open', 'pengaju harus dapat membuka kredensial');
    const approver = decide(fromRequest, { requestingRecipientAccountId: 'admin-1' });
    strict_1.default.equal(approver.kind, 'open', 'Admin penyetuju harus tetap dapat membuka kredensial');
    /* Sekretaris lain tetap tidak dapat membukanya. */
    const other = decide(fromRequest, { requestingRecipientAccountId: 'sekdiv-2' });
    strict_1.default.equal(other.kind, 'deny');
    strict_1.default.ok(other.kind === 'deny');
    strict_1.default.equal(other.reason, 'WRONG_RECIPIENT');
    strict_1.default.equal(other.status, 403);
});
(0, node_test_1.default)('a delivery without a recorded creator still refuses everyone but the recipient', () => {
    /*
     * `createdByAccountId` boleh kosong (data lama). Penerima tetap satu-satunya
     * pihak yang sah, dan pihak lain TIDAK boleh lolos hanya karena kolomnya
     * kosong — perbandingan dengan `null` tidak boleh dianggap cocok.
     */
    const legacy = facts({ recipientAccountId: 'sekum-1', createdByAccountId: null });
    strict_1.default.equal(decide(legacy, { requestingRecipientAccountId: 'sekum-1' }).kind, 'open');
    const outsider = decide(legacy, { requestingRecipientAccountId: 'admin-1' });
    strict_1.default.equal(outsider.kind, 'deny');
    strict_1.default.ok(outsider.kind === 'deny');
    strict_1.default.equal(outsider.reason, 'WRONG_RECIPIENT');
});
(0, node_test_1.default)('the same recipient on a different session cannot reclaim once DISCLOSING', () => {
    const decision = decide(facts({ status: 'DISCLOSING', claimedSessionId: 'session-9' }), {
        requestingSessionId: 'session-other',
    });
    strict_1.default.equal(decision.kind, 'deny');
    strict_1.default.ok(decision.kind === 'deny');
    strict_1.default.equal(decision.reason, 'HELD_BY_OTHER_SESSION');
});
(0, node_test_1.default)('same-session retry is bounded and never extends the deadline', () => {
    const deadline = new Date(NOW.getTime() + minutes(2));
    const claimed = facts({
        status: 'DISCLOSING',
        claimedSessionId: 'session-1',
        disclosureExpiresAt: deadline,
        retryCount: 0,
    });
    const first = decide(claimed);
    strict_1.default.equal(first.kind, 'retry');
    strict_1.default.ok(first.kind === 'retry');
    strict_1.default.equal(first.deadline.getTime(), deadline.getTime(), 'retry must not extend the deadline');
    strict_1.default.equal(first.retriesRemaining, credential_delivery_1.MAX_SAME_SESSION_DISCLOSURES);
    const atLimit = decide({ ...claimed, retryCount: credential_delivery_1.MAX_SAME_SESSION_DISCLOSURES });
    strict_1.default.equal(atLimit.kind, 'deny');
    strict_1.default.ok(atLimit.kind === 'deny');
    strict_1.default.equal(atLimit.reason, 'RETRY_LIMIT');
});
(0, node_test_1.default)('expiry is decided by time, not only by the stored status column', () => {
    // Kolom masih AVAILABLE tetapi waktunya sudah lewat.
    const stale = facts({ status: 'AVAILABLE', expiresAt: new Date(NOW.getTime() - 1) });
    strict_1.default.equal((0, credential_delivery_1.effectiveDeliveryStatus)(stale, NOW), 'EXPIRED');
    strict_1.default.equal(decide(stale).kind, 'deny');
    // DISCLOSING yang jendelanya habis juga kedaluwarsa walau expiresAt masih jauh.
    const windowClosed = facts({
        status: 'DISCLOSING',
        claimedSessionId: 'session-1',
        disclosureExpiresAt: new Date(NOW.getTime() - 1),
    });
    strict_1.default.equal((0, credential_delivery_1.effectiveDeliveryStatus)(windowClosed, NOW), 'EXPIRED');
    // Terminal tidak pernah "hidup kembali".
    for (const status of ['COMPLETED', 'REVOKED', 'EXPIRED'])
        strict_1.default.equal((0, credential_delivery_1.effectiveDeliveryStatus)(facts({ status, expiresAt: new Date(NOW.getTime() + minutes(60)) }), NOW), status);
});
(0, node_test_1.default)('a rotated password or a disabled target voids the delivery', () => {
    const rotated = decide(facts({ passwordVersion: 3, currentPasswordVersion: 4 }));
    strict_1.default.equal(rotated.kind, 'deny');
    strict_1.default.ok(rotated.kind === 'deny');
    strict_1.default.equal(rotated.reason, 'PASSWORD_ROTATED');
    const disabledTarget = decide(facts({ targetAccountActive: false }));
    strict_1.default.equal(disabledTarget.kind, 'deny');
    strict_1.default.ok(disabledTarget.kind === 'deny');
    strict_1.default.equal(disabledTarget.reason, 'TARGET_INACTIVE');
});
(0, node_test_1.default)('bcrypt 72-byte truncation is represented so equal-by-truncation is detectable', () => {
    const base = 'T'.repeat(72);
    // Dua password berbeda setelah byte ke-72 adalah "sama" bagi bcrypt; itulah
    // sebabnya input panjang ditolak, bukan diterima lalu dipotong diam-diam.
    strict_1.default.equal((0, credential_delivery_1.passwordsCollapseToSameHash)(`${base}AAAA`, `${base}BBBB`), true);
    strict_1.default.equal((0, credential_delivery_1.passwordsCollapseToSameHash)('password-baru-1234', 'password-baru-1235'), false);
    strict_1.default.equal((0, credential_delivery_1.passwordsCollapseToSameHash)('sama-persis', 'sama-persis'), true);
});
