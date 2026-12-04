/*
 * Rute komisariat legacy: `/api/commissariats` (bukan `/api/v1/...`).
 *
 * URUTAN PENDAFTARAN WAJIB: `/stats` dan `/proker` harus mendahului `/:slug`.
 * Express mencocokkan pola secara berurutan, sehingga `/:slug` yang didaftarkan
 * lebih dulu akan menelan keduanya dan mengembalikan 404 "komisariat tidak
 * ditemukan" untuk path yang sebenarnya ada.
 *
 * Rute ini tidak memasang sesi CMS: seluruh isinya publik. Kontrak v1 yang
 * setara ada di `public-structure.route.ts`.
 */
import { Router } from 'express';
import {
  getAllCommissariats,
  getCommissariatBySlug,
  getProgramKerjaById,
  getAllProgramKerja,
  getCommissariatStats,
} from '../controllers/commissariat.controller';

const router = Router();

// GET /api/commissariats — Semua komisariat
router.get('/', getAllCommissariats);

// GET /api/commissariats/stats — Statistik agregat
router.get('/stats', getCommissariatStats);

// GET /api/commissariats/proker — Semua program kerja
router.get('/proker', getAllProgramKerja);

// GET /api/commissariats/proker/:id — Detail satu program kerja
router.get('/proker/:id', getProgramKerjaById);

// GET /api/commissariats/:slug — Detail komisariat + proker
router.get('/:slug', getCommissariatBySlug);

export default router;
