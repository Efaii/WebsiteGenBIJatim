"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.credentialResetRouteRoles = void 0;
/*
 * Rute permintaan reset kredensial akun Divisi (T06 / #120).
 *
 * Prefix terpisah dari pengajuan akun baru (T05) supaya permukaan reset dapat
 * dicabut sendiri, walau keduanya memakai tabel yang SAMA (`AccountRequest`,
 * kind `CREDENTIAL_RESET`). Router memasang guard Origin/JSON dan
 * `private, no-store` sendiri karena prefix-nya tidak tercakup pencocokan
 * literal `cmsSensitiveMutationGuard`.
 */ const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const credential_reset_controller_1 = require("../controllers/credential-reset.controller");
/*
 * Rute permintaan reset kredensial (T06 / issue #120).
 *
 * Dipasang pada `/api/v1/cms-credential-resets`. Prefix ini TIDAK tercakup
 * `requiresSensitiveMutationGuard` T04 (yang mencocokkan `/api/v1/cms-accounts`,
 * `/api/v1/cms-credentials`, dan dua rute auth secara literal), sehingga guard
 * dipasang EKSPLISIT di level router ini — sama seperti router pengajuan akun
 * T05 — supaya penulisan permintaan reset mendapat proteksi Origin/JSON yang
 * sama dan seluruh respons, termasuk galat, `private, no-store`.
 *
 * Dipisahkan dari `/api/v1/cms-account-requests` (T05) supaya permukaan reset
 * dapat diaudit, diuji, dan dicabut sendiri tanpa menyentuh alur pengajuan akun
 * baru. Tabelnya tetap SATU (`AccountRequest`, kind `CREDENTIAL_RESET`).
 *
 * Otorisasi tidak pernah bergantung pada UI: setiap handler memeriksa peran dan
 * scope di server, bahkan bila URL ditebak langsung.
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
/** Sekretaris umum meminta; peran lain tidak punya jalur ini. */
const sekretarisOnly = [cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM)];
const adminOnly = [cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL)];
const router = (0, express_1.Router)();
router.use(cms_sensitive_mutation_middleware_1.cmsSensitiveMutationGuard);
// Setiap respons router ini menyentuh keputusan akun; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    next();
});
/** Permintaan reset baru + daftar akun Divisi milik pengaju. */
router.post("/", ...sekretarisOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(credential_reset_controller_1.createCredentialReset));
router.get("/mine", ...sekretarisOnly, (0, asyncHandler_1.asyncHandler)(credential_reset_controller_1.listOwnResetTargetsHandler));
/** Antrean review Admin Global; bukan bulk approve. */
router.get("/", ...adminOnly, (0, asyncHandler_1.asyncHandler)(credential_reset_controller_1.listCredentialResetQueueHandler));
/** Keputusan: satu permintaan per permintaan, selalu eksplisit. */
router.post("/:id/approve", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(credential_reset_controller_1.approveCredentialReset));
router.post("/:id/reject", ...adminOnly, (0, asyncHandler_1.asyncHandler)(credential_reset_controller_1.rejectCredentialReset));
exports.default = router;
/** Diekspor untuk pengujian peran tanpa menjalankan server HTTP. */
exports.credentialResetRouteRoles = {
    submit: client_1.CmsRole.SEKRETARIS_UMUM,
    review: client_1.CmsRole.ADMIN_GLOBAL,
};
