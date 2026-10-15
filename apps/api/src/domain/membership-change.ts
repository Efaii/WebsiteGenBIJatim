import {
  MembershipChangeKind,
  MembershipChangeStatus,
  MembershipStatus,
  PublicationStatus,
} from '@prisma/client';
import { ApiError } from '../lib/api-error';

/*
 * Domain Awardee lintas periode (T07 / #121).
 *
 * Aturan yang hidup di sini sengaja bebas I/O supaya bisa diuji tanpa database:
 * bentuk baseline, transisi status usulan, kunci klaim aktif, aturan penulisan
 * manual, dan komposisi direktori prospektif. Semua penulisan tetap dijalankan
 * service di bawah lock Periode yang sama (`period-lifecycle.service`).
 *
 * Kosakata: `Membership` adalah data keanggotaan yang stabil. `MembershipChange`
 * adalah usulan yang melekat padanya. Baris `Membership` TIDAK PERNAH berubah
 * status publikasinya karena draft; hanya persetujuan yang mempromosikannya.
 */

/** Versi bentuk `baselineSnapshot`. Naikkan hanya bila bentuknya berubah. */
export const BASELINE_SNAPSHOT_VERSION = 1;

export const MEMBERSHIP_CHANGE_NAME_MAX = 191;
export const MEMBERSHIP_CHANGE_REASON_MAX = 2000;
/** Batas panjang nilai mentah yang diterima dari transport sebelum normalisasi. */
export const MEMBERSHIP_CHANGE_FIELD_MAX = 4000;

/*
 * NAMED LIMITATION (eskalasi ke koordinator, bukan edit schema).
 *
 * Model `MembershipChange` yang sudah disegel TIDAK memuat `membershipStatus`,
 * sehingga usulan manual hanya membawa empat field konten: nama, jabatan,
 * prodi, dan divisi. Konsekuensinya status `ACTIVE`/`INACTIVE` tidak dapat
 * diajukan lewat review manual pada slice ini; ia hanya berubah lewat koreksi
 * Admin beralasan (T14) yang menaikkan `contentVersion` dan karena itu membuat
 * usulan yang menggantung menjadi usang secara benar.
 *
 * Bila koordinator menambahkan satu field aditif
 * `membershipStatus MembershipStatus @default(ACTIVE)` pada `MembershipChange`,
 * maka cukup: (1) hapus penyaringan `PROPOSABLE_FIELDS` di bawah, (2) ikutkan
 * `membershipStatus` pada `buildMembershipChangeSaveClaim` dan
 * `applyChangeToMembershipTx`. Seluruh sisa modul ini sudah siap.
 */
export const PROPOSABLE_FIELDS = [
  'name',
  'position',
  'studyProgram',
  'divisionId',
] as const;
export type ProposableField = (typeof PROPOSABLE_FIELDS)[number];

/** Status usulan yang masih memegang klaim aktif atas satu Membership. */
export const ACTIVE_CHANGE_STATUSES: readonly MembershipChangeStatus[] = [
  MembershipChangeStatus.DRAFT,
  MembershipChangeStatus.SUBMITTED,
  MembershipChangeStatus.REJECTED,
];

/**
 * Status usulan yang boleh dibatalkan/diarsipkan tanpa memutus baris live.
 *
 * - `DRAFT`: pengaju boleh membatalkan pekerjaannya sendiri.
 * - `SUBMITTED`: hanya Admin Global. Pengaju tidak boleh menarik diam-diam
 *   pengajuan yang sedang ditinjau, tetapi Admin HARUS dapat mengarsipkan
 *   pengajuan terbengkalai — kalau tidak, penutupan Periode bisa terkunci
 *   selamanya oleh antrean yang tidak akan pernah diputuskan.
 */
export const CANCELLABLE_CHANGE_STATUSES: readonly MembershipChangeStatus[] = [
  MembershipChangeStatus.DRAFT,
  MembershipChangeStatus.SUBMITTED,
];

/** Status yang boleh dibatalkan pengaju non-admin (hanya draft miliknya). */
export const OWNER_CANCELLABLE_CHANGE_STATUSES: readonly MembershipChangeStatus[] = [
  MembershipChangeStatus.DRAFT,
];

