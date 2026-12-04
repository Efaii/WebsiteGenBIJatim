"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute koreksi Admin Global pada Periode TERTUTUP (T14 / #128).
 *
 * Prefix sengaja terpisah dari alur review biasa: koreksi hanya terbuka untuk
 * Admin Global, hanya berlaku pada Periode yang sudah ditutup, dan wajib
 * menyertakan alasan tercatat. Router ini memasang guard Origin/JSON dan
 * `private, no-store` sendiri karena prefix-nya tidak tercakup pencocokan
 * literal `cmsSensitiveMutationGuard`.
 */ const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const admin_correction_controller_1 = require("../controllers/admin-correction.controller");
const credential_reset_controller_1 = require("../controllers/credential-reset.controller");
/*
 * Rute koreksi Admin Global pada periode tertutup (T14 / issue #128).
 *
 * Dipasang pada `/api/v1/cms-admin-corrections` — prefix yang SENGAJA berbeda
 * dari seluruh jalur review biasa. Koreksi hanya terbuka untuk Admin Global dan
 * hanya untuk Periode yang sudah DITUTUP; menaruhnya di prefix yang sama dengan
 * alur review akan menyamarkan perbedaan itu, dan menyamarkan justru yang paling
 * berbahaya di sini.
 *
 * Karena `requiresSensitiveMutationGuard` T04 mencocokkan prefix secara literal
 * (`/api/v1/cms-accounts`, `/api/v1/cms-credentials`, dan dua rute auth), prefix
 * ini TIDAK tercakup. Guard Origin/JSON karena itu dipasang EKSPLISIT di level
 * router, sama seperti router pengajuan akun (T05) dan permintaan reset (T06),
 * dan seluruh respons — termasuk galat — memakai `private, no-store`.
 *
 * HANYA SATU PERAN yang punya jalur ini. Tidak ada endpoint "koreksi" untuk
 * sekretaris, sehingga "sekretaris tidak dapat memulai koreksi" adalah fakta
 * yang dapat diperiksa pada routing, bukan janji pada UI.
 */
/** Menolak field rahasia pada body sebelum handler menyentuh domain. */
const noClientSecrets = (req, _res, next) => {
    try {
        (0, credential_reset_controller_1.rejectClientSecrets)(req.body);
        next();
    }
    catch (error) {
        next(error);
    }
};
/** Admin Global saja; koreksi tidak pernah tersedia untuk peran lain. */
const adminOnly = [cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL)];
const router = (0, express_1.Router)();
router.use(cms_sensitive_mutation_middleware_1.cmsSensitiveMutationGuard);
// Seluruh respons router ini memuat keputusan historis; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    next();
});
/** Riwayat koreksi satu scope; dibatasi Komisariat–Periode pada query. */
router.get("/", ...adminOnly, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.listCorrections));
/** Mulai koreksi: menulis jejak, BELUM mengubah data. */
router.post("/", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.startCorrection));
/*
 * Data yang boleh dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * WAJIB didaftarkan SEBELUM `/:id`, kalau tidak "periods" akan tertangkap
 * sebagai id koreksi dan permintaan ini selalu berakhir 404.
 */
router.get("/periods/:periodId/targets", ...adminOnly, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.listCorrectionTargets));
/** Satu koreksi beserta before/after dan riwayat peristiwanya. */
router.get("/:id", ...adminOnly, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.getCorrection));
/** Simpan perubahan sebagai USULAN; data terbit belum tersentuh. */
router.patch("/:id", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.saveCorrection));
/** Terapkan: satu keputusan eksplisit, satu-satunya langkah yang menulis data. */
router.post("/:id/commit", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.commitCorrection));
/** Batalkan koreksi yang belum diterapkan; data tidak pernah tersentuh. */
router.post("/:id/cancel", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(admin_correction_controller_1.cancelCorrection));
exports.default = router;
