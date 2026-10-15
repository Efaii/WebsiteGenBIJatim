import { CmsRole } from '@prisma/client';
import { Response } from 'express';
import { canonicalResourceIdSchema } from '@repo/types';
import { ApiError } from '../lib/api-error';
import { CmsRequest } from '../middlewares/cms-session.middleware';
import { sendSuccess } from '../middlewares/request-context.middleware';
import {
  adminScopeOptions,
  approveMembershipChange,
  cancelMembershipChange,
  getMembershipChangeOptions,
  listMembershipChangeHistory,
  listMembershipChangeReviewQueue,
  listMembershipChangesCms,
  readMembershipDirectoryPreview,
  rejectMembershipChange,
  saveMembershipChange,
  submitMembershipChange,
} from '../services/membership-change.service';

/*
 * Permukaan CMS Awardee (T07 / #121).
 *
 * Controller ini TIDAK memuat invariant domain. Seluruh lifecycle, klaim
 * aktif, baseline, dan audit hidup di `membership-change.service`; di sini
 * hanya bentuk transport, validasi bentuk, dan amplop respons kanonik.
 *
 * PERUBAHAN PERILAKU PENTING dibanding jalur lama: menyimpan perubahan atas
 * entri yang sudah TERBIT tidak lagi mengembalikan baris live ke DRAFT.
 * Perubahan disimpan sebagai usulan terpisah, sehingga versi publik tetap
 * tampil selama penyuntingan dan peninjauan.
 *
 * Jalur batch impor BELUM tersambung ke sini; lihat catatan panjang di akhir
 * berkas — itu utang integrasi T08 yang dilaporkan terbuka, bukan didiamkan.
 */

const idOrThrow = (value: unknown, field = 'id'): string => {
  const parsed = canonicalResourceIdSchema.safeParse(value);
  if (!parsed.success)
    throw new ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
      [field]: ['INVALID_ID'],
    });
  return parsed.data;
};

const body = (req: CmsRequest): Record<string, unknown> =>
  (req.body ?? {}) as Record<string, unknown>;

/*
 * Field eksplisit milik transport; sisanya dianggap field konten Awardee.
 * Daftar ini yang membuat `{ name, position }` lama tetap bekerja tanpa
 * menganggap `changeId` sebagai nama orang.
 */
const TRANSPORT_KEYS = new Set([
  'fields',
  'changeId',
  'membershipId',
  'expectedEditVersion',
  'baselineContentVersion',
  'operationId',
  'correction',
  'reason',
]);

const readFields = (payload: Record<string, unknown>) => {
  if (payload.fields !== undefined) {
    if (!payload.fields || typeof payload.fields !== 'object')
      throw new ApiError('VALIDATION_ERROR', 'Data Awardee tidak valid.', 400, {
        fields: ['REQUIRED'],
      });
    return payload.fields as Record<string, unknown>;
  }
  return Object.fromEntries(
    Object.entries(payload).filter(([key]) => !TRANSPORT_KEYS.has(key)),
  );
};

/* ------------------------------------------------------------------ *
 * Baca
 * ------------------------------------------------------------------ */

/** GET /v1/memberships/cms — daftar + histori Komisariat sendiri. */
export const listCmsMemberships = async (req: CmsRequest, res: Response) => {
  const periodId =
    typeof req.query.periodId === 'string' ? req.query.periodId.trim() : '';
  /*
   * `periodId` adalah konteks BACA. Nilai yang tidak sah tidak pernah
   * ditafsirkan sebagai "tanpa filter": filter yang salah bukan histori
   * kosong, dan operator harus dapat membedakan keduanya.
   */
  if (periodId && !canonicalResourceIdSchema.safeParse(periodId).success)
    throw new ApiError('VALIDATION_ERROR', 'periodId tidak valid.', 400, {
      periodId: ['INVALID_ID'],
    });

  const result = await listMembershipChangesCms(req.cmsSession!, {
    periodId: periodId || undefined,
  });
  /*
   * `scope` dikirim bersama daftar supaya header halaman dapat menjelaskan
   * MENGAPA aksi tulis hilang (histori/periode tertutup/peran lain), bukan
   * sekadar menyembunyikannya.
   */
  return sendSuccess(res, result.items, { scope: result.scope });
};

