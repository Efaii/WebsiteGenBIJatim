"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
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
 */ const express_1 = require("express");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const cms_auth_controller_1 = require("../controllers/cms-auth.controller");
const router = (0, express_1.Router)();
router.post("/login", (0, asyncHandler_1.asyncHandler)(cms_auth_controller_1.loginCms));
router.post("/logout", cms_session_middleware_1.requireCmsSession, (0, asyncHandler_1.asyncHandler)(cms_auth_controller_1.logoutCms));
router.get("/me", cms_session_middleware_1.requireCmsSession, (0, asyncHandler_1.asyncHandler)(cms_auth_controller_1.currentCms));
router.post("/change-password", cms_session_middleware_1.requireCmsSession, (0, asyncHandler_1.asyncHandler)(cms_auth_controller_1.changeCmsPassword));
exports.default = router;
