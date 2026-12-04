"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute Awardee legacy: `GET /api/awardee`.
 *
 * Berbeda dari `/api/v1/awardees` (public-awardee.route.ts) yang memakai
 * kontrak v1 dan menyaring status publikasi, rute ini melayani bentuk data
 * lama yang masih dipakai halaman tertentu. Tidak memasang sesi CMS: isinya
 * publik.
 */ const express_1 = require("express");
const awardee_controller_1 = require("../controllers/awardee.controller");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const router = (0, express_1.Router)();
router.get('/', (0, asyncHandler_1.asyncHandler)(awardee_controller_1.getAwardees));
exports.default = router;