/** GET /v1/memberships/cms/options — scope, periode histori, dan Divisi. */
export const getMembershipCmsOptions = async (
  req: CmsRequest,
  res: Response,
) => {
  /*
   * Admin global tidak punya penugasan, jadi ia memilih Komisariat–Periode
   * secara eksplisit lewat query. Parameter ini WAJIB tetap dihormati: jalur
   * impor dan pengelolaan akun (T05) sudah memakai kontrak yang sama.
   */
  if (req.cmsSession!.cmsAccount.role === CmsRole.ADMIN_GLOBAL)
    return sendSuccess(
      res,
      await adminScopeOptions({
        commissariatId:
          typeof req.query.commissariatId === 'string'
            ? req.query.commissariatId
            : undefined,
        periodId:
          typeof req.query.periodId === 'string'
            ? req.query.periodId
            : undefined,
      }),
    );
  return sendSuccess(res, await getMembershipChangeOptions(req.cmsSession!));
};

/** GET /v1/memberships/cms/review — antrean usulan manual (Admin Global). */
export const listMembershipReviewQueue = async (
  _req: CmsRequest,
  res: Response,
) => sendSuccess(res, await listMembershipChangeReviewQueue());

/** GET /v1/memberships/cms/:id/changes — riwayat usulan satu Awardee. */
export const listMembershipChangesForMembership = async (
  req: CmsRequest,
  res: Response,
) => {
  const membershipId = idOrThrow(req.params.id, 'membershipId');
  return sendSuccess(
    res,
    await listMembershipChangeHistory(req.cmsSession!, membershipId),
  );
};

/**
 * GET /v1/memberships/cms/directory-preview
 *
 * Pratinjau presentasi direktori publik untuk satu Komisariat–Periode dengan
 * usulan di-overlay. Membaca saja: tidak ada klaim dan tidak ada penerbitan.
 * Respons privat/no-store dan hanya dapat diakses dengan sesi.
 */
export const getMembershipDirectoryPreview = async (
  req: CmsRequest,
  res: Response,
) => {
  const periodId =
    typeof req.query.periodId === 'string' ? req.query.periodId.trim() : '';
  if (periodId && !canonicalResourceIdSchema.safeParse(periodId).success)
    throw new ApiError('VALIDATION_ERROR', 'periodId tidak valid.', 400, {
      periodId: ['INVALID_ID'],
    });

  const rawChangeIds = req.query.changeId;
  const changeIds = (
    Array.isArray(rawChangeIds)
      ? rawChangeIds
      : rawChangeIds
        ? [rawChangeIds]
        : []
  )
    .filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    )
    .map((value) => idOrThrow(value, 'changeId'));

  const preview = await readMembershipDirectoryPreview(req.cmsSession!, {
    periodId: periodId || undefined,
    changeIds: changeIds.length ? changeIds : undefined,
  });
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, preview);
};

/* ------------------------------------------------------------------ *
 * Tulis: sekretaris umum
 * ------------------------------------------------------------------ */

/**
 * POST /v1/memberships/cms — entri baru, atau usulan atas entri terbit.
 *
 * `membershipId` menentukan sasaran. Tanpa `membershipId` dibuat Membership
 * baru beserta usulan CREATE-nya dalam satu transaksi. Nama TIDAK PERNAH
 * dipakai untuk menyimpulkan identitas orang yang sudah ada.
 */
export const createMembership = async (req: CmsRequest, res: Response) => {
  const payload = body(req);
  const membershipId = payload.membershipId
    ? idOrThrow(payload.membershipId, 'membershipId')
    : undefined;

  const change = await saveMembershipChange(req.cmsSession!, {
    membershipId,
    fields: readFields(payload),
    baselineContentVersion: payload.baselineContentVersion,
    operationId: payload.operationId,
  });
  return sendSuccess(res, change);
};

/**
 * PATCH /v1/memberships/cms/:id — simpan draft usulan.
 *
 * `:id` tetap ID Membership demi kompatibilitas rute, tetapi sasaran
 * penulisan sebenarnya adalah usulan: `changeId` + `expectedEditVersion`
 * menentukan baris yang ditulis. Tanpa `changeId`, permintaan membuat usulan
 * baru untuk Membership tersebut.
 *
 * ID TIDAK divalidasi bentuknya di sini: service memeriksa lifecycle Periode
 * lebih dulu (lihat `saveMembershipChange`), sehingga permintaan pada periode
 * tertutup ditolak sebagai hanya-baca alih-alih sebagai kesalahan bentuk
 * payload. Format ID tetap ditegakkan di service sebelum menyentuh database.
 */
