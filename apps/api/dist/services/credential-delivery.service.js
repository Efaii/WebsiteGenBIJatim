"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.constantTimeEqual = exports.latestDeliveryStatusByTarget = exports.findDeliveryForRecipient = exports.finishCredentialDisclosure = exports.readDisclosedCredential = exports.openCredentialDisclosure = exports.expireStaleDeliveries = exports.revokeDeliveriesForRecipient = exports.revokeDeliveriesForTarget = exports.eraseDeliveryMaterial = exports.createCredentialDelivery = exports.effectiveDeliveryMetadata = exports.deliveryStatusOf = exports.toDeliveryMetadata = exports.requireCredentialDeliveryConfig = exports.hashRequestFingerprint = exports.hashOperationKey = exports.generateTemporaryPassword = exports.MAX_SAME_SESSION_DISCLOSURES = void 0;
exports.throwDisclosureDenial = throwDisclosureDenial;
const node_crypto_1 = require("node:crypto");
const api_error_1 = require("../lib/api-error");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
const credential_delivery_1 = require("../domain/credential-delivery");
Object.defineProperty(exports, "MAX_SAME_SESSION_DISCLOSURES", { enumerable: true, get: function () { return credential_delivery_1.MAX_SAME_SESSION_DISCLOSURES; } });
const NONCE_BYTES = 12;
/** Rahasia sementara: 24 byte acak kriptografis, tanpa karakter ambigu ASCII. */
const generateTemporaryPassword = () => (0, node_crypto_1.randomBytes)(24).toString("base64url");
exports.generateTemporaryPassword = generateTemporaryPassword;
/** Satu arah untuk kunci operasi idempoten; kunci mentah tidak pernah disimpan. */
const hashOperationKey = (operationKey) => (0, node_crypto_1.createHash)("sha256").update(operationKey).digest("hex");
exports.hashOperationKey = hashOperationKey;
const hashRequestFingerprint = (parts) => (0, node_crypto_1.createHash)("sha256")
    .update(parts.map((part) => part ?? "").join("\u0000"))
    .digest("hex");
exports.hashRequestFingerprint = hashRequestFingerprint;
const credentialDeliveryError = (error) => {
    if (error instanceof credential_delivery_config_1.CredentialDeliveryConfigError) {
        const mapped = (0, credential_delivery_config_1.credentialDeliveryConfigApiError)(error);
        throw new api_error_1.ApiError(mapped.code, mapped.message, mapped.status);
    }
    throw error;
};
const requireCredentialDeliveryConfig = (env = process.env) => {
    try {
        return (0, credential_delivery_config_1.loadCredentialDeliveryConfig)(env);
    }
    catch (error) {
        return credentialDeliveryError(error);
    }
};
exports.requireCredentialDeliveryConfig = requireCredentialDeliveryConfig;
/**
 * AAD mengikat ciphertext ke identitas delivery-nya, sehingga memindahkan
 * ciphertext antar baris (atau ke penerima lain) selalu gagal dekripsi.
 */