/**
 * Status yang BENAR-BENAR mengakhiri usulan: klaim aktif dilepas, baris live
 * tidak pernah disentuh, dan histori tetap disimpan.
 *
 * `REJECTED` sengaja TIDAK termasuk. Usulan yang ditolak masih memegang klaim
 * supaya pengaju dapat memperbaiki usulan yang sama dan batch impor tidak dapat
 * menimpa pekerjaan yang sedang diperbaiki; klaim baru dilepas ketika usulan itu
 * disetujui, dibatalkan, atau digantikan. Daftar ini harus tetap sinkron dengan
 * `isTerminalChangeStatus` di bawah — dua definisi "terminal" yang berbeda
 * membuat klaim bisa lepas saat penolakan, yang justru membuka celah tumpang
 * tindih yang ingin dicegah.
 */
export const TERMINAL_CHANGE_STATUSES: readonly MembershipChangeStatus[] = [
  MembershipChangeStatus.APPROVED,
  MembershipChangeStatus.CANCELLED,
];

/**
 * Peran yang boleh menulis Awardee manual. Hanya Sekretaris umum pada
 * Komisariat–Periode penugasannya; Sekretaris divisi tidak diperluas ke
 * administrasi Awardee, dan Admin global memakai alur koreksi terpisah.
 */
export const MANUAL_WRITER_ROLE = 'SEKRETARIS_UMUM' as const;

export const isActiveChangeStatus = (status: MembershipChangeStatus) =>
  ACTIVE_CHANGE_STATUSES.includes(status);

export const isTerminalChangeStatus = (status: MembershipChangeStatus) =>
  TERMINAL_CHANGE_STATUSES.includes(status);

export const isCancellableChangeStatus = (status: MembershipChangeStatus) =>
  CANCELLABLE_CHANGE_STATUSES.includes(status);

export const isOwnerCancellableChangeStatus = (
  status: MembershipChangeStatus,
) => OWNER_CANCELLABLE_CHANGE_STATUSES.includes(status);

/* ------------------------------------------------------------------ *
 * Baseline
 * ------------------------------------------------------------------ */

export type MembershipBaselineSource = {
  id: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
  name: string;
  position: string;
  studyProgram: string;
  publicationStatus: PublicationStatus;
  membershipStatus: MembershipStatus;
  contentVersion: number;
  updatedAt: Date;
};

export type MembershipBaselineSnapshot = {
  schemaVersion: number;
  membershipId: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
  name: string;
  position: string;
  studyProgram: string;
  publicationStatus: PublicationStatus;
  membershipStatus: MembershipStatus;
  contentVersion: number;
  /** Drift legacy: penulis lama yang belum memakai contentVersion. */
  updatedAt: string;
};

/**
 * Snapshot sebelum yang immutable. Dipakai untuk menampilkan before/after di
 * kartu review dan untuk mendeteksi baseline usang tanpa bergantung pada
 * `updatedAt` yang ikut berubah oleh penulisan draft.
 */
export const buildMembershipBaselineSnapshot = (
  membership: MembershipBaselineSource,
): MembershipBaselineSnapshot => ({
  schemaVersion: BASELINE_SNAPSHOT_VERSION,
  membershipId: membership.id,
  commissariatId: membership.commissariatId,
  periodId: membership.periodId,
  divisionId: membership.divisionId,
  name: membership.name,
  position: membership.position,
  studyProgram: membership.studyProgram,
  publicationStatus: membership.publicationStatus,
  membershipStatus: membership.membershipStatus,
  contentVersion: membership.contentVersion,
  updatedAt: membership.updatedAt.toISOString(),
});