export const updateMembership = async (req: CmsRequest, res: Response) => {
  const payload = body(req);
  const change = await saveMembershipChange(req.cmsSession!, {
    membershipId: req.params.id,
    changeId:
      typeof payload.changeId === 'string' ? payload.changeId : undefined,
    fields: readFields(payload),
    expectedEditVersion: payload.expectedEditVersion,
    baselineContentVersion: payload.baselineContentVersion,
    operationId: payload.operationId,
    correction:
      payload.correction === 'newSubmission' ? 'newSubmission' : 'inPlace',
  });
  return sendSuccess(res, change);
};

/**
 * ID usulan dari path.
 *
 * Dua rute memakai nama parameter berbeda untuk hal yang sama: rute baru
 * `/cms/changes/:changeId/...` dan rute lama `/cms/:id/approve|reject`.
 * Keduanya kini menunjuk ID USULAN, jadi pembacaannya disatukan di sini.
 */
const changeIdFromPath = (req: CmsRequest, field = 'changeId'): string =>
  idOrThrow(req.params.changeId ?? req.params.id, field);

/** POST /v1/memberships/cms/changes/:changeId/submit */
export const submitMembershipChangeById = async (
  req: CmsRequest,
  res: Response,
) => {
  const change = await submitMembershipChange(req.cmsSession!, {
    changeId: changeIdFromPath(req),
    expectedEditVersion: body(req).expectedEditVersion,
  });
  return sendSuccess(res, change);
};

/**
 * POST /v1/memberships/cms/submit
 *
 * Kompatibilitas rute lama, tetapi sekarang mengajukan SATU usulan yang
 * dipilih eksplisit. Menyapu seluruh draft scope (perilaku lama) dihapus
 * karena (a) mengirim pekerjaan yang mungkin belum dilihat operator dan
 * (b) tidak dapat membedakan usulan manual dari usulan batch impor.
 */
export const submitMembershipChanges = async (
  req: CmsRequest,
  res: Response,
) => {
  const payload = body(req);
  /*
   * `changeId` sengaja tidak divalidasi di sini: service memeriksa lifecycle
   * Periode lebih dulu sehingga permintaan pada periode tertutup ditolak
   * sebagai hanya-baca, bukan sebagai kesalahan bentuk payload. Format ID
   * tetap dijaga di service.
   */
  const changeId = payload.changeId
    ? idOrThrow(payload.changeId, 'changeId')
    : undefined;
  const change = await submitMembershipChange(req.cmsSession!, {
    changeId,
    expectedEditVersion: payload.expectedEditVersion,
  });
  return sendSuccess(res, { submitted: 1, change });
};

/** POST /v1/memberships/cms/changes/:changeId/cancel — batalkan draft sendiri. */
export const cancelMembershipChangeById = async (
  req: CmsRequest,
  res: Response,
) => {
  const payload = body(req);
  const result = await cancelMembershipChange(req.cmsSession!, {
    changeId: changeIdFromPath(req),
    reason: payload.reason,
    expectedEditVersion: payload.expectedEditVersion,
  });
  return sendSuccess(res, result.change);
};

/* ------------------------------------------------------------------ *
 * Tulis: keputusan reviewer
 * ------------------------------------------------------------------ */

/** POST /v1/memberships/cms/changes/:changeId/approve — setujui & terbitkan. */
export const approveMembershipChangeById = async (
  req: CmsRequest,
  res: Response,
) => {
  const result = await approveMembershipChange(req.cmsSession!, {
    changeId: changeIdFromPath(req),
    expectedEditVersion: body(req).expectedEditVersion,
  });
  return sendSuccess(res, result);
};

/** POST /v1/memberships/cms/changes/:changeId/reject — tolak beralasan. */
export const rejectMembershipChangeById = async (
  req: CmsRequest,
  res: Response,
) => {
  const result = await rejectMembershipChange(req.cmsSession!, {
    changeId: changeIdFromPath(req),
    reason: body(req).reason,
    expectedEditVersion: body(req).expectedEditVersion,
  });
  return sendSuccess(res, result);
};

