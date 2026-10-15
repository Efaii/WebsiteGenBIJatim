import { Router } from "express";
import multer from "multer";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import {
  approveMembershipImport,
  commitMembershipImport,
  downloadMembershipImportTemplate,
  getMembershipImport,
  getMembershipImportDirectoryPreview,
  getMembershipImportTemplateGuide,
  listMembershipImports,
  previewMembershipImport,
  rejectMembershipImport,
  reviewMembershipImportAlias,
  submitMembershipImport,
  updateMembershipImportMappings,
} from "../controllers/membership-import.controller";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    cb(
      null,
      file.mimetype ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" &&
        file.originalname.toLowerCase().endsWith(".xlsx"),
    ),
});
/*
 * URUTAN RUTE PENTING.
 *
 * Rute statis didaftarkan SEBELUM `/:id`, karena Express mencocokkan rute dalam
 * urutan pendaftaran: `/:id` akan menangkap "template" dan "aliases" sebagai ID
 * dan menghasilkan 404 yang membingungkan alih-alih menjalankan handler yang
 * benar. Komentar ini ada supaya rute statis berikutnya tidak ditempatkan di
 * bawah `/:id` tanpa sadar.
 */
router.post(
  "/preview",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  upload.single("file"),
  asyncHandler(previewMembershipImport),
);
router.post(
  "/commit",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(commitMembershipImport),
);
router.get(
  "/template",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(downloadMembershipImportTemplate),
);
router.get(
  "/template/guide",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(getMembershipImportTemplateGuide),
);
router.get(
  "/",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(listMembershipImports),
);
router.post(
  "/aliases/review",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(reviewMembershipImportAlias),
);
router.get(
  "/:id",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(getMembershipImport),
);
router.patch(
  "/:id/mappings",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(updateMembershipImportMappings),
);
router.get(
  "/:id/directory-preview",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(getMembershipImportDirectoryPreview),
);
router.post(
  "/:id/submit",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(submitMembershipImport),
);
router.post(
  "/:id/approve",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(approveMembershipImport),
);
router.post(
  "/:id/reject",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(rejectMembershipImport),
);
export default router;