/** Baca snapshot yang tersimpan tanpa mempercayai bentuknya begitu saja. */
export const parseMembershipBaselineSnapshot = (
  value: unknown,
): MembershipBaselineSnapshot | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.membershipId !== 'string') return null;
  return {
    schemaVersion:
      typeof raw.schemaVersion === 'number'
        ? raw.schemaVersion
        : BASELINE_SNAPSHOT_VERSION,
    membershipId: raw.membershipId,
    commissariatId:
      typeof raw.commissariatId === 'string' ? raw.commissariatId : '',
    periodId: typeof raw.periodId === 'string' ? raw.periodId : '',
    divisionId: typeof raw.divisionId === 'string' ? raw.divisionId : null,
    name: typeof raw.name === 'string' ? raw.name : '',
    position: typeof raw.position === 'string' ? raw.position : '',
    studyProgram: typeof raw.studyProgram === 'string' ? raw.studyProgram : '',
    publicationStatus: (typeof raw.publicationStatus === 'string'
      ? raw.publicationStatus
      : PublicationStatus.DRAFT) as PublicationStatus,
    membershipStatus: (typeof raw.membershipStatus === 'string'
      ? raw.membershipStatus
      : MembershipStatus.ACTIVE) as MembershipStatus,
    contentVersion:
      typeof raw.contentVersion === 'number' ? raw.contentVersion : 0,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
};

/**
 * Apakah usulan masih dapat dipromosikan di atas baris live saat ini?
 *
 * Versi konten diperiksa lebih dulu; snapshot field/status menjadi jaring
 * pengaman untuk penulis legacy yang belum menaikkan `contentVersion`.
 * Perbandingan sengaja TIDAK memakai `updatedAt` sebagai penentu tunggal:
 * setiap simpan draft menaikkannya, sehingga usulan yang sehat akan selalu
 * tampak usang dan penerbitan yang sah akan selalu ditolak.
 */
export const detectBaselineDrift = (input: {
  change: {
    membershipId: string;
    baselineContentVersion: number;
    baselineSnapshot: unknown;
  };
  current: MembershipBaselineSource;
}): { stale: boolean; reasons: string[] } => {
  const reasons: string[] = [];
  if (input.change.baselineContentVersion !== input.current.contentVersion)
    reasons.push('CONTENT_VERSION_CHANGED');

  const snapshot = parseMembershipBaselineSnapshot(
    input.change.baselineSnapshot,
  );
  if (snapshot) {
    if (snapshot.membershipId !== input.current.id)
      reasons.push('SNAPSHOT_MEMBERSHIP_MISMATCH');
    if (
      snapshot.commissariatId !== input.current.commissariatId ||
      snapshot.periodId !== input.current.periodId
    )
      reasons.push('SNAPSHOT_SCOPE_CHANGED');
    if (
      snapshot.name !== input.current.name ||
      snapshot.position !== input.current.position ||
      snapshot.studyProgram !== input.current.studyProgram ||
      (snapshot.divisionId ?? null) !== (input.current.divisionId ?? null) ||
      snapshot.membershipStatus !== input.current.membershipStatus ||
      snapshot.publicationStatus !== input.current.publicationStatus
    )
      reasons.push('SNAPSHOT_FIELDS_CHANGED');
  }

  const unique = [...new Set(reasons)];
  return { stale: unique.length > 0, reasons: unique };
};

/* ------------------------------------------------------------------ *
 * Klaim (compare-and-set)
 * ------------------------------------------------------------------ */

/**
 * Kunci klaim aktif satu-usulan-per-Membership.
 *
 * Kolom unik `activeMembershipKey` diisi `membershipId` selama usulan aktif dan
 * dikosongkan (`null`) begitu usulan menjadi terminal. MySQL mengizinkan banyak
 * `NULL` pada kolom unik, jadi pelepasan klaim tidak pernah bentrok.
 */
export const buildActiveMembershipKey = (membershipId: string) => membershipId;

/**
 * Klaim transisi status dengan status harapan.
 *
 * `where` memuat status yang diharapkan dan `editVersion` yang dipegang klien,
 * sehingga dua admin yang memutuskan usulan yang sama bersamaan tidak
 * sama-sama menang: klaim kedua membaca nilai yang sudah berubah dan
 * menghasilkan `count` 0 (409), bukan promosi ganda. Diekspor agar kontraknya
 * dapat diuji tanpa database.
 */
