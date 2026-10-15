"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const master_controller_1 = require("../controllers/master.controller");
/*
 * Daftar master tetap dapat dibaca tanpa sesi (konsumen publik & skrip smoke
 * sudah memakainya). Pengelolaan Periode tetap wewenang admin global.
 *
 * Pengelolaan Divisi dibuka untuk Admin Global DAN Sekretaris umum, tetapi
 * scope-nya tidak pernah dipercaya dari client: controller menurunkannya dari
 * penugasan akun (Sekretaris umum) atau dari scope nyata yang dipilih Admin
 * Global. Sekretaris divisi tetap tidak memiliki wewenang master.
 */
const router = (0, express_1.Router)();
const adminOnly = [cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL)];
/**
 * Master Divisi: Admin Global lintas scope, Sekretaris umum hanya penugasannya.
 * `ADMIN_GLOBAL` sengaja TIDAK ikut di sini karena Admin Global tetap memilih
 * scope lewat body/query yang divalidasi controller.
 */
const divisionManagers = [
    cms_session_middleware_1.requireCmsSession,
    (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM),
];
router.get("/", (0, asyncHandler_1.asyncHandler)(master_controller_1.getCanonicalMasters));
router.get("/context", cms_session_middleware_1.requireCmsSession, (0, asyncHandler_1.asyncHandler)(master_controller_1.getCmsPeriodContext));
router.get("/divisions/setup", ...divisionManagers, (0, asyncHandler_1.asyncHandler)(master_controller_1.getDivisionSetupPayload));
router.get("/periods/:id/closure-inventory", ...adminOnly, (0, asyncHandler_1.asyncHandler)(master_controller_1.getPeriodClosureInventory));
router.post("/periods/:id/resolve-work", ...adminOnly, (0, asyncHandler_1.asyncHandler)(master_controller_1.resolvePeriodWork));
router.post("/periods/:id/close", ...adminOnly, (0, asyncHandler_1.asyncHandler)(master_controller_1.closePeriod));
router.post("/periods", ...adminOnly, (0, asyncHandler_1.asyncHandler)(master_controller_1.createPeriod));
router.delete("/periods/:id", ...adminOnly, (0, asyncHandler_1.asyncHandler)(master_controller_1.deletePeriod));
router.post("/periods/:id/copy-divisions", ...divisionManagers, (0, asyncHandler_1.asyncHandler)(master_controller_1.copyDivisions));
router.post("/divisions", ...divisionManagers, (0, asyncHandler_1.asyncHandler)(master_controller_1.createDivision));
router.patch("/divisions/:id", ...divisionManagers, (0, asyncHandler_1.asyncHandler)(master_controller_1.renameDivision));
router.delete("/divisions/:id", ...divisionManagers, (0, asyncHandler_1.asyncHandler)(master_controller_1.deleteDivision));
exports.default = router;
