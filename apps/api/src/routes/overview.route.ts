/*
 * Rute ringkasan dasbor CMS: `GET /api/v1/overview`.
 *
 * Ketiga peran boleh memanggilnya, tetapi isi yang dikembalikan dipersempit
 * per peran di `services/overview.service.ts`. Peran yang diizinkan di sini
 * hanya pintu masuk — pembatasan datanya bukan di router.
 */import { Router } from "express";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
} from "../middlewares/cms-session.middleware";
import { getOverview } from "../controllers/overview.controller";

const router = Router();
router.get(
  "/",
  requireCmsSession,
  requireCmsRole(
    CmsRole.ADMIN_GLOBAL,
    CmsRole.SEKRETARIS_UMUM,
    CmsRole.SEKRETARIS_DIVISI,
  ),
  asyncHandler(getOverview),
);
export default router;