export const buildMembershipChangeDecisionClaim = (input: {
  changeId: string;
  expectedStatus: MembershipChangeStatus;
  nextStatus: MembershipChangeStatus;
  expectedEditVersion?: number;
  reviewerAccountId?: string | null;
  rejectionReason?: string | null;
  now?: Date;
}) => {
  const now = input.now ?? new Date();
  return {
    where: {
      id: input.changeId,
      status: input.expectedStatus,
      ...(input.expectedEditVersion === undefined
        ? {}
        : { editVersion: input.expectedEditVersion }),
    },
    data: {
      status: input.nextStatus,
      rejectionReason:
        input.nextStatus === MembershipChangeStatus.REJECTED
          ? (input.rejectionReason ?? null)
          : null,
      ...(input.reviewerAccountId === undefined
        ? {}
        : { reviewerAccountId: input.reviewerAccountId }),
      reviewedAt:
        input.nextStatus === MembershipChangeStatus.DRAFT ? null : now,
      /*
       * Klaim aktif dilepas HANYA saat usulan menjadi terminal. Penolakan masih
       * memegang klaim supaya pengaju dapat memperbaiki usulan yang sama dan
       * batch impor tidak dapat menimpa pekerjaan yang sedang diperbaiki.
       */
      ...(TERMINAL_CHANGE_STATUSES.includes(input.nextStatus)
        ? { activeMembershipKey: null }
        : {}),
      ...(input.nextStatus === MembershipChangeStatus.APPROVED
        ? { appliedAt: now }
        : {}),
      ...(input.nextStatus === MembershipChangeStatus.CANCELLED
        ? { cancelledAt: now }
        : {}),
    },
  };
};

/**
 * Klaim simpan draft dengan CAS `editVersion`.
 *
 * Tanpa `expectedEditVersion` permintaan ditolak: tab editor yang tertinggal
 * tidak boleh menimpa simpanan yang lebih baru.
 */
export const buildMembershipChangeSaveClaim = (input: {
  changeId: string;
  expectedEditVersion: number;
  fields: {
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  };
  expectedStatus?: MembershipChangeStatus;
}) => ({
  where: {
    id: input.changeId,
    editVersion: input.expectedEditVersion,
    ...(input.expectedStatus ? { status: input.expectedStatus } : {}),
  },
  data: {
    name: input.fields.name,
    position: input.fields.position,
    studyProgram: input.fields.studyProgram,
    divisionId: input.fields.divisionId,
    editVersion: { increment: 1 },
  },
});

/**
 * Klaim pemulihan `REJECTED` -> `DRAFT`.
 *
 * Dipakai saat pengaju memperbaiki usulan yang ditolak: hasil penolakan
 * sebelumnya tetap tersimpan pada baris yang sama (`rejectionReason`
 * dikosongkan hanya setelah nilainya sudah tercatat di audit), dan field
 * diperbarui dengan CAS versi supaya tab lama tidak dapat memulihkan usulan
 * yang sudah bergerak.
 */
export const buildMembershipChangeReopenClaim = (input: {
  changeId: string;
  expectedEditVersion: number;
  fields: {
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  };
}) => ({
  where: {
    id: input.changeId,
    status: MembershipChangeStatus.REJECTED,
    editVersion: input.expectedEditVersion,
  },
  data: {
    name: input.fields.name,
    position: input.fields.position,
    studyProgram: input.fields.studyProgram,
    divisionId: input.fields.divisionId,
    status: MembershipChangeStatus.DRAFT,
    rejectionReason: null,
    editVersion: { increment: 1 },
  },
});

/** Klaim pengajuan: hanya draft yang dapat diajukan. */
export const buildMembershipChangeSubmitClaim = (input: {
  changeId: string;
  expectedEditVersion: number;
  now?: Date;
}) => ({
  where: {
    id: input.changeId,
    status: MembershipChangeStatus.DRAFT,
    editVersion: input.expectedEditVersion,
  },
  data: {
    status: MembershipChangeStatus.SUBMITTED,
    submittedAt: input.now ?? new Date(),
    rejectionReason: null,
  },
});

/** Klaim pembatalan/pengarsipan usulan yang ditinggalkan. */
export const buildMembershipChangeCancelClaim = (input: {
  changeId: string;
  expectedStatus: MembershipChangeStatus;
  expectedEditVersion?: number;
  reason: string;
  now?: Date;
}) => ({
  where: {
    id: input.changeId,
    status: input.expectedStatus,
    ...(input.expectedEditVersion === undefined
      ? {}
      : { editVersion: input.expectedEditVersion }),
  },
  data: {
    status: MembershipChangeStatus.CANCELLED,
    cancellationReason: input.reason,
    cancelledAt: input.now ?? new Date(),
    activeMembershipKey: null,
  },
});

