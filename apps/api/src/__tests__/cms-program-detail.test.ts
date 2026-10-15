import assert from "node:assert/strict";
import {
  canDownloadProgramArtifact,
  hasProgramGallery,
  programGallery,
  programPeriodLabel,
} from "../domain/cms-program-detail";

/*
 * Matriks akses unduhan Proposal/LPJ (permintaan #107/#108):
 * Admin Global boleh saat SUBMITTED (review); sekretaris hanya setelah
 * APPROVED/PUBLISHED; tanpa peran/peran kosong selalu ditolak.
 */
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "SUBMITTED"), true);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "DRAFT"), false);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "REJECTED"), false);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "APPROVED"), true);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "PUBLISHED"), true);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", "ARCHIVED"), false);

assert.equal(canDownloadProgramArtifact("SEKRETARIS_UMUM", "SUBMITTED"), false);
assert.equal(canDownloadProgramArtifact("SEKRETARIS_UMUM", "DRAFT"), false);
assert.equal(canDownloadProgramArtifact("SEKRETARIS_UMUM", "APPROVED"), true);
assert.equal(canDownloadProgramArtifact("SEKRETARIS_UMUM", "PUBLISHED"), true);

assert.equal(canDownloadProgramArtifact("SEKRETARIS_DIVISI", "SUBMITTED"), false);
assert.equal(canDownloadProgramArtifact("SEKRETARIS_DIVISI", "APPROVED"), true);
assert.equal(canDownloadProgramArtifact("SEKRETARIS_DIVISI", "PUBLISHED"), true);

// Tanpa peran / nilai kosong / peran tak dikenal → ditolak.
assert.equal(canDownloadProgramArtifact(null, "PUBLISHED"), false);
assert.equal(canDownloadProgramArtifact(undefined, "PUBLISHED"), false);
assert.equal(canDownloadProgramArtifact("", "PUBLISHED"), false);
assert.equal(canDownloadProgramArtifact("REVIEWER", "PUBLISHED"), false);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", null), false);
assert.equal(canDownloadProgramArtifact("ADMIN_GLOBAL", undefined), false);

/*
 * Galeri: gabungan foto1..foto6 dan tabel ProgramKerjaPhoto, tanpa duplikat
 * dan tanpa entri kosong. Program tanpa dokumentasi ditandai jujur.
 */
const photos = [{ filePath: "/uploads/proker/a/foto2.webp" }];
assert.deepEqual(
  programGallery(["/uploads/proker/a/foto1.webp", null, "", undefined, "/uploads/proker/a/foto1.webp"], photos),
  ["/uploads/proker/a/foto1.webp", "/uploads/proker/a/foto2.webp"],
);
assert.deepEqual(programGallery([], []), []);
assert.equal(hasProgramGallery([null, ""], []), false);
assert.equal(hasProgramGallery(["/uploads/proker/a/foto1.webp"], []), true);
assert.equal(hasProgramGallery([], photos), true);

// Label periode: apa adanya bila tertaut, `null` bila tidak (tanpa fallback).
assert.equal(programPeriodLabel({ label: "2025/2026" }), "2025/2026");
assert.equal(programPeriodLabel(null), null);
assert.equal(programPeriodLabel(undefined), null);
