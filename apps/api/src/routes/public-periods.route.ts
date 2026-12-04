/*
 * Rute periode publik: `GET /api/v1/periods`.
 *
 * Hanya membaca periode yang boleh tampil di permukaan publik. Daftar yang
 * dikembalikan dipakai pemilih periode di halaman profil dan awardee.
 */import { Router } from 'express';
import { listPublicPeriods } from '../controllers/public-periods.controller';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

router.get('/', asyncHandler(listPublicPeriods));

export default router;