/**
 * Klaim promosi baris live saat persetujuan.
 *
 * `contentVersion` menjadi predikat CAS: bila penulis live lain sudah menaikkan
 * versi di antara pembacaan dan penulisan, `count` 0 membatalkan seluruh
 * transaksi usulan (klaim, audit, promosi) — tidak ada penerbitan ganda.
 */
export const buildMembershipPromotionClaim = (input: {
  membershipId: string;
  expectedContentVersion: number;
  fields: {
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  };
}) => ({
  where: { id: input.membershipId, contentVersion: input.expectedContentVersion },
  data: {
    name: input.fields.name,
    position: input.fields.position,
    studyProgram: input.fields.studyProgram,
    divisionId: input.fields.divisionId,
    publicationStatus: PublicationStatus.PUBLISHED,
    rejectionReason: null,
    contentVersion: { increment: 1 },
  },
});

/* ------------------------------------------------------------------ *
 * Validasi
 * ------------------------------------------------------------------ */

export type MembershipChangeFieldInput = {
  name?: unknown;
  position?: unknown;
  studyProgram?: unknown;
  divisionId?: unknown;
};

export type NormalizedMembershipChangeFields = {
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
};

/**
 * Normalisasi + validasi bentuk field usulan.
 *
 * Draft boleh tidak lengkap, jadi string kosong sah untuk disimpan. Pengajuan
 * memakai `assertSubmittableFields` untuk mewajibkan nilai terisi; dengan
 * begitu "simpan draft" tidak dipaksa mengarang data. `null` divisi adalah
 * keadaan yang sah dan TIDAK pernah diganti divisi fiktif.
 */
export const normalizeMembershipChangeFields = (
  input: MembershipChangeFieldInput,
  options: { requireComplete?: boolean } = {},
): NormalizedMembershipChangeFields => {
  const errors: Record<string, string[]> = {};

  const read = (value: unknown, field: string): string => {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') {
      errors[field] = ['INVALID_TYPE'];
      return '';
    }
    if (value.length > MEMBERSHIP_CHANGE_FIELD_MAX) {
      errors[field] = ['TOO_LONG'];
      return '';
    }
    const trimmed = value.trim();
    if (trimmed.length > MEMBERSHIP_CHANGE_NAME_MAX) {
      errors[field] = [`MAX_${MEMBERSHIP_CHANGE_NAME_MAX}`];
      return '';
    }
    if (options.requireComplete && !trimmed) {
      errors[field] = ['REQUIRED'];
      return '';
    }
    return trimmed;
  };

  const name = read(input.name, 'name');
  const position = read(input.position, 'position');
  const studyProgram = read(input.studyProgram, 'studyProgram');

  let divisionId: string | null = null;
  if (
    input.divisionId !== undefined &&
    input.divisionId !== null &&
    input.divisionId !== ''
  ) {
    if (typeof input.divisionId !== 'string') {
      errors.divisionId = ['INVALID_TYPE'];
    } else if (input.divisionId.length > 191) {
      errors.divisionId = ['TOO_LONG'];
    } else {
      divisionId = input.divisionId.trim() || null;
    }
  }

  if (Object.keys(errors).length > 0)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Data Awardee tidak valid. Periksa kolom yang ditandai.',
      400,
      errors,
    );

  return { name, position, studyProgram, divisionId };
};

/** Field wajib saat diajukan; draft tidak dipaksa lengkap. */
export const assertSubmittableFields = (
  fields: Pick<
    NormalizedMembershipChangeFields,
    'name' | 'position' | 'studyProgram'
  >,
) => {
  const errors: Record<string, string[]> = {};
  if (!fields.name.trim()) errors.name = ['REQUIRED'];
  if (!fields.position.trim()) errors.position = ['REQUIRED'];
  if (!fields.studyProgram.trim()) errors.studyProgram = ['REQUIRED'];
  if (Object.keys(errors).length > 0)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Lengkapi nama, jabatan, dan program studi sebelum mengajukan.',
      400,
      errors,
    );
};

