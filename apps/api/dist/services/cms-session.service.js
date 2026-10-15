"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.revokeCmsSessionsForAccount = exports.revokeCmsSession = exports.getCmsSession = exports.createCmsSession = void 0;
const crypto_1 = require("crypto");
const prisma_1 = require("../lib/prisma");
/*
 * Sesi CMS berbasis cookie httpOnly.
 *
 * `getCmsSession` selalu memvalidasi status akun pada pembacaan, sehingga akun
 * yang dinonaktifkan atau direset tidak dapat melanjutkan sesi yang sudah
 * terbuka. `createCmsSession` menerima `tx` opsional supaya pemanggil dapat
 * membuat sesi di dalam transaksi yang sudah memvalidasi ulang hash password,
 * versi password, dan status ACTIVE di bawah kunci akun — lihat
 * `verifyLoginCredentials` di `cms-account-provisioning.service`.
 */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const hashToken = (token) => (0, crypto_1.createHash)("sha256").update(token).digest("hex");
const createCmsSession = async (cmsAccountId, db = prisma_1.prisma) => {
    const token = (0, crypto_1.randomBytes)(32).toString("hex");
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    const session = await db.cmsSession.create({
        data: { cmsAccountId, tokenHash: hashToken(token), expiresAt },
        select: { id: true },
    });
    return { token, expiresAt, sessionId: session.id };
};
exports.createCmsSession = createCmsSession;
const getCmsSession = async (token) => {
    const session = await prisma_1.prisma.cmsSession.findUnique({
        where: { tokenHash: hashToken(token) },
        include: {
            cmsAccount: {
                include: {
                    assignments: { where: { active: true } },
                    user: { select: { username: true, name: true } },
                },
            },
        },
    });
    if (!session ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        session.cmsAccount.status !== "ACTIVE")
        return null;
    return session;
};
exports.getCmsSession = getCmsSession;
const revokeCmsSession = async (token) => {
    await prisma_1.prisma.cmsSession.updateMany({
        where: { tokenHash: hashToken(token), revokedAt: null },
        data: { revokedAt: new Date() },
    });
};
exports.revokeCmsSession = revokeCmsSession;
/** Cabut semua sesi aktif satu akun; dipakai reset/disable/ganti password. */
const revokeCmsSessionsForAccount = async (cmsAccountId, db = prisma_1.prisma, exceptSessionId) => {
    const result = await db.cmsSession.updateMany({
        where: {
            cmsAccountId,
            revokedAt: null,
            ...(exceptSessionId ? { NOT: { id: exceptSessionId } } : {}),
        },
        data: { revokedAt: new Date() },
    });
    return result.count;
};
exports.revokeCmsSessionsForAccount = revokeCmsSessionsForAccount;