const buildAdditionalData = (input) => Buffer.from([
    "genbi-credential-delivery",
    input.keyVersion,
    input.id,
    input.purpose,
    input.targetAccountId,
    input.recipientAccountId,
    String(input.passwordVersion),
].join("\u0000"), "utf8");
const sealCredential = (config, delivery, secret) => {
    const nonce = (0, node_crypto_1.randomBytes)(NONCE_BYTES);
    const cipher = (0, node_crypto_1.createCipheriv)("aes-256-gcm", config.key, nonce);
    cipher.setAAD(buildAdditionalData({ ...delivery, keyVersion: config.keyVersion }));
    const payload = Buffer.concat([
        cipher.update(secret, "utf8"),
        cipher.final(),
    ]);
    return {
        encryptedPayload: payload.toString("base64"),
        encryptionNonce: nonce.toString("base64"),
        encryptionTag: cipher.getAuthTag().toString("base64"),
    };
};
const openSealedCredential = (config, delivery) => {
    if (delivery.keyVersion !== config.keyVersion)
        throw new Error("Credential delivery was sealed with a different key version.");
    const decipher = (0, node_crypto_1.createDecipheriv)("aes-256-gcm", config.key, Buffer.from(delivery.encryptionNonce, "base64"));
    decipher.setAAD(buildAdditionalData(delivery));
    decipher.setAuthTag(Buffer.from(delivery.encryptionTag, "base64"));
    return Buffer.concat([
        decipher.update(Buffer.from(delivery.encryptedPayload, "base64")),
        decipher.final(),
    ]).toString("utf8");
};
const toDeliveryMetadata = (delivery) => ({
    id: delivery.id,
    purpose: delivery.purpose,
    status: delivery.status,
    targetAccountId: delivery.targetAccountId,
    recipientAccountId: delivery.recipientAccountId,
    createdByAccountId: delivery.createdByAccountId,
    passwordVersion: delivery.passwordVersion,
    expiresAt: delivery.expiresAt,
    disclosureExpiresAt: delivery.disclosureExpiresAt,
    retryCount: delivery.retryCount,
    claimedAt: delivery.claimedAt,
    completedAt: delivery.completedAt,
    expiredAt: delivery.expiredAt,
    revokedAt: delivery.revokedAt,
    createdAt: delivery.createdAt,
    humanReceiptConfirmed: false,
});
exports.toDeliveryMetadata = toDeliveryMetadata;
const addSeconds = (from, seconds) => new Date(from.getTime() + seconds * 1000);
/**
 * Status efektif baris delivery. Kebijakannya ada di
 * `domain/credential-delivery` supaya dapat diuji tanpa database.
 */
const deliveryStatusOf = (delivery, now = new Date()) => (0, credential_delivery_1.effectiveDeliveryStatus)({
    status: delivery.status,
    expiresAt: delivery.expiresAt,
    disclosureExpiresAt: delivery.disclosureExpiresAt,
}, now);
exports.deliveryStatusOf = deliveryStatusOf;
/**
 * Metadata kredensial dengan status EFEKTIF menurut waktu, bukan kolom
 * tersimpan.
 *
 * Kolom `status` hanya berubah ketika ada penulisan (reset, disable, penutupan
 * sesi, pembersihan oportunistik). Sebuah delivery yang sudah lewat
 * `expiresAt`/`disclosureExpiresAt` tetap terbaca `AVAILABLE`/`DISCLOSING`
 * sampai ada penulisan berikutnya — dan pembacaan itu yang membuat UI
 * menawarkan membuka kredensial yang sebenarnya sudah kedaluwarsa (defect B5).
 * Semua permukaan BACA memakai fungsi ini supaya "ditawarkan untuk dibuka"
 * selalu berarti "masih berlaku sekarang". Penulisan tetap memakai aturan
 * terkunci di `openCredentialDisclosure`/`finishCredentialDisclosure`.
 */
const effectiveDeliveryMetadata = (delivery, now = new Date()) => ({
    ...(0, exports.toDeliveryMetadata)(delivery),
    status: (0, exports.deliveryStatusOf)(delivery, now),
});
exports.effectiveDeliveryMetadata = effectiveDeliveryMetadata;
/**
 * Buat satu delivery terenkripsi. Wajib dipanggil di dalam transaksi kanonik
 * yang juga menulis akun/password, sehingga kegagalan enkripsi tidak pernah
 * meninggalkan akun tanpa kredensial yang bisa diserahkan.
 */