export const normalizeChangeReason = (
  value: unknown,
  field: 'rejectionReason' | 'cancellationReason',
): string => {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason)
    throw new ApiError(
      'VALIDATION_ERROR',
      field === 'rejectionReason'
        ? 'Catatan penolakan wajib diisi.'
        : 'Alasan pembatalan wajib diisi.',
      400,
      { [field]: ['REQUIRED'] },
    );
  if (reason.length > MEMBERSHIP_CHANGE_REASON_MAX)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Catatan terlalu panjang (maksimal 2000 karakter).',
      400,
      { [field]: ['MAX_2000'] },
    );
  return reason;
};

/** `requestKey` idempotensi: harus UUID canonical bila dikirim klien. */
export const normalizeRequestKey = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string')
    throw new ApiError('VALIDATION_ERROR', 'operationId tidak valid.', 400, {
      operationId: ['INVALID_TYPE'],
    });
  const key = value.trim();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)
  )
    throw new ApiError('VALIDATION_ERROR', 'operationId tidak valid.', 400, {
      operationId: ['INVALID_UUID'],
    });
  return key;
};

/**
 * Kunci permintaan idempotensi yang mengikat pelaku terautentikasi.
 *
 * ID dari klien tidak pernah menjadi kapabilitas: kunci selalu diawali ID akun
 * sehingga akun lain tidak dapat memakai ulang (atau menebak) kunci milik akun
 * lain untuk mengambil alih hasilnya.
 */
export const buildRequestKey = (accountId: string, operationId: string) =>
  `${accountId}:${operationId}`;

/* ------------------------------------------------------------------ *
 * Edit version
 * ------------------------------------------------------------------ */

export const normalizeExpectedEditVersion = (
  value: unknown,
  field = 'expectedEditVersion',
): number | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0)
    throw new ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
      [field]: ['INVALID_VERSION'],
    });
  return parsed;
};

/** Pesan konflik yang dapat ditindaklanjuti operator tanpa membocorkan data. */
export const staleEditConflict = () =>
  new ApiError(
    'CONFLICT',
    'Usulan ini sudah berubah sejak terakhir dimuat. Muat ulang data sebelum menyimpan lagi.',
    409,
    { change: ['STALE_EDIT'] },
  );

export const activeChangeConflict = (kind: 'manual' | 'import') =>
  new ApiError(
    'CONFLICT',
    kind === 'import'
      ? 'Awardee ini sudah memiliki usulan yang sedang diproses. Selesaikan atau batalkan usulan itu sebelum batch impor menyentuhnya.'
      : 'Awardee ini sudah memiliki usulan aktif. Selesaikan, batalkan, atau lanjutkan usulan tersebut alih-alih membuat yang baru.',
    409,
    { change: ['ACTIVE_CHANGE_EXISTS'] },
  );

export const baselineStaleConflict = (reasons: string[]) =>
  new ApiError(
    'CONFLICT',
    'Data Awardee sudah berubah setelah usulan ini dibuat, jadi isinya tidak lagi di atas versi terbit saat ini. Muat ulang lalu perbaiki usulan sebelum diterbitkan.',
    409,
    { change: ['BASELINE_STALE'], reason: reasons },
  );

export const changeNotFound = () =>
  new ApiError('NOT_FOUND', 'Usulan Awardee tidak ditemukan.', 404);

/* ------------------------------------------------------------------ *
 * Komposisi direktori prospektif
 * ------------------------------------------------------------------ */

export type ProspectiveMembershipRow = {
  membershipId: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
  divisionName: string | null;
  membershipStatus: MembershipStatus;
  /** Datang dari baris live yang sudah ada. */
  live: boolean;
  /** Diubah oleh usulan yang di-overlay (belum terbit). */
  proposed: boolean;
  changeIds: string[];
  publicationStatus: PublicationStatus;
  /** True bila baris benar-benar akan tampil di direktori publik. */
  eligible: boolean;
};

export type ApplyOverlayInput = {
  changeId: string;
  membershipId: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
};

