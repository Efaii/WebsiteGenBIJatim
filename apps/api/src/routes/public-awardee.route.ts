/*
 * Rute awardee publik: `GET /api/v1/awardees`.
 *
 * Kontrak v1 untuk data penerima beasiswa. Hanya baris berstatus publik yang
 * boleh keluar; proyeksinya ada di `domain/public-membership.ts` dan diuji
 * terpisah (`public-awardee.test.ts`, `t07-public-projection-stability.test.ts`).
 */import { Router } from 'express';
import { listPublicAwardees } from '../controllers/public-awardee.controller';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

router.get('/', asyncHandler(listPublicAwardees));

export default router;