const createCredentialDelivery = async (db, input, env = process.env) => {
    const config = (0, exports.requireCredentialDeliveryConfig)(env);
    const id = (0, node_crypto_1.randomUUID)();
    const sealed = sealCredential(config, {
        id,
        purpose: input.purpose,
        targetAccountId: input.targetAccountId,
        recipientAccountId: input.recipientAccountId,
        passwordVersion: input.passwordVersion,
    }, input.temporaryPassword);
    const now = new Date();
    return db.credentialDelivery.create({
        data: {
            id,
            purpose: input.purpose,
            status: "AVAILABLE",
            targetAccountId: input.targetAccountId,
            recipientAccountId: input.recipientAccountId,
            createdByAccountId: input.createdByAccountId,
            passwordVersion: input.passwordVersion,
            keyVersion: config.keyVersion,
            expiresAt: addSeconds(now, config.availabilityTtlSeconds),
            ...sealed,
        },
    });
};
exports.createCredentialDelivery = createCredentialDelivery;
/**
 * Hapus material terenkripsi sambil mempertahankan metadata keputusan/audit.
 * Dipakai reset, ganti password, disable, expiry, dan penyelesaian sesi.
 */
const eraseDeliveryMaterial = async (db, where, terminal) => {
    const now = new Date();
    const result = await db.credentialDelivery.updateMany({
        where: { ...where, status: { in: ["AVAILABLE", "DISCLOSING"] } },
        data: {
            status: terminal,
            encryptedPayload: null,
            encryptionNonce: null,
            encryptionTag: null,
            claimedSessionId: null,
            disclosureExpiresAt: null,
            completedAt: terminal === "COMPLETED" ? now : null,
            expiredAt: terminal === "EXPIRED" ? now : null,
            revokedAt: terminal === "REVOKED" ? now : null,
        },
    });
    return result.count;
};
exports.eraseDeliveryMaterial = eraseDeliveryMaterial;
/** Semua delivery target dicabut saat password target berubah atau akun mati. */
const revokeDeliveriesForTarget = (db, targetAccountId) => (0, exports.eraseDeliveryMaterial)(db, { targetAccountId }, "REVOKED");
exports.revokeDeliveriesForTarget = revokeDeliveriesForTarget;
/** Disable juga mencabut kelayakan penerima, bukan hanya target delivery. */
const revokeDeliveriesForRecipient = (db, recipientAccountId) => (0, exports.eraseDeliveryMaterial)(db, { recipientAccountId }, "REVOKED");
exports.revokeDeliveriesForRecipient = revokeDeliveriesForRecipient;
/** Pembersihan oportunistik material kedaluwarsa; tidak mengubah metadata lain. */
const expireStaleDeliveries = async (db, now = new Date()) => {
    const result = await db.credentialDelivery.updateMany({
        where: {
            status: { in: ["AVAILABLE", "DISCLOSING"] },
            OR: [
                { expiresAt: { lte: now } },
                { status: "DISCLOSING", disclosureExpiresAt: { lte: now } },
            ],
        },
        data: {
            status: "EXPIRED",
            encryptedPayload: null,
            encryptionNonce: null,
            encryptionTag: null,
            claimedSessionId: null,
            disclosureExpiresAt: null,
            expiredAt: now,
        },
    });
    return result.count;
};
exports.expireStaleDeliveries = expireStaleDeliveries;
const lockDelivery = async (db, deliveryId) => {
    // Kunci baris FOR UPDATE: hanya satu penampilan/penutupan yang boleh menang.
    const rows = await db.$queryRaw `
    SELECT * FROM CredentialDelivery WHERE id = ${deliveryId} FOR UPDATE
  `;
    const delivery = rows[0];
    if (!delivery)
        throw new api_error_1.ApiError("NOT_FOUND", "Kredensial tidak ditemukan.", 404);
    return delivery;
};
const recoveryGuidance = "Gunakan tombol reset kredensial untuk membuat password sementara baru. Password lama tidak dapat ditampilkan lagi.";
/**
 * Ubah penolakan menjadi galat HTTP. Dipanggil SETELAH transaksi penampilan
 * selesai, bukan di dalamnya.
 *
 * Ditulis sebagai deklarasi `function`, bukan arrow const: hanya deklarasi
 * fungsi yang membuat TypeScript menyempitkan tipe setelah pemanggilan ini,
 * sehingga pemanggil tahu cabang "ditolak" sudah berakhir.
 */