/**
 * Susun direktori prospektif: baris live yang memenuhi syarat publik, lalu
 * overlay usulan berdasarkan ID Membership yang stabil.
 *
 * Hasilnya adalah HASIL AKHIR YANG DIHARAPKAN bila seluruh usulan yang
 * di-overlay diterbitkan — bukan tabel input mentah. Karena itu:
 *
 * - kelayakan publik (ACTIVE + PUBLISHED) dinilai SETELAH overlay, sehingga
 *   usulan baru (CREATE) muncul persis seperti wujudnya nanti, dan usulan atas
 *   baris yang tidak lagi layak ikut hilang;
 * - setiap baris membawa `proposed`/`live`, dan pemanggil WAJIB menandai baris
 *   `proposed` sebagai belum diterbitkan — pratinjau yang mencampurnya tanpa
 *   penanda akan menyesatkan operator;
 * - baris yang terlihat operator tetapi TIDAK akan menjadi publik tetap
 *   dilaporkan terpisah (`pendingRows`), bukan dibuang diam-diam;
 * - nama tidak pernah dipakai sebagai identitas: dua orang bernama sama tetap
 *   dua baris terpisah.
 */
export const composeProspectiveDirectory = <
  T extends {
    id: string;
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
    membershipStatus: MembershipStatus;
    publicationStatus: PublicationStatus;
  },
>(input: {
  live: T[];
  changes: ApplyOverlayInput[];
  divisionNames: Map<string, string>;
}): {
  rows: ProspectiveMembershipRow[];
  eligibleRows: ProspectiveMembershipRow[];
  pendingRows: ProspectiveMembershipRow[];
  appliedChangeIds: string[];
  eligibleCount: number;
  notEligibleCount: number;
} => {
  const byMembership = new Map<
    string,
    { base: T | null; change: ApplyOverlayInput | null; changeIds: string[] }
  >();

  for (const membership of input.live)
    byMembership.set(membership.id, {
      base: membership,
      change: null,
      changeIds: [],
    });

  const appliedChangeIds: string[] = [];
  for (const change of input.changes) {
    const entry = byMembership.get(change.membershipId) ?? {
      base: null,
      change: null,
      changeIds: [],
    };
    entry.change = change;
    entry.changeIds = [...entry.changeIds, change.changeId];
    byMembership.set(change.membershipId, entry);
    appliedChangeIds.push(change.changeId);
  }

  const all: ProspectiveMembershipRow[] = [];
  for (const [membershipId, entry] of byMembership) {
    const divisionId =
      entry.change?.divisionId ?? entry.base?.divisionId ?? null;
    const membershipStatus =
      entry.base?.membershipStatus ?? MembershipStatus.ACTIVE;
    /*
     * Usulan BELUM diterbitkan. Pratinjau langsung menyusun versi prospektif,
     * tetapi kelayakan publik harus tetap jujur: baris yang hanya berasal dari
     * usulan tidak boleh dihitung "terbit" — kalau tidak, pratinjau menjanjikan
     * sesuatu yang belum ada di halaman publik. Kelayakannya karena itu
     * mengikuti status publikasi baris dasar (usulan atas baris yang sudah
     * terbit tetap layak, dengan isi yang diusulkan).
     */
    const basePublicationStatus =
      entry.base?.publicationStatus ?? PublicationStatus.DRAFT;
    const publicationStatus = entry.change
      ? entry.base
        ? basePublicationStatus
        : PublicationStatus.DRAFT
      : basePublicationStatus;
    all.push({
      membershipId,
      name: entry.change?.name ?? entry.base?.name ?? '',
      position: entry.change?.position ?? entry.base?.position ?? '',
      studyProgram:
        entry.change?.studyProgram ?? entry.base?.studyProgram ?? '',
      divisionId,
      /*
       * `divisionName` memakai placeholder `'-'` yang SAMA dengan proyeksi
       * publik (`public-membership`). Pratinjau harus menampilkan apa yang nanti
       * dilihat pengunjung; membiarkan `null` membuat pratinjau dan halaman
       * publik berbeda untuk anggota tanpa Divisi.
       */
      divisionName: divisionId
        ? (input.divisionNames.get(divisionId) ?? '-')
        : '-',
      membershipStatus,
      live: Boolean(entry.base),
      proposed: Boolean(entry.change),
      changeIds: entry.changeIds,
      publicationStatus,
      // Kelayakan publik dinilai SETELAH overlay, tetapi hanya baris dasar yang
      // sudah terbit yang layak; usulan tidak pernah menaikkan kelayakan.
      eligible:
        membershipStatus === MembershipStatus.ACTIVE &&
        publicationStatus === PublicationStatus.PUBLISHED,
    });
  }

  const byName = (left: ProspectiveMembershipRow, right: ProspectiveMembershipRow) =>
    left.name.localeCompare(right.name, 'id') ||
    left.membershipId.localeCompare(right.membershipId);

  const eligibleRows = all.filter((row) => row.eligible).sort(byName);
  /*
   * Baris yang TIDAK akan tampil publik tetap dilaporkan, bukan dibuang:
   * pratinjau harus dapat menjelaskan kepada operator mengapa sebuah baris
   * yang ia lihat di CMS tidak muncul di direktori. `proposed` menandai baris
   * yang datang dari usulan, sehingga pemanggil dapat memisahkan "usulan yang
   * belum terbit" dari "baris lama yang memang tidak layak publik".
   */
  const pendingRows = all.filter((row) => !row.eligible).sort(byName);

  return {
    rows: all,
    eligibleRows,
    pendingRows,
    appliedChangeIds,
    eligibleCount: eligibleRows.length,
    notEligibleCount: all.length - eligibleRows.length,
  };
};

