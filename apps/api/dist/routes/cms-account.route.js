"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute pengelolaan akun operator CMS dan pengiriman kredensialnya.
 *
 * Hanya Admin Global. Prefix ini TIDAK tercakup pencocokan literal
 * `cmsSensitiveMutationGuard`, sehingga router memasang guard Origin/JSON dan
 * `private, no-store` sendiri. Bila menambah prefix sensitif baru, daftarkan
 * juga di `SENSITIVE_MUTATION_PREFIXES` — kelalaian di sana membuat penulisan
 * tidak terlindungi tanpa error apa pun.
 */ const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const cms_sensitive_mutation_middleware_1 = require("../middlewares/cms-sensitive-mutation.middleware");
const cms_account_controller_1 = require("../controllers/cms-account.controller");
/*
 * Pengelolaan akun hanya untuk ADMIN_GLOBAL dan selalu `private, no-store`
 * (termasuk respons kesalahan) karena permukaannya menyentuh kredensial.
 *
 * PENAMPILAN kredensial adalah pengecualian yang disengaja: kontraknya adalah
 * kredensial hasil persetujuan pengajuan diserahkan oleh Sekretaris umum
 * PENGAJU, bukan oleh Admin yang menyetujui. Selama seluruh prefix ini dijaga
 * ADMIN_GLOBAL, pengaju yang justru ditawari dialog penampilan selalu ditolak
 * 403 oleh penjaga peran — sebelum logika penerima sempat berjalan. Karena itu
 * tiga route penampilan dipasang lebih dulu dengan penjaga peran yang lebih
 * luas, dan izin sebenarnya tetap ditentukan PER DELIVERY
 * (`recipientAccountId`/`createdByAccountId` di `decideDisclosure`), bukan oleh
 * peran saja. Peran yang dapat menjadi penerima hanya dua: Admin Global (pembuat
 * langsung) dan Sekretaris umum (pengaju pembuatan maupun reset).
 *
 * Guard `cmsSensitiveMutationGuard` menolak Origin asing pada penulisan akun
 * dan penampilan kredensial; `Origin` yang tidak ada tetap diterima untuk klien
 * API non-browser yang sah. CORS saja bukan proteksi CSRF.
 */
const router = (0, express_1.Router)();
router.use(cms_sensitive_mutation_middleware_1.cmsSensitiveMutationGuard);
router.use(cms_session_middleware_1.requireCmsSession);
/* Penampilan sekali-tampil: warning di UI, lalu buka/selesai/status. */
const credentialRecipients = (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM);
router.get("/credentials/:id", credentialRecipients, (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.getCmsCredentialDelivery));
router.post("/credentials/:id/open", credentialRecipients, (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.openCmsCredentialDisclosure));
router.post("/credentials/:id/finish", credentialRecipients, (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.finishCmsCredentialDisclosure));
/* Sisanya — termasuk daftar, pembuatan, reset, dan status akun — Admin Global. */
router.use((0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL));
router.get("/", (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.listCmsAccounts));
router.post("/", (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.createCmsAccount));
router.post("/:id/reset-password", (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.resetCmsAccountPassword));
router.post("/:id/status", (0, asyncHandler_1.asyncHandler)(cms_account_controller_1.updateCmsAccountStatus));
exports.default = router;
