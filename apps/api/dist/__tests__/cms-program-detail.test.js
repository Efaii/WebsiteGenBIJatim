"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const cms_program_detail_1 = require("../domain/cms-program-detail");
/*
 * Matriks akses unduhan Proposal/LPJ (permintaan #107/#108):
 * Admin Global boleh saat SUBMITTED (review); sekretaris hanya setelah
 * APPROVED/PUBLISHED; tanpa peran/peran kosong selalu ditolak.
 */
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "SUBMITTED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "DRAFT"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "REJECTED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "APPROVED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "PUBLISHED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", "ARCHIVED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_UMUM", "SUBMITTED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_UMUM", "DRAFT"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_UMUM", "APPROVED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_UMUM", "PUBLISHED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_DIVISI", "SUBMITTED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_DIVISI", "APPROVED"), true);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("SEKRETARIS_DIVISI", "PUBLISHED"), true);
// Tanpa peran / nilai kosong / peran tak dikenal → ditolak.
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)(null, "PUBLISHED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)(undefined, "PUBLISHED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("", "PUBLISHED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("REVIEWER", "PUBLISHED"), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", null), false);
strict_1.default.equal((0, cms_program_detail_1.canDownloadProgramArtifact)("ADMIN_GLOBAL", undefined), false);
/*
 * Galeri: gabungan foto1..foto6 dan tabel ProgramKerjaPhoto, tanpa duplikat
 * dan tanpa entri kosong. Program tanpa dokumentasi ditandai jujur.
 */
const photos = [{ filePath: "/uploads/proker/a/foto2.webp" }];
strict_1.default.deepEqual((0, cms_program_detail_1.programGallery)(["/uploads/proker/a/foto1.webp", null, "", undefined, "/uploads/proker/a/foto1.webp"], photos), ["/uploads/proker/a/foto1.webp", "/uploads/proker/a/foto2.webp"]);
strict_1.default.deepEqual((0, cms_program_detail_1.programGallery)([], []), []);
strict_1.default.equal((0, cms_program_detail_1.hasProgramGallery)([null, ""], []), false);
strict_1.default.equal((0, cms_program_detail_1.hasProgramGallery)(["/uploads/proker/a/foto1.webp"], []), true);
strict_1.default.equal((0, cms_program_detail_1.hasProgramGallery)([], photos), true);
// Label periode: apa adanya bila tertaut, `null` bila tidak (tanpa fallback).
strict_1.default.equal((0, cms_program_detail_1.programPeriodLabel)({ label: "2025/2026" }), "2025/2026");
strict_1.default.equal((0, cms_program_detail_1.programPeriodLabel)(null), null);
strict_1.default.equal((0, cms_program_detail_1.programPeriodLabel)(undefined), null);
