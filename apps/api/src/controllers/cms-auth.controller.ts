import { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import {
  createCmsSession,
  revokeCmsSession,
} from "../services/cms-session.service";
import {
  changeOwnPassword,
  verifyLoginCredentials,
} from "../services/cms-account-provisioning.service";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import { setPrivateNoStore } from "../middlewares/private-no-store.middleware";
import { isAllowedMutationOrigin } from "../middlewares/cms-sensitive-mutation.middleware";

/*
 * Cookie sesi dipakai bersama oleh API dan aplikasi web (halaman `/admin/*`
 * diverifikasi di sisi server web), jadi path-nya `/` — bukan `/api/v1` —
 * supaya browser ikut mengirimkannya saat memuat halaman, bukan hanya saat
 * memanggil API. Cookie tetap httpOnly sehingga JavaScript tidak bisa
 * membacanya.
 */
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

export const loginCms = async (req: Request, res: Response) => {
  // Kesalahan autentikasi juga `private, no-store`.
  setPrivateNoStore(res);
  assertTrustedMutationOrigin(req);
  const username =
    typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = text(req.body?.password);
  if (!username || !password)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Username and password are required.",
      400,
    );

  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true, password: true, cmsAccount: { select: { id: true } } },
  });
  // Pesan seragam: tidak membocorkan apakah username ada, akun nonaktif, atau
  // password salah.
  const invalid = () =>
    new ApiError("UNAUTHENTICATED", "Invalid credentials.", 401);
  if (!user?.cmsAccount) throw invalid();

  /*
   * Verifikasi di bawah kunci akun: hash password, versi password, dan status
   * ACTIVE divalidasi ulang setelah bcrypt, sehingga password sementara yang
   * baru saja direset/dinonaktifkan tidak menghasilkan sesi yang masih hidup.
   */
  const verified = await verifyLoginCredentials(user.cmsAccount.id, password);
  if (!verified.ok) throw invalid();

  const session = await createCmsSession(verified.cmsAccountId);
  res.cookie("genbi_cms_session", session.token, {
    ...cookieOptions,
    expires: session.expiresAt,
  });
  return sendSuccess(res, {
    accountId: verified.cmsAccountId,
    role: verified.role,
    mustChangePassword: verified.mustChangePassword,
  });
};

export const logoutCms = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const token = req.cookies?.genbi_cms_session as string | undefined;
  if (token) await revokeCmsSession(token);
  res.clearCookie("genbi_cms_session", cookieOptions);
  return sendSuccess(res, null);
};

/*
 * Ganti password mandiri untuk akun yang sedang masuk. Dipakai alur wajib
 * ganti password saat login pertama akun operator; sesudah berhasil akun
 * dapat memakai area admin seperti biasa.
 *
 * Seluruh perubahan — hash, mustChangePassword, passwordChangedAt,
 * passwordVersion, pencabutan sesi lain, pencabutan material delivery, dan
 * audit — terjadi di dalam satu transaksi layanan. Sesi yang sedang dipakai
 * dipertahankan agar akun Admin tunggal tidak terkunci dari sesinya sendiri
 * saat mengganti passwordnya; sesi lain dicabut.
 */
/**
 * Guard perubahan kredensial sendiri. Router auth bukan milik tiket ini,
 * sehingga proteksi dipasang di controller agar tetap berlaku untuk
 * `/api/v1/auth/change-password`. `Origin` yang tidak ada tetap diterima.
 */
const assertTrustedMutationOrigin = (req: Request) => {
  if (!isAllowedMutationOrigin(req.headers.origin))
    throw new ApiError(
      "FORBIDDEN",
      "Permintaan dari origin yang tidak dikenal ditolak.",
      403,
    );
};

export const changeCmsPassword = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  assertTrustedMutationOrigin(req);
  const currentPassword = text(req.body?.currentPassword);
  const newPassword = text(req.body?.newPassword);
  if (!currentPassword || !newPassword)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Password lama dan password baru wajib diisi.",
      400,
      {
        currentPassword: currentPassword ? [] : ["REQUIRED"],
        newPassword: newPassword ? [] : ["REQUIRED"],
      },
    );

  const session = req.cmsSession!;
  const result = await changeOwnPassword({
    cmsAccountId: session.cmsAccount.id,
    currentSessionId: session.id,
    currentPassword,
    newPassword,
  });

  return sendSuccess(res, {
    mustChangePassword: false,
    passwordVersion: result.passwordVersion,
    otherSessionsRevoked: result.revokedSessions,
  });
};

/*
 * Dipakai aplikasi web untuk memverifikasi sesi yang sedang aktif dan
 * memutuskan apakah halaman CMS boleh dirender (hanya `ADMIN_GLOBAL`).
 *
 * Tidak pernah mengembalikan token/hash sesi maupun isi kredensial.
 */
export const currentCms = async (req: CmsRequest, res: Response) => {
  setPrivateNoStore(res);
  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0] ?? null;
  const commissariat = assignment?.commissariatId
    ? await prisma.commissariat.findUnique({
        where: { id: assignment.commissariatId },
        select: { name: true },
      })
    : null;
  const period = assignment?.periodId
    ? await prisma.period.findUnique({
        where: { id: assignment.periodId },
        select: { label: true, lifecycleStatus: true },
      })
    : null;
  const division = assignment?.divisionId
    ? await prisma.division.findUnique({
        where: { id: assignment.divisionId },
        select: { name: true },
      })
    : null;
  return sendSuccess(res, {
    accountId: account.id,
    username: account.user.username,
    displayName: account.user.name ?? null,
    role: account.role,
    mustChangePassword: account.mustChangePassword,
    passwordChangedAt: account.passwordChangedAt,
    commissariatName: commissariat?.name ?? null,
    periodLabel: period?.label ?? null,
    periodLifecycleStatus: period?.lifecycleStatus ?? null,
    divisionName: division?.name ?? null,
  });
};
