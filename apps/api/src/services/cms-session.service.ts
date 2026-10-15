import { createHash, randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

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

/**
 * `Prisma.TransactionClient` menerima `PrismaClient` juga (klien biasa adalah
 * `Omit<PrismaClient, …>` tanpa metode transaksi), sehingga layanan dapat
 * dipanggil baik di dalam maupun di luar transaksi tanpa union type.
 */
export type SessionDatabase = Prisma.TransactionClient;

const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const createCmsSession = async (
  cmsAccountId: string,
  db: SessionDatabase = prisma,
) => {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const session = await db.cmsSession.create({
    data: { cmsAccountId, tokenHash: hashToken(token), expiresAt },
    select: { id: true },
  });
  return { token, expiresAt, sessionId: session.id };
};

export const getCmsSession = async (token: string) => {
  const session = await prisma.cmsSession.findUnique({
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
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.cmsAccount.status !== "ACTIVE"
  )
    return null;
  return session;
};

export const revokeCmsSession = async (token: string) => {
  await prisma.cmsSession.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

/** Cabut semua sesi aktif satu akun; dipakai reset/disable/ganti password. */
export const revokeCmsSessionsForAccount = async (
  cmsAccountId: string,
  db: SessionDatabase = prisma,
  exceptSessionId?: string,
): Promise<number> => {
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
