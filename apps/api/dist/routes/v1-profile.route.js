"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const upload_middleware_1 = require("../middlewares/upload.middleware");
const v1_profile_controller_1 = require("../controllers/v1-profile.controller");
/*
 * Konten Profil v1: baca publik, tulis dan unggah media hanya admin global.
 * Media yang diunggah baru tampil setelah PUT /:slug berhasil menyimpannya.
 */
const router = (0, express_1.Router)();
router.get("/", (0, asyncHandler_1.asyncHandler)(v1_profile_controller_1.getProfilePeriods));
router.get("/:slug", (0, asyncHandler_1.asyncHandler)(v1_profile_controller_1.getProfileContent));
router.put("/:slug", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(v1_profile_controller_1.putProfileContent));
router.post("/:slug/media", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), upload_middleware_1.uploadProfileMediaFile.single("file"), (0, asyncHandler_1.asyncHandler)(v1_profile_controller_1.postProfileMedia));
exports.default = router;