function throwDisclosureDenial(reason, status, message) {
    const resolved = message ??
        (reason === "MATERIAL_UNREADABLE"
            ? "Kredensial sementara tidak dapat dibuka kembali dengan konfigurasi kunci saat ini."
            : (DISCLOSURE_DENY_MESSAGES[reason] ?? "Kredensial ini tidak dapat ditampilkan."));
    throw new api_error_1.ApiError(reason === "WRONG_RECIPIENT" ? "FORBIDDEN" : "CONFLICT", `${resolved} ${recoveryGuidance}`, status);
}
/**
 * Tolak permintaan penampilan. Dikembalikan (bukan hanya dipanggil) supaya
 * kontrol-alur TypeScript tahu cabang ini tidak pernah jatuh ke bawah.
 *
 * Hanya dipakai untuk penolakan yang TIDAK mendahului penghapusan material di
 * dalam transaksi; jalur yang menghapus material mengembalikan hasil dan
 * dilempar oleh pemanggil lewat `throwDisclosureDenial`.
 */
/**
 * Buka satu sesi penampilan. Klaim atomik AVAILABLE -> DISCLOSING yang terikat
 * ke `sessionId`; penerima yang sama pada sesi berbeda tidak dapat mengklaim
 * ulang setelah DISCLOSING.
 *
 * Keputusan izin/tolak dihitung `decideDisclosure` (domain murni); fungsi ini
 * hanya menjalankan efek sampingnya di dalam transaksi terkunci.
 */
const openCredentialDisclosure = async (db, input, env = process.env) => {
    const config = (0, exports.requireCredentialDeliveryConfig)(env);
    const now = new Date();
    const locked = await lockDelivery(db, input.deliveryId);
    const target = await db.cmsAccount.findUnique({
        where: { id: locked.targetAccountId },
        select: { passwordVersion: true, status: true },
    });
    const decision = (0, credential_delivery_1.decideDisclosure)({
        delivery: {
            status: locked.status,
            expiresAt: locked.expiresAt,
            disclosureExpiresAt: locked.disclosureExpiresAt,
            claimedSessionId: locked.claimedSessionId,
            retryCount: locked.retryCount,
            passwordVersion: locked.passwordVersion,
            currentPasswordVersion: target?.passwordVersion ?? -1,
            recipientAccountId: locked.recipientAccountId,
            createdByAccountId: locked.createdByAccountId,
            targetAccountActive: target?.status === "ACTIVE",
        },
        requestingRecipientAccountId: input.recipientAccountId,
        requestingSessionId: input.sessionId,
        now,
        disclosureTtlSeconds: config.disclosureTtlSeconds,
    });
    if (decision.kind === "deny") {
        const terminal = decision.reason === "EXPIRED"
            ? "EXPIRED"
            : decision.reason === "REVOKED" ||
                decision.reason === "TARGET_INACTIVE" ||
                decision.reason === "PASSWORD_ROTATED"
                ? "REVOKED"
                : null;
        if (terminal)
            await (0, exports.eraseDeliveryMaterial)(db, { id: locked.id }, terminal);
        /*
         * DIKEMBALIKAN, bukan dilempar: melempar dari sini membatalkan transaksi
         * pemanggil beserta penghapusan material yang baru saja dijalankan.
         */
        return { kind: "denied", reason: decision.reason, status: decision.status };
    }
    if (decision.kind === "retry") {
        const updated = await db.credentialDelivery.update({
            where: { id: locked.id },
            data: { retryCount: { increment: 1 } },
        });
        return {
            kind: "opened",
            delivery: updated,
            status: "DISCLOSING",
            deadline: updated.disclosureExpiresAt,
            retriesRemaining: credential_delivery_1.MAX_SAME_SESSION_DISCLOSURES - updated.retryCount,
        };
    }
    const claimed = await db.credentialDelivery.update({
        where: { id: locked.id },
        data: {
            status: "DISCLOSING",
            claimedSessionId: input.sessionId,
            claimedAt: now,
            disclosureExpiresAt: decision.deadline,
            retryCount: 0,
        },
    });
    return {
        kind: "opened",
        delivery: claimed,
        status: "DISCLOSING",
        deadline: decision.deadline,
        retriesRemaining: credential_delivery_1.MAX_SAME_SESSION_DISCLOSURES,
    };
};
exports.openCredentialDisclosure = openCredentialDisclosure;
/** Pesan penolakan per alasan; semuanya mengarahkan ke jalur reset. */
const DISCLOSURE_DENY_MESSAGES = {
    WRONG_RECIPIENT: "Kredensial ini bukan milik akun Anda.",
    EXPIRED: "Kredensial sementara ini sudah kedaluwarsa.",
    REVOKED: "Kredensial sementara ini sudah dibatalkan.",
    COMPLETED: "Sesi penampilan kredensial ini sudah ditutup.",
    TARGET_INACTIVE: "Akun tujuan tidak aktif lagi.",
    PASSWORD_ROTATED: "Password akun ini sudah diganti sejak kredensial dibuat.",
    HELD_BY_OTHER_SESSION: "Kredensial ini sedang ditampilkan pada sesi lain. Tutup sesi itu lebih dulu.",
    RETRY_LIMIT: "Batas penampilan ulang pada sesi ini sudah tercapai; kredensial tidak ditampilkan lagi.",
};
/**
 * Dekripsi material untuk delivery yang sudah diklaim. Kegagalan dekripsi
 * (kunci berganti/rusak) mencabut delivery dan mengarahkan ke reset — tidak
 * pernah menebak atau membuat ulang password.
 */
