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
 */import { Router } from "express";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import { CmsRole } from "@prisma/client";
import {
  addNewsGalleryAsset,
  cancelNewsRevision,
  createDraftNews,
  createNewsRevision,
  deleteNewsGalleryAsset,
  getPublishedNews,
  listCmsNews,
  listPublishedNews,
  orderNewsGalleryAssets,
  previewNews,
  publishNews,
  setNewsFeaturedOrder,
  transitionNews,
  transitionNewsRevision,
  updateDraftNews,
  updateNewsRevision,
  updateNewsSlug,
} from "../controllers/v1-news.controller";
import { uploadCanonicalNewsCover } from "../middlewares/upload.middleware";

const newsWriterRoles = [
  CmsRole.ADMIN_GLOBAL,
  CmsRole.SEKRETARIS_UMUM,
  CmsRole.SEKRETARIS_DIVISI,
];

const router = Router();
router.get("/", asyncHandler(listPublishedNews));
router.get(
  "/cms",
  requireCmsSession,
  requireCmsRole(...newsWriterRoles),
  asyncHandler(listCmsNews),
);
router.get("/:slug", asyncHandler(getPublishedNews));
router.post(
  "/",
  requireCmsSession,
  requireCmsRole(...newsWriterRoles),
  uploadCanonicalNewsCover.single("cover"),
  asyncHandler(createDraftNews),
);
router.patch(
  "/:id",
  requireCmsSession,
  requireCmsRole(...newsWriterRoles),
  uploadCanonicalNewsCover.single("cover"),
  asyncHandler(updateDraftNews),
);
router.post(
  "/:id/transition",
  requireCmsSession,
  requireCmsRole(...newsWriterRoles),
  asyncHandler(transitionNews),
);
/*
 * Keputusan "Setujui & terbitkan" dalam satu langkah: SUBMITTED/APPROVED →
 * PUBLISHED secara atomik, supaya pengajuan tidak tersangkut di APPROVED.
 */
router.post(
  "/:id/publish",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(publishNews),
);
router.post(
  "/:id/revisions",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  uploadCanonicalNewsCover.single("cover"),
  asyncHandler(createNewsRevision),
);
router.patch(
  "/:id/revisions/:revisionId",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  uploadCanonicalNewsCover.single("cover"),
  asyncHandler(updateNewsRevision),
);
router.post(
  "/:id/revisions/:revisionId/transition",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(transitionNewsRevision),
);
router.post(
  "/:id/slug",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(updateNewsSlug),
);
router.post(
  "/:id/featured",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(setNewsFeaturedOrder),
);
router.post(
  "/:id/gallery",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  uploadCanonicalNewsCover.single("file"),
  asyncHandler(addNewsGalleryAsset),
);
router.post(
  "/:id/gallery/order",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(orderNewsGalleryAssets),
);
router.delete(
  "/:id/gallery/:assetId",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(deleteNewsGalleryAsset),
);
/*
 * Pratinjau terautentikasi (#127): seluruh penulis Berita boleh melihat bentuk
 * publik Beritanya sendiri (termasuk yang belum terbit), bukan hanya Admin
 * Global. Scope Komisariat tetap ditegakkan di controller, dan responsnya
 * `private, no-store` lewat `requireCmsSession`.
 */
router.get(
  "/:id/preview",
  requireCmsSession,
  requireCmsRole(...newsWriterRoles),
  asyncHandler(previewNews),
);
router.post(
  "/:id/revisions/:revisionId/cancel",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(cancelNewsRevision),
);
export default router;
