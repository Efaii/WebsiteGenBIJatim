"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.accountRequestRouteRoles = void 0;
const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const account_request_controller_1 = require("../controllers/account-request.controller");
/*
 * Rute pengajuan akun Sekretaris divisi (T05 / issue #119).
 *
 * Dipasang pada `/api/v1/cms-account-requests`. Prefix ini TIDAK otomatis
 * terlindungi oleh guard T04: `requiresSensitiveMutationGuard` mencocokkan path
 * `/api/v1/cms-accounts`, `/api/v1/cms-credentials`, dan dua rute auth saja,
 * sehingga mount baru tidak masuk daftar itu. Guard karena itu dipasang eksplisit
 * di level router ini — sama seperti router akun T04 — supaya penulisan pengajuan
 * mendapat proteksi Origin/JSON yang sama dan seluruh respons, termasuk galat,
 * `private, no-store`.
 *
 * Otorisasi tidak pernah bergantung pada UI: setiap handler memeriksa peran dan
 * scope di server, bahkan bila URL ditebak langsung.
 */
/** Menolak field rahasia pada body sebelum handler menyentuh domain. */
const noClientSecrets = (req, _res, next) => {
    try {
        (0, account_request_controller_1.rejectClientSecrets)(req.body);
        next();
    }
    catch (error) {
        next(error);
    }
};
/** Sekretaris umum mengajukan; peran lain tidak punya jalur ini. */
const sekretarisOnly = [
    cms_session_middleware_1.requireCmsSession,
    (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM),
];
const adminOnly = [cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL)];
const router = (0, express_1.Router)();
router.use(cms_sensitive_mutation_middleware_1.cmsSensitiveMutationGuard);
// Setiap respons router ini menyentuh keputusan akun; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    next();
});
/** Pengajuan baru + daftar milik pengaju. */
router.post("/", ...sekretarisOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(account_request_controller_1.createAccountRequest));
router.get("/mine", ...sekretarisOnly, (0, asyncHandler_1.asyncHandler)(account_request_controller_1.listOwnAccountRequestsHandler));
/** Antrean review Admin Global; bukan bulk approve. */
router.get("/", ...adminOnly, (0, asyncHandler_1.asyncHandler)(account_request_controller_1.listAccountRequestQueueHandler));
/** Keputusan: satu pengajuan per permintaan, selalu eksplisit. */
router.post("/:id/approve", ...adminOnly, noClientSecrets, (0, asyncHandler_1.asyncHandler)(account_request_controller_1.approveAccountRequest));
router.post("/:id/reject", ...adminOnly, (0, asyncHandler_1.asyncHandler)(account_request_controller_1.rejectAccountRequest));
exports.default = router;
/** Diekspor untuk pengujian peran tanpa menjalankan server HTTP. */
exports.accountRequestRouteRoles = {
    submit: client_1.CmsRole.SEKRETARIS_UMUM,
    review: client_1.CmsRole.ADMIN_GLOBAL,
};
