"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute pesan kontak: `POST /api/contact`.
 *
 * Satu-satunya endpoint publik yang menulis ke database tanpa sesi. Karena
 * itu pembatas laju dipasang di `index.ts` SEBELUM router ini (`contactRateLimiter`,
 * 5 permintaan / 15 menit per IP) — jangan pindahkan ke dalam router, sebab
 * router ini sengaja hanya berisi satu handler.
 */ const express_1 = require("express");
const contact_controller_1 = require("../controllers/contact.controller");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const router = (0, express_1.Router)();
router.post('/', (0, asyncHandler_1.asyncHandler)(contact_controller_1.createContactMessage));
exports.default = router;
