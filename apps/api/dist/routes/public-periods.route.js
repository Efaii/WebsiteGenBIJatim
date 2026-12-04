"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute periode publik: `GET /api/v1/periods`.
 *
 * Hanya membaca periode yang boleh tampil di permukaan publik. Daftar yang
 * dikembalikan dipakai pemilih periode di halaman profil dan awardee.
 */ const express_1 = require("express");
const public_periods_controller_1 = require("../controllers/public-periods.controller");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const router = (0, express_1.Router)();
router.get('/', (0, asyncHandler_1.asyncHandler)(public_periods_controller_1.listPublicPeriods));
exports.default = router;
