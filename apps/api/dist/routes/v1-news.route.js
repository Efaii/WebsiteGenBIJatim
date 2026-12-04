"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute Berita: publik dan CMS dalam satu router.
 *
 * URUTAN PENDAFTARAN PENTING. `GET /:slug` didaftarkan lebih dulu daripada
 * rute tulis pada bentuk path yang sama; Express mencocokkan pola secara
 * berurutan, jadi menambahkan rute statis baru (mis. `/cms`) setelah `/:slug`
 * akan membuatnya tertelan sebagai slug.
 *
 * Berita TIDAK dibatasi lifecycle Periode (ADR 0016): akun ACTIVE yang
 * periodenya sudah ditutup tetap boleh menulis. Karena itu router ini tidak
 * memanggil `assertPeriodMutationAccess`, dan pengecualian itu disengaja —
 * lihat `domain/news-lifecycle.ts`.
 */ const express_1 = require("express");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const client_1 = require("@prisma/client");
const v1_news_controller_1 = require("../controllers/v1-news.controller");
const upload_middleware_1 = require("../middlewares/upload.middleware");
const newsWriterRoles = [
    client_1.CmsRole.ADMIN_GLOBAL,
    client_1.CmsRole.SEKRETARIS_UMUM,
    client_1.CmsRole.SEKRETARIS_DIVISI,
];
const router = (0, express_1.Router)();
router.get("/", (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.listPublishedNews));
router.get("/cms", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...newsWriterRoles), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.listCmsNews));
router.get("/:slug", (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.getPublishedNews));
router.post("/", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...newsWriterRoles), upload_middleware_1.uploadCanonicalNewsCover.single("cover"), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.createDraftNews));
router.patch("/:id", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...newsWriterRoles), upload_middleware_1.uploadCanonicalNewsCover.single("cover"), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.updateDraftNews));
router.post("/:id/transition", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...newsWriterRoles), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.transitionNews));
/*
 * Keputusan "Setujui & terbitkan" dalam satu langkah: SUBMITTED/APPROVED →
 * PUBLISHED secara atomik, supaya pengajuan tidak tersangkut di APPROVED.
 */
router.post("/:id/publish", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.publishNews));
router.post("/:id/revisions", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), upload_middleware_1.uploadCanonicalNewsCover.single("cover"), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.createNewsRevision));
router.patch("/:id/revisions/:revisionId", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), upload_middleware_1.uploadCanonicalNewsCover.single("cover"), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.updateNewsRevision));
router.post("/:id/revisions/:revisionId/transition", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.transitionNewsRevision));
router.post("/:id/slug", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.updateNewsSlug));
router.post("/:id/featured", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.setNewsFeaturedOrder));
router.post("/:id/gallery", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), upload_middleware_1.uploadCanonicalNewsCover.single("file"), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.addNewsGalleryAsset));
router.post("/:id/gallery/order", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.orderNewsGalleryAssets));
router.delete("/:id/gallery/:assetId", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.deleteNewsGalleryAsset));
/*
 * Pratinjau terautentikasi (#127): seluruh penulis Berita boleh melihat bentuk
 * publik Beritanya sendiri (termasuk yang belum terbit), bukan hanya Admin
 * Global. Scope Komisariat tetap ditegakkan di controller, dan responsnya
 * `private, no-store` lewat `requireCmsSession`.
 */
router.get("/:id/preview", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...newsWriterRoles), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.previewNews));
router.post("/:id/revisions/:revisionId/cancel", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_news_controller_1.cancelNewsRevision));
exports.default = router;