const readDisclosedCredential = async (db, delivery, env = process.env) => {
    const config = (0, exports.requireCredentialDeliveryConfig)(env);
    const { encryptedPayload, encryptionNonce, encryptionTag } = delivery;
    /*
     * Kegagalan di sini MENGEMBALIKAN penolakan, bukan melempar: penghapusan
     * material di bawah harus bertahan, dan lemparan akan membatalkan transaksi
     * pemanggil beserta penghapusan itu.
     */
    if (!encryptedPayload || !encryptionNonce || !encryptionTag) {
        await (0, exports.eraseDeliveryMaterial)(db, { id: delivery.id }, "REVOKED");
        return {
            kind: "denied",
            reason: "MATERIAL_UNREADABLE",
            status: 409,
            message: "Material kredensial sudah dihapus.",
        };
    }
    try {
        return {
            kind: "opened",
            temporaryPassword: openSealedCredential(config, {
                id: delivery.id,
                purpose: delivery.purpose,
                targetAccountId: delivery.targetAccountId,
                recipientAccountId: delivery.recipientAccountId,
                passwordVersion: delivery.passwordVersion,
                keyVersion: delivery.keyVersion,
                encryptedPayload,
                encryptionNonce,
                encryptionTag,
            }),
        };
    }
    catch {
        await (0, exports.eraseDeliveryMaterial)(db, { id: delivery.id }, "REVOKED");
        return { kind: "denied", reason: "MATERIAL_UNREADABLE", status: 409 };
    }
};
exports.readDisclosedCredential = readDisclosedCredential;
/**
 * Tutup sesi penampilan secara eksplisit: COMPLETED + hapus material.
 * Idempoten — penutupan ulang tidak mengubah apa pun dan tidak pernah
 * "memulihkan" kredensial yang sudah ditutup.
 */