/**
 * POST /v1/memberships/cms/changes/:changeId/archive
 *
 * Pembatalan eksplisit untuk usulan yang ditinggalkan (draft atau menunggu
 * keputusan), supaya penutupan Periode tidak pernah terblokir selamanya.
 * TIDAK PERNAH mengubah atau menghapus baris `Membership` live.
 */
export const archiveMembershipChangeById = async (
  req: CmsRequest,
  res: Response,
) => {
  const payload = body(req);
  const result = await cancelMembershipChange(req.cmsSession!, {
    changeId: changeIdFromPath(req),
    reason: payload.reason,
    expectedEditVersion: payload.expectedEditVersion,
    enforceOwnership: false,
  });
  return sendSuccess(res, result.change);
};

/*
 * ------------------------------------------------------------------ *
 * Alias kompatibilitas rute lama — SEMUANYA kini berbasis usulan
 * ------------------------------------------------------------------ *
 *
 * Rute `POST /cms/:id/approve` dan `/cms/:id/reject` sebelumnya memakai ID
 * Membership. Sekarang `:id` ditafsirkan sebagai ID USULAN, karena keputusan
 * atas Membership mentah tidak dapat membedakan pengajuan mana yang sedang
 * diputuskan: klik yang tertinggal dapat menerbitkan pengajuan berikutnya.
 * Nama ekspor dipertahankan supaya rute dan uji lifecycle yang ada tetap
 * merujuk ke handler yang sama.
 */

/**
 * Setujui pengajuan manual berdasarkan ID usulan.
 *
 * Tunduk pada lifecycle Periode lewat service, sehingga permintaan pada
 * periode tertutup ditolak dengan pesan hanya-baca yang sama seperti seluruh
 * penulis lain. Koreksi periode tertutup (T14) adalah aksi terpisah.
 */
export const approveMembership = approveMembershipChangeById;

/** Tolak pengajuan manual berdasarkan ID usulan; catatan wajib diisi. */
export const rejectMembership = rejectMembershipChangeById;

/*
 * ------------------------------------------------------------------ *
 * INTEGRASI BATCH IMPOR — SUDAH DISAMBUNG
 * ------------------------------------------------------------------ *
 *
 * Catatan lama di tempat ini melaporkan utang integrasi: jalur batch impor
 * masih menulis baris live secara langsung sehingga entri TERBIT bisa hilang
 * dari halaman publik, `contentVersion` berhenti menjadi jam usang, dan audit
 * ditulis di luar transaksi. **Utang itu sudah dibayar**, dan komentar lama
 * sengaja diganti supaya tidak lagi menyesatkan pembaca berikutnya.
 *
 * Keadaan sekarang di `membership-import.service.ts`:
 *
 *   - `commitMembershipPreview` TIDAK menulis baris live. Setiap baris
 *     UPDATED menyimpan usulan lewat `saveMembershipChangeTx` sehingga isi
 *     terbit tetap utuh sampai Admin menyetujui.
 *   - `transitionMembershipImport` target SUBMITTED mengajukan usulan DRAFT
 *     lewat `submitMembershipChangesTx`; target APPROVED mempromosikannya
 *     lewat `approveMembershipChangesTx` — yang menaikkan `contentVersion`
 *     sebagai bagian dari promosi.
 *   - Audit `IMPORT_*` ditulis DI DALAM transaksi yang sama, jadi tidak ada
 *     catatan persetujuan untuk batch yang batal.
 *   - `purgeMembershipImportReports` tidak lagi menghapus batch yang masih
 *     memegang pekerjaan hidup atau terhubung ke usulan, supaya rantai
 *     berkas → baris → usulan → keputusan tidak putus.
 *   - Batch yang ditolak juga membatalkan usulan anaknya, supaya klaim aktif
 *     tidak tertinggal dan memblokir perbaikan berikutnya pada baris yang sama.
 *
 * Ringkasnya: usulan Awardee kini SATU jalur untuk manual maupun impor, dan
 * berkas ini memakai service yang sama dengan jalur manual.
 */
