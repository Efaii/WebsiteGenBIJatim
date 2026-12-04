"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * Rute struktur komisariat publik: `GET /api/v1/commissariats/:slug/structure`.
 *
 * Mengembalikan susunan pengurus satu komisariat untuk periode yang diminta.
 * Penyaringan status publikasi dilakukan di domain (`public-structure.ts`),
 * bukan di router; jangan menambah filter di sini.
 */ const express_1 = require("express");
const public_structure_controller_1 = require("../controllers/public-structure.controller");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const router = (0, express_1.Router)();
router.get('/:slug/structure', (0, asyncHandler_1.asyncHandler)(public_structure_controller_1.getCommissariatStructure));
exports.default = router;
