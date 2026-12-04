/*
 * Rute Awardee legacy: `GET /api/awardee`.
 *
 * Berbeda dari `/api/v1/awardees` (public-awardee.route.ts) yang memakai
 * kontrak v1 dan menyaring status publikasi, rute ini melayani bentuk data
 * lama yang masih dipakai halaman tertentu. Tidak memasang sesi CMS: isinya
 * publik.
 */import { Router } from 'express';
import { getAwardees } from '../controllers/awardee.controller';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

router.get('/', asyncHandler(getAwardees));

export default router;
