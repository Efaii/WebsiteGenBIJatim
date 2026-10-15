import { Router } from "express";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import {
  getCmsPeriodContext,
  resolvePeriodWork,
  closePeriod,
  getPeriodClosureInventory,
  copyDivisions,
  createDivision,
  createPeriod,
  deleteDivision,
  deletePeriod,
  getCanonicalMasters,
  getDivisionSetupPayload,
  renameDivision,
} from "../controllers/master.controller";

/*
 * Daftar master tetap dapat dibaca tanpa sesi (konsumen publik & skrip smoke
 * sudah memakainya). Pengelolaan Periode tetap wewenang admin global.
 *
 * Pengelolaan Divisi dibuka untuk Admin Global DAN Sekretaris umum, tetapi
 * scope-nya tidak pernah dipercaya dari client: controller menurunkannya dari
 * penugasan akun (Sekretaris umum) atau dari scope nyata yang dipilih Admin
 * Global. Sekretaris divisi tetap tidak memiliki wewenang master.
 */
const router = Router();
const adminOnly = [requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL)];
/**
 * Master Divisi: Admin Global lintas scope, Sekretaris umum hanya penugasannya.
 * `ADMIN_GLOBAL` sengaja TIDAK ikut di sini karena Admin Global tetap memilih
 * scope lewat body/query yang divalidasi controller.
 */
const divisionManagers = [
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
];

router.get("/", asyncHandler(getCanonicalMasters));
router.get("/context", requireCmsSession, asyncHandler(getCmsPeriodContext));
router.get("/divisions/setup", ...divisionManagers, asyncHandler(getDivisionSetupPayload));
router.get("/periods/:id/closure-inventory", ...adminOnly, asyncHandler(getPeriodClosureInventory));
router.post("/periods/:id/resolve-work", ...adminOnly, asyncHandler(resolvePeriodWork));
router.post("/periods/:id/close", ...adminOnly, asyncHandler(closePeriod));
router.post("/periods", ...adminOnly, asyncHandler(createPeriod));
router.delete("/periods/:id", ...adminOnly, asyncHandler(deletePeriod));
router.post(
  "/periods/:id/copy-divisions",
  ...divisionManagers,
  asyncHandler(copyDivisions),
);
router.post("/divisions", ...divisionManagers, asyncHandler(createDivision));
router.patch("/divisions/:id", ...divisionManagers, asyncHandler(renameDivision));
router.delete("/divisions/:id", ...divisionManagers, asyncHandler(deleteDivision));

export default router;
