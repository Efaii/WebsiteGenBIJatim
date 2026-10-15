import { Router } from 'express';
import { CmsRole } from '@prisma/client';
import { asyncHandler } from '../middlewares/asyncHandler';
import { requireCmsRole, requireCmsSession } from '../middlewares/cms-session.middleware';
import { uploadProgramArtifactFile, uploadProgramMediaFile } from '../middlewares/upload.middleware';
import { createProgram, createProgramRevision, deleteProgramArtifact, deleteProgramMedia, downloadProgramArtifact, getProgramArtifacts, getProgramMedia, getProgramRevisionState, listCmsPrograms, listProgramRevisionQueue, previewProgram, previewProgramRevision, publishProgram, serveProgramMediaFile, transitionProgram, transitionProgramExecution, transitionProgramRevision, updateProgram, updateProgramGallery, updateProgramRevision, uploadProgramArtifact, uploadProgramMedia } from '../controllers/program.controller';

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
const router = Router();
router.get('/', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM, CmsRole.SEKRETARIS_DIVISI), asyncHandler(listCmsPrograms));
router.post('/', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(createProgram));
/* Pratinjau tanpa menyimpan; dipakai formulir sebelum menekan simpan. */
router.post('/preview', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(previewProgram));
/*
 * Antrean review REVISI untuk Admin Global. Didaftarkan di sini (bukan di blok
 * T12 di bawah) karena letaknya harus SEBELUM rute ber-`:id`, sama alasannya
 * dengan `/preview`: Express mencocokkan pola secara berurutan dan `:id` akan
 * menelan segmen literal apa pun yang muncul lebih dulu.
 */
router.get('/revision-queue', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL), asyncHandler(listProgramRevisionQueue));
router.post('/:id/preview', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(previewProgram));
router.patch('/:id', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(updateProgram));
router.post('/:id/revisions', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(createProgramRevision));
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
router.get('/:id/revision-state', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM, CmsRole.SEKRETARIS_DIVISI), asyncHandler(getProgramRevisionState));
router.patch('/:id/revisions/:revisionId', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(updateProgramRevision));
router.post('/:id/revisions/:revisionId/preview', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI, CmsRole.SEKRETARIS_UMUM), asyncHandler(previewProgramRevision));
router.post('/:id/revisions/:revisionId/transition', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(transitionProgramRevision));
router.post('/:id/transition', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(transitionProgram));
/*
 * Keputusan "Setujui & terbitkan" dalam satu langkah: SUBMITTED/APPROVED →
 * PUBLISHED secara atomik, supaya tidak ada pengajuan tersangkut di APPROVED.
 */
router.post('/:id/publish', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL), asyncHandler(publishProgram));
router.post('/:id/execution-transition', requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI), asyncHandler(transitionProgramExecution));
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
const artifactReaders = [CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM, CmsRole.SEKRETARIS_DIVISI] as const;
const artifactWriters = [CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI] as const;

router.get('/:id/artifacts', requireCmsSession, requireCmsRole(...artifactReaders), asyncHandler(getProgramArtifacts));
router.post('/:id/artifacts', requireCmsSession, requireCmsRole(...artifactWriters), uploadProgramArtifactFile.single('file'), asyncHandler(uploadProgramArtifact));
router.delete('/:id/artifacts/:artifactId', requireCmsSession, requireCmsRole(...artifactWriters), asyncHandler(deleteProgramArtifact));
router.get('/:id/artifacts/:artifactId', requireCmsSession, requireCmsRole(...artifactReaders), asyncHandler(downloadProgramArtifact));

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
const mediaReaders = [CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM, CmsRole.SEKRETARIS_DIVISI] as const;
const mediaWriters = [CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_DIVISI] as const;

router.get('/:id/media', requireCmsSession, requireCmsRole(...mediaReaders), asyncHandler(getProgramMedia));
router.post('/:id/media', requireCmsSession, requireCmsRole(...mediaWriters), uploadProgramMediaFile.single('file'), asyncHandler(uploadProgramMedia));
router.patch('/:id/media', requireCmsSession, requireCmsRole(...mediaWriters), asyncHandler(updateProgramGallery));
router.delete('/:id/media/:assetId', requireCmsSession, requireCmsRole(...mediaWriters), asyncHandler(deleteProgramMedia));
router.get('/:id/media/:assetId/file', requireCmsSession, requireCmsRole(...mediaReaders), asyncHandler(serveProgramMediaFile));

/* Cakupan revisi: media yang ditahan untuk satu revisi terbit. */
router.get('/:id/revisions/:revisionId/media', requireCmsSession, requireCmsRole(...mediaReaders), asyncHandler(getProgramMedia));
router.post('/:id/revisions/:revisionId/media', requireCmsSession, requireCmsRole(...mediaWriters), uploadProgramMediaFile.single('file'), asyncHandler(uploadProgramMedia));
router.patch('/:id/revisions/:revisionId/media', requireCmsSession, requireCmsRole(...mediaWriters), asyncHandler(updateProgramGallery));
router.delete('/:id/revisions/:revisionId/media/:assetId', requireCmsSession, requireCmsRole(...mediaWriters), asyncHandler(deleteProgramMedia));
router.get('/:id/revisions/:revisionId/media/:assetId/file', requireCmsSession, requireCmsRole(...mediaReaders), asyncHandler(serveProgramMediaFile));

export default router;
