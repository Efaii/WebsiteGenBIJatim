/*
 * Rute autentikasi CMS: login, logout, sesi saat ini, ganti password.
 *
 * `privateNoStore` dipasang untuk seluruh prefix `/api/v1/auth` di `index.ts`,
 * jadi setiap respons di sini — termasuk yang gagal — membawa `private, no-store`.
 *
 * Selama `mustChangePassword` true, `requireCmsSession` hanya mengizinkan tiga
 * rute: `GET /me`, `POST /logout`, `POST /change-password`. Menambah rute di
 * sini tanpa memperbarui `isCmsPasswordChangeExempt` akan membuat rute itu
 * tidak dapat diakses akun yang baru direset.
 */import { Router } from "express";
import { asyncHandler } from "../middlewares/asyncHandler";
import { requireCmsSession } from "../middlewares/cms-session.middleware";
import {
  loginCms,
  logoutCms,
  currentCms,
  changeCmsPassword,
} from "../controllers/cms-auth.controller";

const router = Router();
router.post("/login", asyncHandler(loginCms));
router.post("/logout", requireCmsSession, asyncHandler(logoutCms));
router.get("/me", requireCmsSession, asyncHandler(currentCms));
router.post(
  "/change-password",
  requireCmsSession,
  asyncHandler(changeCmsPassword),
);
export default router;
