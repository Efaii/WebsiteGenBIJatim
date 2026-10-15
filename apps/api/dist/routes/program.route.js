"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const upload_middleware_1 = require("../middlewares/upload.middleware");
const program_controller_1 = require("../controllers/program.controller");
/*
 * Rute Program Kerja.
 *
 * MANUAL SAJA: tidak ada rute impor, unggah spreadsheet, atau operasi massal.
 * Spesifikasi induk (#114) secara eksplisit mencabut usulan impor Excel Program
 * Kerja; Awardee satu-satunya yang memakai impor Excel.
 *
 * Urutan pendaftaran penting: `/preview` harus mendahului rute ber-`:id` bila
 * metodenya sama, karena Express mencocokkan pola secara berurutan.
 */
const router = (0, express_1.Router)();
router.get('/', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.listCmsPrograms));
router.post('/', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.createProgram));
/* Pratinjau tanpa menyimpan; dipakai formulir sebelum menekan simpan. */
router.post('/preview', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.previewProgram));
/*
 * Antrean review REVISI untuk Admin Global. Didaftarkan di sini (bukan di blok
 * T12 di bawah) karena letaknya harus SEBELUM rute ber-`:id`, sama alasannya
 * dengan `/preview`: Express mencocokkan pola secara berurutan dan `:id` akan
 * menelan segmen literal apa pun yang muncul lebih dulu.
 */
router.get('/revision-queue', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(program_controller_1.listProgramRevisionQueue));
router.post('/:id/preview', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.previewProgram));
router.patch('/:id', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.updateProgram));
router.post('/:id/revisions', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.createProgramRevision));
/*
 * ---------------------------------------------------------------------------
 * T12 (#126) — permintaan revisi: simpan draft, pratinjau, dan keputusan.
 * ---------------------------------------------------------------------------
 *
 * Rute ini ADDITIF terhadap jalur revisi T09 di atas; tidak ada rute lama yang
 * diubah atau dihapus. Pembagian perannya mengikuti aturan yang ditegakkan
 * controller, bukan sebaliknya:
 *
 * - pembuat/pengaju (ADMIN_GLOBAL, SEKRETARIS_DIVISI) menyimpan dan melihat
 *   pratinjau usulannya;
 * - keputusan review lewat `/transition`, dan hanya ADMIN_GLOBAL yang dapat
 *   memindahkannya ke APPROVED/PUBLISHED/REJECTED. Sekretaris tetap dapat
 *   memakai rute yang sama untuk MENGAJUKAN (SUBMITTED), sehingga tidak ada
 *   dua jalur yang bisa saling mendahului.
 * - `GET /:id/revision-state` adalah ringkasan baca (versi terbit, usulan
 *   berjalan, riwayat versi + diff) untuk panel CMS dan kartu review.
 *
 * Urutan pendaftaran penting: rute `revision-state` didaftarkan SEBELUM rute
 * ber-`:revisionId` supaya segmen literalnya tidak tertelan sebagai id.
 */
router.get('/:id/revision-state', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.getProgramRevisionState));
router.patch('/:id/revisions/:revisionId', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.updateProgramRevision));
router.post('/:id/revisions/:revisionId/preview', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI, client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(program_controller_1.previewProgramRevision));
router.post('/:id/revisions/:revisionId/transition', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.transitionProgramRevision));
router.post('/:id/transition', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.transitionProgram));
/*
 * Keputusan "Setujui & terbitkan" dalam satu langkah: SUBMITTED/APPROVED →
 * PUBLISHED secara atomik, supaya tidak ada pengajuan tersangkut di APPROVED.
 */
