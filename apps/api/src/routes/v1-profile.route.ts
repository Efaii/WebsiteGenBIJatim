import { Router } from "express";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import { uploadProfileMediaFile } from "../middlewares/upload.middleware";
import {
  getProfileContent,
  getProfilePeriods,
  postProfileMedia,
  putProfileContent,
} from "../controllers/v1-profile.controller";

/*
 * Konten Profil v1: baca publik, tulis dan unggah media hanya admin global.
 * Media yang diunggah baru tampil setelah PUT /:slug berhasil menyimpannya.
 */
const router = Router();
router.get("/", asyncHandler(getProfilePeriods));
router.get("/:slug", asyncHandler(getProfileContent));
router.put(
  "/:slug",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(putProfileContent),
);
router.post(
  "/:slug/media",
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  uploadProfileMediaFile.single("file"),
  asyncHandler(postProfileMedia),
);

export default router;
