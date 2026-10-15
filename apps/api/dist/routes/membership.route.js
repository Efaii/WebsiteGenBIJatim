"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const asyncHandler_1 = require("../middlewares/asyncHandler");
const cms_session_middleware_1 = require("../middlewares/cms-session.middleware");
const membership_controller_1 = require("../controllers/membership.controller");
const membership_cms_controller_1 = require("../controllers/membership-cms.controller");
const router = (0, express_1.Router)();
/*
 * Rute Awardee (T07 / #121).
 *
 * URUTAN PENTING: seluruh rute statis (`/cms/options`, `/cms/review`,
 * `/cms/directory-preview`, `/cms/changes/...`) didaftarkan SEBELUM pola
 * berparameter (`/cms/:id`) supaya kata seperti "options" tidak pernah dibaca
 * sebagai sebuah ID.
 *
 * Peran:
 * - `SEKRETARIS_UMUM` menulis hanya pada Komisariat–Periode penugasannya;
 *   service memverifikasi lifecycle Periode di setiap mutasi, jadi formulir
 *   yang sudah terbuka pun tetap ditolak setelah periode ditutup.
 * - `ADMIN_GLOBAL` memutuskan pengajuan; koreksi periode tertutup (T14)
 *   adalah tindakan terpisah yang tidak lewat jalur ini.
 * - `SEKRETARIS_DIVISI` tidak diperluas ke administrasi Awardee.
 */
// Publik: proyeksi terbit (ACTIVE + PUBLISHED).
router.get('/', (0, asyncHandler_1.asyncHandler)(membership_controller_1.listPublishedMemberships));
// Statis — daftar, kunci antrean, dan pratinjau.
router.get('/cms', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.listCmsMemberships));
router.get('/cms/review', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.listMembershipReviewQueue));
router.get('/cms/options', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.getMembershipCmsOptions));
/*
 * Pratinjau direktori prospektif: sesi wajib (bukan endpoint publik), privat
 * no-store, dan tidak pernah masuk sitemap karena berada di bawah /admin.
 */
router.get('/cms/directory-preview', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.getMembershipDirectoryPreview));
// Aksi atas satu usulan (ID usulan, bukan ID Membership).
router.post('/cms/changes/:changeId/submit', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.submitMembershipChangeById));
router.post('/cms/changes/:changeId/approve', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.approveMembership));
router.post('/cms/changes/:changeId/reject', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.rejectMembership));
/*
 * Pembatalan eksplisit usulan yang ditinggalkan. Admin global memakainya untuk
 * membuka jalan penutupan Periode tanpa menghapus baris live; sekretaris umum
 * memakainya untuk draft miliknya sendiri.
 */
router.post('/cms/changes/:changeId/cancel', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.cancelMembershipChangeById));
router.post('/cms/changes/:changeId/archive', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.archiveMembershipChangeById));
// Penulisan entri & draft usulan.
router.post('/cms', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.createMembership));
/*
 * Rute lama: mengajukan satu usulan terpilih. Menyapu seluruh draft scope
 * dihapus agar operator tidak mengirim pekerjaan yang belum dilihatnya.
 */
router.post('/cms/submit', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.submitMembershipChanges));
// Berparameter — didaftarkan terakhir.
router.get('/cms/:id/changes', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL, client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.listMembershipChangesForMembership));
/*
 * Alias kompatibilitas: `:id` adalah ID USULAN, bukan ID Membership. Keputusan
 * atas Membership mentah tidak dapat membedakan pengajuan mana yang sedang
 * diputuskan, sehingga klik yang tertinggal dapat menerbitkan pengajuan
 * berikutnya.
 */
router.post('/cms/:id/approve', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.approveMembership));
router.post('/cms/:id/reject', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.ADMIN_GLOBAL), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.rejectMembership));
router.patch('/cms/:id', cms_session_middleware_1.requireCmsSession, (0, cms_session_middleware_1.requireCmsRole)(client_1.CmsRole.SEKRETARIS_UMUM), (0, asyncHandler_1.asyncHandler)(membership_cms_controller_1.updateMembership));
exports.default = router;
