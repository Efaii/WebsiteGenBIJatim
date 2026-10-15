"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.currentCms = exports.changeCmsPassword = exports.logoutCms = exports.loginCms = void 0;
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const cms_session_service_1 = require("../services/cms-session.service");
const cms_account_provisioning_service_1 = require("../services/cms-account-provisioning.service");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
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
    sameSite: "lax",
    path: "/",
};
const text = (value) => typeof value === "string" ? value : "";
const loginCms = async (req, res) => {
    // Kesalahan autentikasi juga `private, no-store`.
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    assertTrustedMutationOrigin(req);
    const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
    const password = text(req.body?.password);
    if (!username || !password)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Username and password are required.", 400);
    const user = await prisma_1.prisma.user.findUnique({
        where: { username },
        select: { id: true, password: true, cmsAccount: { select: { id: true } } },
    });
    // Pesan seragam: tidak membocorkan apakah username ada, akun nonaktif, atau
    // password salah.
    const invalid = () => new api_error_1.ApiError("UNAUTHENTICATED", "Invalid credentials.", 401);
    if (!user?.cmsAccount)
        throw invalid();
    /*
     * Verifikasi di bawah kunci akun: hash password, versi password, dan status
     * ACTIVE divalidasi ulang setelah bcrypt, sehingga password sementara yang
     * baru saja direset/dinonaktifkan tidak menghasilkan sesi yang masih hidup.
     */
    const verified = await (0, cms_account_provisioning_service_1.verifyLoginCredentials)(user.cmsAccount.id, password);
    if (!verified.ok)
        throw invalid();
    const session = await (0, cms_session_service_1.createCmsSession)(verified.cmsAccountId);
    res.cookie("genbi_cms_session", session.token, {
        ...cookieOptions,
        expires: session.expiresAt,
    });
    return (0, request_context_middleware_1.sendSuccess)(res, {
        accountId: verified.cmsAccountId,
        role: verified.role,
        mustChangePassword: verified.mustChangePassword,
    });
};
exports.loginCms = loginCms;
const logoutCms = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const token = req.cookies?.genbi_cms_session;
    if (token)
        await (0, cms_session_service_1.revokeCmsSession)(token);
    res.clearCookie("genbi_cms_session", cookieOptions);
    return (0, request_context_middleware_1.sendSuccess)(res, null);
};
exports.logoutCms = logoutCms;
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
const assertTrustedMutationOrigin = (req) => {
    if (!(0, cms_sensitive_mutation_middleware_1.isAllowedMutationOrigin)(req.headers.origin))
        throw new api_error_1.ApiError("FORBIDDEN", "Permintaan dari origin yang tidak dikenal ditolak.", 403);
};
const changeCmsPassword = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    assertTrustedMutationOrigin(req);
    const currentPassword = text(req.body?.currentPassword);
    const newPassword = text(req.body?.newPassword);
    if (!currentPassword || !newPassword)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Password lama dan password baru wajib diisi.", 400, {
            currentPassword: currentPassword ? [] : ["REQUIRED"],
            newPassword: newPassword ? [] : ["REQUIRED"],
        });
    const session = req.cmsSession;
    const result = await (0, cms_account_provisioning_service_1.changeOwnPassword)({
        cmsAccountId: session.cmsAccount.id,
        currentSessionId: session.id,
        currentPassword,
        newPassword,
    });
    return (0, request_context_middleware_1.sendSuccess)(res, {
        mustChangePassword: false,
        passwordVersion: result.passwordVersion,
        otherSessionsRevoked: result.revokedSessions,
    });
};
exports.changeCmsPassword = changeCmsPassword;
/*
 * Dipakai aplikasi web untuk memverifikasi sesi yang sedang aktif dan
 * memutuskan apakah halaman CMS boleh dirender (hanya `ADMIN_GLOBAL`).
 *
 * Tidak pernah mengembalikan token/hash sesi maupun isi kredensial.
 */
const currentCms = async (req, res) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    const account = req.cmsSession.cmsAccount;
    const assignment = account.assignments[0] ?? null;
    const commissariat = assignment?.commissariatId
        ? await prisma_1.prisma.commissariat.findUnique({
            where: { id: assignment.commissariatId },
            select: { name: true },
        })
        : null;
    const period = assignment?.periodId
        ? await prisma_1.prisma.period.findUnique({
            where: { id: assignment.periodId },
            select: { label: true, lifecycleStatus: true },
        })
        : null;
    const division = assignment?.divisionId
        ? await prisma_1.prisma.division.findUnique({
            where: { id: assignment.divisionId },
            select: { name: true },
        })
        : null;
    return (0, request_context_middleware_1.sendSuccess)(res, {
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
exports.currentCms = currentCms;