router.post('/:id/publish', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(program_controller_1.publishProgram));
router.post('/:id/execution-transition', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI), (0, asyncHandler_1.asyncHandler)(program_controller_1.transitionProgramExecution));
/*
 * ---------------------------------------------------------------------------
 * T11 (#126) — dokumen privat Proposal/LPJ.
 * ---------------------------------------------------------------------------
 *
 * Kemampuan baseline dipertahankan: unggah `single('file')`, unduh bersesi.
 * Yang ditambahkan hanya metadata baca dan pembatalan USULAN pengganti, serta
 * bentuk unduhan yang sama untuk cakupan revisi.
 *
 * Kenapa tidak ada rute "replace" tersendiri: MENGGANTI dokumen adalah unggahan
 * biasa. Server yang memutuskan apakah berkas baru langsung berlaku (`LIVE`)
 * atau menjadi usulan (`STAGED`) yang menunggu revisi disetujui — klien tidak
 * pernah dapat memilih, sehingga tidak ada jalur yang bisa menimpa dokumen
 * terbit dari sisi permintaan.
 *
 * `GET /:id/artifacts/:artifactId` didaftarkan SETELAH rute artifacts lain yang
 * lebih spesifik; Express mencocokkan pola secara berurutan dan `:artifactId`
 * akan menelan segmen literal apa pun yang muncul lebih dulu.
 */
const artifactReaders = [client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI];
const artifactWriters = [client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI];
router.get('/:id/artifacts', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...artifactReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.getProgramArtifacts));
router.post('/:id/artifacts', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...artifactWriters), upload_middleware_1.uploadProgramArtifactFile.single('file'), (0, asyncHandler_1.asyncHandler)(program_controller_1.uploadProgramArtifact));
router.delete('/:id/artifacts/:artifactId', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...artifactWriters), (0, asyncHandler_1.asyncHandler)(program_controller_1.deleteProgramArtifact));
router.get('/:id/artifacts/:artifactId', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...artifactReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.downloadProgramArtifact));
/*
 * ---------------------------------------------------------------------------
 * T10 (#124) — galeri terurut + cover eksplisit.
 * ---------------------------------------------------------------------------
 *
 * Satu berkas per permintaan (`single('file')`) supaya unggahan yang gagal dapat
 * diulang tanpa mengulang yang sudah berhasil.
 *
 * Cakupan ditentukan path: tanpa `revisions/...` berarti galeri program itu
 * sendiri, dengan `revisions/:revisionId` berarti galeri yang ditahan untuk
 * revisi tersebut. Pemisahan ini yang membuat penyuntingan media versi usulan
 * tidak pernah menyentuh berkas versi terbit.
 *
 * Rute `/:id/media/:assetId/file` sengaja didaftarkan SETELAH rute media lain
 * yang lebih spesifik; Express mencocokkan pola secara berurutan dan `:assetId`
 * akan menelan segmen literal apa pun yang muncul lebih dulu.
 */
const mediaReaders = [client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM, client_1.CmsRole.SEKRETARIS_DIVISI];
const mediaWriters = [client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_DIVISI];
router.get('/:id/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.getProgramMedia));
router.post('/:id/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), upload_middleware_1.uploadProgramMediaFile.single('file'), (0, asyncHandler_1.asyncHandler)(program_controller_1.uploadProgramMedia));
router.patch('/:id/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), (0, asyncHandler_1.asyncHandler)(program_controller_1.updateProgramGallery));
router.delete('/:id/media/:assetId', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), (0, asyncHandler_1.asyncHandler)(program_controller_1.deleteProgramMedia));
router.get('/:id/media/:assetId/file', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.serveProgramMediaFile));
/* Cakupan revisi: media yang ditahan untuk satu revisi terbit. */
router.get('/:id/revisions/:revisionId/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.getProgramMedia));
router.post('/:id/revisions/:revisionId/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), upload_middleware_1.uploadProgramMediaFile.single('file'), (0, asyncHandler_1.asyncHandler)(program_controller_1.uploadProgramMedia));
router.patch('/:id/revisions/:revisionId/media', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), (0, asyncHandler_1.asyncHandler)(program_controller_1.updateProgramGallery));
router.delete('/:id/revisions/:revisionId/media/:assetId', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaWriters), (0, asyncHandler_1.asyncHandler)(program_controller_1.deleteProgramMedia));
router.get('/:id/revisions/:revisionId/media/:assetId/file', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(...mediaReaders), (0, asyncHandler_1.asyncHandler)(program_controller_1.serveProgramMediaFile));
exports.default = router;