const finishCredentialDisclosure = async (db, input) => {
    const now = new Date();
    const locked = await lockDelivery(db, input.deliveryId);
    /*
     * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
     * (Admin penyetuju). Memeriksa penerima saja membuat Admin yang membuka sesi
     * penampilan tidak dapat menutupnya kembali.
     */
    if (locked.recipientAccountId !== input.recipientAccountId &&
        locked.createdByAccountId !== input.recipientAccountId)
        throw new api_error_1.ApiError("FORBIDDEN", "Kredensial ini bukan milik akun Anda.", 403);
    if (locked.status === "COMPLETED")
        return (0, exports.toDeliveryMetadata)(locked);
    if (locked.status === "DISCLOSING" && locked.claimedSessionId && locked.claimedSessionId !== input.sessionId)
        throw new api_error_1.ApiError("CONFLICT", "Sesi penampilan ini dipegang sesi lain; tidak ada yang ditutup.", 409);
    const current = (0, exports.deliveryStatusOf)(locked, now);
    if (current === "DISCLOSING") {
        // Sesi ditutup oleh admin: COMPLETED dan material dihapus.
        await (0, exports.eraseDeliveryMaterial)(db, { id: locked.id }, "COMPLETED");
    }
    else {
        /*
         * Menutup delivery yang tidak sedang ditampilkan (AVAILABLE belum pernah
         * dibuka, atau sudah lewat waktu) tidak pernah menjadi COMPLETED: tidak ada
         * penampilan untuk diselesaikan. Materialnya tetap dihapus supaya tidak ada
         * sisa terenkripsi.
         */
        const terminal = current === "EXPIRED" ? "EXPIRED" : "REVOKED";
        await (0, exports.eraseDeliveryMaterial)(db, { id: locked.id }, terminal);
    }
    const after = await db.credentialDelivery.findUniqueOrThrow({ where: { id: locked.id } });
    return (0, exports.toDeliveryMetadata)(after);
};
exports.finishCredentialDisclosure = finishCredentialDisclosure;
/**
 * Delivery yang boleh ditutup/dibaca oleh akun ini.
 *
 * Dua pihak sah: penerima delivery (Sekretaris umum pengaju) dan pembuatnya
 * (Admin penyetuju). Memfilter hanya dengan `recipientAccountId` membuat Admin
 * yang membuka sesi penampilan tidak dapat menutupnya kembali.
 */
const findDeliveryForRecipient = async (db, deliveryId, accountId) => db.credentialDelivery.findFirst({
    where: {
        id: deliveryId,
        OR: [{ recipientAccountId: accountId }, { createdByAccountId: accountId }],
    },
});
exports.findDeliveryForRecipient = findDeliveryForRecipient;
/**
 * Status delivery terbaru untuk sekumpulan akun target, dipakai halaman akun
 * untuk membedakan "kredensial tersedia" dari "sudah selesai" dan "wajib ganti
 * password". Tidak pernah memuat ciphertext.
 *
 * Status yang dikembalikan adalah status EFEKTIF menurut waktu, sehingga baris
 * yang sudah lewat batas tidak pernah ditawarkan untuk dibuka (B5).
 *
 * Pemanggil dapat mengirim klien biasa maupun `tx`; hanya delegate
 * `credentialDelivery` yang dibutuhkan.
 */
const latestDeliveryStatusByTarget = async (db, targetAccountIds, now = new Date()) => {
    if (targetAccountIds.length === 0)
        return new Map();
    const rows = await db.credentialDelivery.findMany({
        where: { targetAccountId: { in: targetAccountIds } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const map = new Map();
    for (const row of rows)
        if (!map.has(row.targetAccountId))
            map.set(row.targetAccountId, (0, exports.effectiveDeliveryMetadata)(row, now));
    return map;
};
exports.latestDeliveryStatusByTarget = latestDeliveryStatusByTarget;
/** Bentuk aman untuk perbandingan kunci pada pengujian rotasi. */
const constantTimeEqual = (a, b) => {
    const left = Buffer.from(a, "utf8");
    const right = Buffer.from(b, "utf8");
    return left.length === right.length && (0, node_crypto_1.timingSafeEqual)(left, right);
};
exports.constantTimeEqual = constantTimeEqual;
