/*
 * Rute pesan kontak: `POST /api/contact`.
 *
 * Satu-satunya endpoint publik yang menulis ke database tanpa sesi. Karena
 * itu pembatas laju dipasang di `index.ts` SEBELUM router ini (`contactRateLimiter`,
 * 5 permintaan / 15 menit per IP) — jangan pindahkan ke dalam router, sebab
 * router ini sengaja hanya berisi satu handler.
 */import { Router } from 'express';
import { createContactMessage } from '../controllers/contact.controller';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

router.post('/', asyncHandler(createContactMessage));

export default router;
