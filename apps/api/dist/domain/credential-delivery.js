"use strict";
/*
 * Kebijakan siklus hidup kredensial sementara — murni, tanpa Prisma/crypto.
 *
 * Dipisahkan supaya aturan "satu sesi penampilan terbatas" dapat diuji tanpa
 * database maupun kunci enkripsi. Implementasi kripto dan transaksi ada di
 * `services/credential-delivery.service.ts`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.passwordsCollapseToSameHash = exports.collapseForBcrypt = exports.isTriviallyUnchanged = exports.clampDeadline = exports.decideDisclosure = exports.effectiveDeliveryStatus = exports.MAX_SAME_SESSION_DISCLOSURES = void 0;
/** Jumlah respons penampilan tambahan dalam sesi yang sama. */
exports.MAX_SAME_SESSION_DISCLOSURES = 3;
/**
 * Status efektif: waktu selalu diperhitungkan, bukan hanya kolom status.
 * Delivery yang lewat batas dianggap EXPIRED walau kolomnya belum diperbarui.
 */
const effectiveDeliveryStatus = (delivery, now) => {
    if (delivery.status === "COMPLETED" || delivery.status === "REVOKED" || delivery.status === "EXPIRED")
        return delivery.status;
    if (delivery.expiresAt <= now)
        return "EXPIRED";
    if (delivery.status === "DISCLOSING" && delivery.disclosureExpiresAt && delivery.disclosureExpiresAt <= now)
        return "EXPIRED";
    return delivery.status;
};
exports.effectiveDeliveryStatus = effectiveDeliveryStatus;
/**
 * Putuskan permintaan penampilan. Aturan yang dikunci:
 *  - hanya PENERIMA atau PEMBUAT delivery yang boleh menampilkan; sekretaris
 *    lain tidak pernah dapat membukanya;
 *  - penerima yang sama pada sesi BERBEDA tidak dapat mengambil alih DISCLOSING;
 *  - retry hanya untuk sesi pengklaim, dibatasi, dan tidak memperpanjang deadline;
 *  - deadline tidak pernah melampaui masa berlaku asli delivery.
 */
const decideDisclosure = (input) => {
    const maxRetries = input.maxRetries ?? exports.MAX_SAME_SESSION_DISCLOSURES;
    const status = (0, exports.effectiveDeliveryStatus)(input.delivery, input.now);
    /*
     * Dua pihak sah, bukan satu.
     *
     * Pada delivery hasil PERSETUJUAN pengajuan, pengaju (Sekretaris umum) adalah
     * yang menyerahkan kata sandi sementara ke sekretaris divisi — itulah langkah
     * runbook-nya. Sebelum ini hanya pembuat delivery (Admin penyetuju) yang
     * dikenali, sehingga tombol "Serahkan kredensial" yang DITAWARKAN ke pengaju
     * selalu dijawab 403. Keduanya kini diterima; pihak ketiga tetap ditolak.
     */
    const isRecipient = input.requestingRecipientAccountId === input.delivery.recipientAccountId;
    const isCreator = input.delivery.createdByAccountId !== null &&
        input.requestingRecipientAccountId === input.delivery.createdByAccountId;
    if (!isRecipient && !isCreator)
        return { kind: "deny", reason: "WRONG_RECIPIENT", status: 403 };
    if (status === "EXPIRED")
        return { kind: "deny", reason: "EXPIRED", status: 409 };
    if (status === "REVOKED")
        return { kind: "deny", reason: "REVOKED", status: 409 };
    if (status === "COMPLETED")
        return { kind: "deny", reason: "COMPLETED", status: 409 };
    if (!input.delivery.targetAccountActive)
        return { kind: "deny", reason: "TARGET_INACTIVE", status: 409 };
    if (input.delivery.passwordVersion !== input.delivery.currentPasswordVersion)
        return { kind: "deny", reason: "PASSWORD_ROTATED", status: 409 };
    if (input.delivery.status === "DISCLOSING") {
        if (input.delivery.claimedSessionId !== input.requestingSessionId)
            return { kind: "deny", reason: "HELD_BY_OTHER_SESSION", status: 409 };
        if (input.delivery.retryCount >= maxRetries)
            return { kind: "deny", reason: "RETRY_LIMIT", status: 409 };
        return {
            kind: "retry",
            // Deadline tidak pernah diperpanjang oleh retry.
            deadline: input.delivery.disclosureExpiresAt ?? input.delivery.expiresAt,
            retriesRemaining: maxRetries - input.delivery.retryCount,
        };
    }
    const requested = new Date(input.now.getTime() + input.disclosureTtlSeconds * 1000);
    return {
        kind: "open",
        deadline: input.delivery.expiresAt < requested ? input.delivery.expiresAt : requested,
    };
};
exports.decideDisclosure = decideDisclosure;
/** Deadline penutupan hanya boleh dipersempit, tidak pernah diperlebar. */
const clampDeadline = (candidate, hardLimit) => candidate < hardLimit ? candidate : hardLimit;
exports.clampDeadline = clampDeadline;
/**
 * Apakah password baru secara efektif sama dengan yang lama? Perbandingan
 * sebenarnya memakai `bcrypt.compare`; helper ini hanya menegaskan bahwa
 * kesamaan string bukan satu-satunya pemeriksaan yang diperlukan.
 */
const isTriviallyUnchanged = (currentPassword, newPassword) => currentPassword === newPassword;
exports.isTriviallyUnchanged = isTriviallyUnchanged;
/**
 * bcrypt memotong input setelah 72 byte, sehingga dua password dapat "sama"
 * secara efektif. Fungsi ini menyatakan apakah dua nilai dapat dibedakan
 * setelah aturan pemotongan diterapkan.
 */
const collapseForBcrypt = (password) => Buffer.from(password, "utf8").subarray(0, 72);
exports.collapseForBcrypt = collapseForBcrypt;
const passwordsCollapseToSameHash = (a, b) => (0, exports.collapseForBcrypt)(a).equals((0, exports.collapseForBcrypt)(b));
exports.passwordsCollapseToSameHash = passwordsCollapseToSameHash;