/** Label sebelum/sesudah untuk kartu review dan halaman histori usulan. */
export type MembershipChangeDiffRow = {
  field: 'name' | 'position' | 'studyProgram' | 'division';
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

export const buildMembershipChangeDiff = (input: {
  baseline: unknown;
  proposed: {
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  };
  baselineDivisionName?: string | null;
  proposedDivisionName?: string | null;
}): MembershipChangeDiffRow[] => {
  const baseline = parseMembershipBaselineSnapshot(input.baseline);
  const before = {
    name: baseline?.name ?? '',
    position: baseline?.position ?? '',
    studyProgram: baseline?.studyProgram ?? '',
    division: input.baselineDivisionName ?? null,
  };
  const after = {
    name: input.proposed.name,
    position: input.proposed.position,
    studyProgram: input.proposed.studyProgram,
    division: input.proposedDivisionName ?? null,
  };
  return [
    {
      field: 'name',
      label: 'Nama',
      before: before.name,
      after: after.name,
      changed: before.name !== after.name,
    },
    {
      field: 'position',
      label: 'Jabatan',
      before: before.position,
      after: after.position,
      changed: before.position !== after.position,
    },
    {
      field: 'division',
      label: 'Divisi',
      before: before.division ?? 'Tanpa divisi',
      after: after.division ?? 'Tanpa divisi',
      changed: (before.division ?? null) !== (after.division ?? null),
    },
    {
      field: 'studyProgram',
      label: 'Program studi',
      before: before.studyProgram,
      after: after.studyProgram,
      changed: before.studyProgram !== after.studyProgram,
    },
  ];
};

/**
 * Apakah sebuah usulan relevan sebagai bagian dari komposisi prospektif.
 * Usulan yang dibatalkan atau sudah digantikan tidak pernah di-overlay.
 */
export const isProspectiveChange = (change: {
  status: MembershipChangeStatus;
  cancelledAt: Date | null;
  supersededAt: Date | null;
}) =>
  change.status !== MembershipChangeStatus.CANCELLED &&
  change.cancelledAt === null &&
  change.supersededAt === null;

export const changeKindLabel = (kind: MembershipChangeKind) =>
  kind === MembershipChangeKind.CREATE ? 'Entri baru' : 'Perubahan data';

export const changeStatusLabel = (status: MembershipChangeStatus): string => {
  switch (status) {
    case MembershipChangeStatus.DRAFT:
      return 'Draft';
    case MembershipChangeStatus.SUBMITTED:
      return 'Menunggu persetujuan';
    case MembershipChangeStatus.APPROVED:
      return 'Diterbitkan';
    case MembershipChangeStatus.REJECTED:
      return 'Ditolak';
    case MembershipChangeStatus.CANCELLED:
      return 'Dibatalkan';
    default:
      return status;
  }
};
