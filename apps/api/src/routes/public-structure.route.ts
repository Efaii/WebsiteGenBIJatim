/*
 * Rute struktur komisariat publik: `GET /api/v1/commissariats/:slug/structure`.
 *
 * Mengembalikan susunan pengurus satu komisariat untuk periode yang diminta.
 * Penyaringan status publikasi dilakukan di domain (`public-structure.ts`),
 * bukan di router; jangan menambah filter di sini.
 */import { Router } from 'express';
import { getCommissariatStructure } from '../controllers/public-structure.controller';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

router.get('/:slug/structure', asyncHandler(getCommissariatStructure));

export default router;
