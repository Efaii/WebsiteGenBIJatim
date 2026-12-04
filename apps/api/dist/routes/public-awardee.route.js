"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute awardee publik: `GET /api/v1/awardees`.
 *
 * Kontrak v1 untuk data penerima beasiswa. Hanya baris berstatus publik yang
 * boleh keluar; proyeksinya ada di `domain/public-membership.ts` dan diuji
 * terpisah (`public-awardee.test.ts`, `t07-public-projection-stability.test.ts`).
 */ const express_1 = require("express");
const public_awardee_controller_1 = require("../controllers/public-awardee.controller");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const router = (0, express_1.Router)();
router.get('/', (0, asyncHandler_1.asyncHandler)(public_awardee_controller_1.listPublicAwardees));
exports.default = router;
