"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute ringkasan dasbor CMS: `GET /api/v1/overview`.
 *
 * Ketiga peran boleh memanggilnya, tetapi isi yang dikembalikan dipersempit
 * per peran di `services/overview.service.ts`. Peran yang diizinkan di sini
 * hanya pintu masuk — pembatasan datanya bukan di router.
 */ const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const overview_controller_1 = require("../controllers/overview.controller");
const router = (0, express_1.Router)();
router.get("/", cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(overview_controller_1.getOverview));
exports.default = router;
