import { Router } from 'express';
import { CmsRole } from '@prisma/client';
import { asyncHandler } from '../middlewares/asyncHandler';
import {
  requireCmsRole,
  requireCmsSession,
} from '../middlewares/cms-session.middleware';
import { listPublishedMemberships } from '../controllers/membership.controller';
import {
  approveMembership,
  archiveMembershipChangeById,
  cancelMembershipChangeById,
  createMembership,
  getMembershipCmsOptions,
  getMembershipDirectoryPreview,
  listCmsMemberships,
  listMembershipChangesForMembership,
  listMembershipReviewQueue,
  rejectMembership,
  submitMembershipChangeById,
  submitMembershipChanges,
  updateMembership,
} from '../controllers/membership-cms.controller';

const router = Router();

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
router.get('/', asyncHandler(listPublishedMemberships));

// Statis — daftar, kunci antrean, dan pratinjau.
router.get(
  '/cms',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(listCmsMemberships),
);
router.get(
  '/cms/review',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(listMembershipReviewQueue),
);
router.get(
  '/cms/options',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(getMembershipCmsOptions),
);
/*
 * Pratinjau direktori prospektif: sesi wajib (bukan endpoint publik), privat
 * no-store, dan tidak pernah masuk sitemap karena berada di bawah /admin.
 */
router.get(
  '/cms/directory-preview',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(getMembershipDirectoryPreview),
);

// Aksi atas satu usulan (ID usulan, bukan ID Membership).
router.post(
  '/cms/changes/:changeId/submit',
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
  asyncHandler(submitMembershipChangeById),
);
router.post(
  '/cms/changes/:changeId/approve',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(approveMembership),
);
router.post(
  '/cms/changes/:changeId/reject',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(rejectMembership),
);
/*
 * Pembatalan eksplisit usulan yang ditinggalkan. Admin global memakainya untuk
 * membuka jalan penutupan Periode tanpa menghapus baris live; sekretaris umum
 * memakainya untuk draft miliknya sendiri.
 */
router.post(
  '/cms/changes/:changeId/cancel',
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
  asyncHandler(cancelMembershipChangeById),
);
router.post(
  '/cms/changes/:changeId/archive',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(archiveMembershipChangeById),
);

// Penulisan entri & draft usulan.
router.post(
  '/cms',
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
  asyncHandler(createMembership),
);
/*
 * Rute lama: mengajukan satu usulan terpilih. Menyapu seluruh draft scope
 * dihapus agar operator tidak mengirim pekerjaan yang belum dilihatnya.
 */
router.post(
  '/cms/submit',
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
  asyncHandler(submitMembershipChanges),
);

// Berparameter — didaftarkan terakhir.
router.get(
  '/cms/:id/changes',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL, CmsRole.SEKRETARIS_UMUM),
  asyncHandler(listMembershipChangesForMembership),
);
/*
 * Alias kompatibilitas: `:id` adalah ID USULAN, bukan ID Membership. Keputusan
 * atas Membership mentah tidak dapat membedakan pengajuan mana yang sedang
 * diputuskan, sehingga klik yang tertinggal dapat menerbitkan pengajuan
 * berikutnya.
 */
router.post(
  '/cms/:id/approve',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(approveMembership),
);
router.post(
  '/cms/:id/reject',
  requireCmsSession,
  requireCmsRole(CmsRole.ADMIN_GLOBAL),
  asyncHandler(rejectMembership),
);
router.patch(
  '/cms/:id',
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
  asyncHandler(updateMembership),
);

export default router;
