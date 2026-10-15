/*
 * Domain murni untuk pengelolaan master data Komisariat → Periode → Divisi.
 *
 * Berkas ini sengaja bebas I/O (tanpa Prisma/Express) supaya aturan yang
 * menentukan keberhasilan operasi dapat diuji sebagai fungsi murni:
 * perencanaan salin Divisi, penolakan salin antar-scope, kesiapan periode
 * untuk impor, dan perumusan alasan sebuah Periode/Divisi masih dipakai.
 */

/** Panjang maksimum kolom `Division.name`/`Division.nameKey` (VarChar(191)). */
export const DIVISION_NAME_MAX_LENGTH = 191;

/**
 * Nama tampilan Divisi: buang spasi tepi dan rapatkan spasi berlebih.
 *
 * Huruf besar/kecil dan tanda baca dipertahankan karena nama resmi setempat
 * adalah nama tampilan yang mengikat. Hanya perbedaan yang tidak terlihat mata
 * (spasi ganda, tab, spasi tak-putus) yang diseragamkan.
 */
export const normalizeDivisionDisplayName = (name: string): string =>
  name.replace(/\s+/g, ' ').trim();

/**
 * Kunci perbandingan nama Divisi dalam satu Komisariat–Periode.
 *
 * Dibandingkan tanpa peduli huruf besar/kecil karena collation MySQL yang
 * dipakai tabel (`utf8mb4_*_ci`) juga tidak membedakannya; dua nama yang hanya
 * beda kapitalisasi akan melanggar unique index yang sama. Kunci ini TIDAK
 * pernah dipakai lintas Komisariat: nama Divisi adalah milik scope
 * komisariat-periode (lihat CONTEXT.md) dan tidak dinormalisasi global.
 */
export const divisionNameKey = (name: string): string =>
  normalizeDivisionDisplayName(name).toLowerCase();

/** Nama lama; tetap diekspor supaya pemanggil dan test lama tidak putus. */
export const normalizeDivisionName = divisionNameKey;

/** Masalah nama Divisi yang harus ditolak sebelum menyentuh database. */
export type DivisionNameProblem =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'INVALID_CHARACTERS';

export type DivisionNameInspection = {
  /** Nama tampilan yang akan disimpan (spasi tepi/ganda sudah dirapikan). */
  name: string;
  nameKey: string;
  problem: DivisionNameProblem | null;
};

const DIVISION_NAME_FORBIDDEN =
  /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/;

/**
 * Periksa nama Divisi: kosong, kepanjangan, atau memuat karakter kendali.
 *
 * Dipakai bersama oleh create, rename, salin, dan backfill supaya validasi
 * tidak berbeda antar jalur tulis.
 */
export const inspectDivisionName = (raw: string): DivisionNameInspection => {
  const name = normalizeDivisionDisplayName(raw);
  const nameKey = divisionNameKey(name);
  if (!name) return { name, nameKey, problem: 'EMPTY' };
  // Setelah spasi dirapikan, karakter kendali yang tersisa bukan whitespace.
  if (DIVISION_NAME_FORBIDDEN.test(name))
    return { name, nameKey, problem: 'INVALID_CHARACTERS' };
  if (name.length > DIVISION_NAME_MAX_LENGTH)
    return { name, nameKey, problem: 'TOO_LONG' };
  return { name, nameKey, problem: null };
};

export const DIVISION_NAME_PROBLEM_MESSAGES: Record<
  DivisionNameProblem,
  string
> = {
  EMPTY: 'Nama Divisi wajib diisi.',
  TOO_LONG: `Nama Divisi maksimal ${DIVISION_NAME_MAX_LENGTH} karakter.`,
  INVALID_CHARACTERS:
    'Nama Divisi memuat karakter yang tidak didukung. Gunakan huruf, angka, spasi, dan tanda baca biasa.',
};

export type DivisionCopyPlan = {
  /** Nama unik yang belum ada di periode tujuan dan perlu dibuat. */
  toCreate: string[];
  /** Nama sumber yang dilewati: sudah ada di tujuan atau duplikat di sumber. */
  skipped: string[];
  /** Pasangan (nama tampilan, kunci) untuk setiap nama yang perlu dibuat. */
  create: Array<{ name: string; nameKey: string }>;
  /** Jumlah baris sumber yang dilewati karena invalid/kosong. */
  ignoredInvalid: number;
};

/**
 * Rencana salin Divisi dari daftar nama sumber ke daftar nama tujuan.
 *
 * Idempoten secara desain: nama yang sudah ada di periode tujuan tidak
 * dihasilkan ulang, dan dua baris sumber dengan nama sama hanya menghasilkan
 * satu pembuatan. Tidak ada nama yang dikarang — keluaran selalu berasal dari
 * nama sumber yang sudah ada. Nama yang tidak lolos validasi dilewati dan
 * dihitung, bukan ditulis apa adanya.
 */
export const planDivisionCopy = (
  sourceNames: readonly string[],
  existingTargetNames: readonly string[],
): DivisionCopyPlan => {
  const existing = new Set(
    existingTargetNames.map(divisionNameKey).filter(Boolean),
  );
  const planned = new Set<string>();
  const toCreate: string[] = [];
  const create: DivisionCopyPlan['create'] = [];
  const skipped: string[] = [];
  let ignoredInvalid = 0;

  for (const rawName of sourceNames) {
    const inspection = inspectDivisionName(rawName);
    if (inspection.problem) {
      ignoredInvalid++;
      continue;
    }
    if (existing.has(inspection.nameKey) || planned.has(inspection.nameKey)) {
      skipped.push(inspection.name);
      continue;
    }
    planned.add(inspection.nameKey);
    toCreate.push(inspection.name);
    create.push({ name: inspection.name, nameKey: inspection.nameKey });
  }

  return { toCreate, skipped, create, ignoredInvalid };
};

/** Alasan sebuah permintaan salin Divisi ditolak sebelum menyentuh database. */
export type PeriodCopyRejection = 'SAME_PERIOD' | 'DIFFERENT_COMMISSARIAT';

export const PERIOD_COPY_REJECTION_MESSAGES: Record<PeriodCopyRejection, string> =
  {
    SAME_PERIOD:
      'Periode sumber dan periode tujuan sama; salin Divisi hanya masuk akal dari periode lain.',
    DIFFERENT_COMMISSARIAT:
      'Periode sumber berasal dari komisariat berbeda. Divisi hanya boleh disalin di dalam komisariat yang sama.',
  };

/**
 * Periksa apakah salin Divisi target ← sumber boleh dijalankan.
 *
 * Mengembalikan alasan penolakan, atau `null` bila permintaan sah. Periode
 * sumber dan tujuan wajib berbeda dan wajib milik komisariat yang sama.
 */
export const validatePeriodCopy = (input: {
  targetPeriodId: string;
  sourcePeriodId: string;
  targetCommissariatId: string;
  sourceCommissariatId: string;
}): PeriodCopyRejection | null => {
  if (input.sourcePeriodId === input.targetPeriodId) return 'SAME_PERIOD';
  if (input.sourceCommissariatId !== input.targetCommissariatId)
    return 'DIFFERENT_COMMISSARIAT';
  return null;
};

/**
 * Apakah sebuah Periode siap dipakai impor Awardee.
 *
 * Impor memetakan kolom `Divisi` berkas ke Divisi scope, jadi Periode tanpa
 * Divisi selalu menghasilkan setiap baris `UNMAPPED_DIVISION`. Jumlah tak
 * diketahui juga dianggap belum dapat dipastikan siap.
 */
export const isPeriodReadyForImport = (divisionCount: number): boolean =>
  divisionCount > 0;

export type PeriodUsageCounts = {
  divisions: number;
  memberships: number;
  programs: number;
  importPreviews: number;
  assignments: number;
  importAliases: number;
};

const countLabel = (count: number, label: string) => `${count} ${label}`;

/** Ringkasan pemakai Periode yang menghalangi penghapusan; `null` bila kosong. */
export const describePeriodUsage = (
  counts: PeriodUsageCounts,
): string | null => {
  const parts: string[] = [];
  if (counts.divisions > 0)
    parts.push(countLabel(counts.divisions, 'Divisi'));
  if (counts.memberships > 0)
    parts.push(countLabel(counts.memberships, 'Awardee/Membership'));
  if (counts.programs > 0)
    parts.push(countLabel(counts.programs, 'Program Kerja'));
  if (counts.importPreviews > 0)
    parts.push(countLabel(counts.importPreviews, 'pratinjau impor'));
  if (counts.assignments > 0)
    parts.push(countLabel(counts.assignments, 'penugasan akun CMS'));
  if (counts.importAliases > 0)
    parts.push(countLabel(counts.importAliases, 'alias pemetaan impor'));
  return parts.length > 0 ? parts.join(', ') : null;
};

export type DivisionUsageCounts = {
  memberships: number;
  programs: number;
  assignments: number;
  importAliases: number;
  /**
   * Baris pratinjau impor yang memetakan ke Divisi ini
   * (`MembershipImportRow.mappedDivisionId`). Kolom ini bukan foreign key,
   * sehingga hitungannya harus eksplisit supaya pratinjau/pemetaan lama tidak
   * menggantung setelah Divisi dihapus.
   */
  importRows?: number;
  /** Histori keputusan Awardee (`MembershipChange`) yang menunjuk Divisi ini. */
  membershipChanges?: number;
};

/** Ringkasan pemakai Divisi yang menghalangi penghapusan; `null` bila kosong. */
export const describeDivisionUsage = (
  counts: DivisionUsageCounts,
): string | null => {
  const parts: string[] = [];
  if (counts.memberships > 0)
    parts.push(countLabel(counts.memberships, 'Awardee/Membership'));
  if (counts.programs > 0)
    parts.push(countLabel(counts.programs, 'Program Kerja'));
  if (counts.assignments > 0)
    parts.push(countLabel(counts.assignments, 'penugasan akun CMS'));
  if (counts.importAliases > 0)
    parts.push(countLabel(counts.importAliases, 'alias pemetaan impor'));
  if ((counts.importRows ?? 0) > 0)
    parts.push(countLabel(counts.importRows ?? 0, 'baris pratinjau impor'));
  if ((counts.membershipChanges ?? 0) > 0)
    parts.push(
      countLabel(counts.membershipChanges ?? 0, 'histori keputusan Awardee'),
    );
  return parts.length > 0 ? parts.join(', ') : null;
};

/** Satu kandidat pembanding nama Divisi di dalam satu scope tulis. */
export type DivisionNameOwner = {
  id: string;
  name: string;
  /** `null` berarti baris warisan yang belum di-backfill. */
  nameKey: string | null;
};

export type DivisionNameConflict =
  | { kind: 'MISMATCH'; matched: DivisionNameOwner }
  | { kind: 'LEGACY_KEY'; orphan: DivisionNameOwner };

/** Kunci efektif: kunci tersimpan, atau kunci turunan untuk baris warisan. */
export const effectiveDivisionNameKey = (owner: {
  name: string;
  nameKey: string | null;
}): string => owner.nameKey ?? divisionNameKey(owner.name);

/**
 * Cari Divisi lain pada scope yang sama yang sudah memakai nama ini.
 *
 * Sepenuhnya murni supaya aturan identitas/duplikat dapat diuji tanpa database.
 * Dua kandidat dibedakan dengan sengaja:
 * - `MISMATCH`: ada baris dengan kunci sama DAN nama tampilan berbeda. Hanya
 *   baris seperti inilah yang benar-benar menyalahkan permintaan baru.
 * - `LEGACY_KEY`: semua baris berkunci sama memakai nama tampilan yang persis
 *   sama, tetapi baris warisan itu belum punya kunci. Backfill yang belum
 *   dijalankan tidak boleh membuat admin gagal menyimpan, karena baris warisan
 *   itu justru yang dirapikan; keputusan akhirnya tetap milik unique index.
 *
 * `ignoreId` dipakai saat rename supaya Divisi tidak dianggap bentrok dengan
 * dirinya sendiri.
 */
export const findDivisionNameConflict = (input: {
  name: string;
  nameKey: string;
  candidates: readonly DivisionNameOwner[];
  ignoreId?: string | null;
}): DivisionNameConflict | null => {
  const display = normalizeDivisionDisplayName(input.name);
  const sameKey = input.candidates.filter(
    (candidate) =>
      candidate.id !== input.ignoreId &&
      effectiveDivisionNameKey(candidate) === input.nameKey,
  );
  if (sameKey.length === 0) return null;
  const mismatch = sameKey.find(
    (candidate) => normalizeDivisionDisplayName(candidate.name) !== display,
  );
  if (mismatch) return { kind: 'MISMATCH', matched: mismatch };
  const legacy = sameKey.find((candidate) => candidate.nameKey === null);
  if (legacy) return { kind: 'LEGACY_KEY', orphan: legacy };
  return { kind: 'MISMATCH', matched: sameKey[0] };
};

export const DIVISION_DUPLICATE_MESSAGE = (name: string, periodLabel: string) =>
  `Divisi "${name}" sudah ada pada periode ${periodLabel}. Nama Divisi dibandingkan tanpa membedakan huruf besar/kecil dan spasi berlebih di dalam komisariat-periode yang sama.`;

export const DIVISION_RENAME_CONFLICT_MESSAGE = (name: string, periodLabel: string) =>
  `Nama "${name}" sudah dipakai Divisi lain pada periode ${periodLabel}. Divisi tidak digabung atau diganti namanya secara diam-diam; pilih nama resmi yang berbeda.`;

export const DIVISION_STALE_WRITE_MESSAGE =
  'Divisi berubah sejak daftar dimuat. Muat ulang daftar sebelum menyimpan supaya nama resmi tidak tertimpa.';

export const DIVISION_RELOCATION_MESSAGE =
  'Divisi tidak dapat dipindahkan ke komisariat atau periode lain. Identitas Divisi terikat pada satu Komisariat–Periode.';

/** Kesiapan satu Divisi untuk menerima akun Sekretaris divisi. */
export type DivisionAccountState = {
  divisionId: string;
  /** Akun scoped aktif/approved yang sudah menunjuk Divisi ini. */
  activeAccounts: number;
  /** Jumlah permintaan akun yang belum diputuskan, bila modul itu tersedia. */
  pendingRequests: number | null;
  /** Permintaan yang tersedia tetapi gagal dibaca; bukan nol. */
  unavailable: boolean;
};

export type AccountReadinessFact = {
  /** Jumlah akun aktif pada scope; `null` berarti tidak dapat dibaca. */
  count: number | null;
  pendingRequests: number | null;
  unavailable: boolean;
  /** Divisi yang belum punya satu pun akun aktif. */
  divisionsWithoutAccount: string[];
};

/**
 * Ringkas fakta akun untuk panel kesiapan tanpa mengarang angka.
 *
 * Pembacaan yang gagal tetap `unavailable` dengan `count: null`; pemanggil
 * tidak boleh menampilkannya sebagai nol atau sebagai "belum siap".
 */
export const summarizeAccountReadiness = (
  divisions: ReadonlyArray<{ id: string; name: string }>,
  states: readonly DivisionAccountState[] | null,
  options: { periodAccountCount: number | null; pendingRequests: number | null } = {
    periodAccountCount: null,
    pendingRequests: null,
  },
): AccountReadinessFact => {
  if (!states || options.periodAccountCount === null)
    return {
      count: null,
      pendingRequests: options.pendingRequests,
      unavailable: true,
      divisionsWithoutAccount: [],
    };
  const byDivision = new Map(states.map((state) => [state.divisionId, state]));
  return {
    count: divisions.filter((division) => (byDivision.get(division.id)?.activeAccounts ?? 0) > 0).length,
    pendingRequests: options.pendingRequests,
    unavailable: false,
    divisionsWithoutAccount: divisions
      .filter((division) => (byDivision.get(division.id)?.activeAccounts ?? 0) === 0)
      .map((division) => division.name),
  };
};

/**
 * Perbandingan kunci yang dipakai backfill: satu scope, urutan deterministik.
 *
 * Dua kunci sama di dalam satu scope adalah pelanggaran yang harus dilaporkan,
 * bukan diselesaikan diam-diam: nama tampilan yang berbeda pada kunci sama
 * hanya boleh diselesaikan manusia (rename atau hapus).
 */
export type DivisionKeyBackfillRow = {
  id: string;
  commissariatId: string;
  periodId: string;
  name: string;
};

export type DivisionKeyBackfillPlan = {
  /** Baris yang akan menerima kunci, urut deterministik. */
  toFill: Array<DivisionKeyBackfillRow & { nameKey: string }>;
  /** Baris yang kuncinya sudah benar; tidak ditulis ulang. */
  unchanged: number;
  /** Bentrok yang menghentikan seluruh backfill. */
  collisions: Array<{
    nameKey: string;
    rows: Array<{ id: string; name: string; existingKey: string | null; reason: 'DUPLICATE' | 'STALE_KEY' }>;
  }>;
  /** Baris dengan nama kosong/tidak valid. */
  invalid: Array<{ id: string; name: string; problem: DivisionNameProblem }>;
};

/**
 * Susun rencana backfill `Division.nameKey` untuk SATU scope.
 *
 * Baris diurutkan berdasarkan nama tampilan lalu id supaya hasilnya sama pada
 * setiap eksekusi. Bentrok dilaporkan lengkap dan menghentikan seluruh
 * penulisan: tidak ada pemenang diam-diam, tidak ada penggabungan, tidak ada
 * penghapusan, dan nama tampilan tidak pernah diubah.
 *
 * Dua jenis bentrok dibedakan supaya alasannya jelas:
 * - `DUPLICATE`: dua baris pada scope yang sama menurunkan kunci yang sama.
 * - `STALE_KEY`: satu baris sudah punya kunci, tetapi kuncinya tidak cocok
 *   dengan namanya sendiri — tidak boleh ditimpa tanpa keputusan manusia.
 */
export const planDivisionKeyBackfill = (
  rows: ReadonlyArray<DivisionKeyBackfillRow & { nameKey: string | null }>,
): DivisionKeyBackfillPlan => {
  /*
   * Urutan harus deterministik DAN tidak bergantung pada besar-kecil huruf:
   * "Media Komunikasi" dan "media komunikasi" berbeda tulisannya, tetapi
   * keduanya satu pekerjaan yang sama. Membandingkan nama tampilan apa adanya
   * membuat huruf kecil mendahului huruf besar pada locale `id`, sehingga
   * urutan berubah hanya karena kapitalisasi — jadi kuncinya dipakai lebih
   * dulu, lalu id sebagai pemecah seri yang stabil.
   */
  const sorted = [...rows].sort(
    (left, right) =>
      inspectDivisionName(left.name).nameKey.localeCompare(
        inspectDivisionName(right.name).nameKey,
        'id',
      ) || left.id.localeCompare(right.id),
  );

  const plan: DivisionKeyBackfillPlan = {
    toFill: [],
    unchanged: 0,
    collisions: [],
    invalid: [],
  };
  type BucketRow = {
    id: string;
    name: string;
    existingKey: string | null;
    reason: 'DUPLICATE' | 'STALE_KEY';
  };
  /*
   * Bentrok hanya berarti di dalam SATU Komisariat–Periode: keunikan database
   * adalah `[commissariatId, periodId, nameKey]`. Mengelompokkan hanya dengan
   * `nameKey` akan menuduh dua Komisariat berbeda yang kebetulan memakai nama
   * Divisi sama sebagai bentrok, padahal itu justru keadaan yang sah dan harus
   * tetap dapat di-backfill.
   */
  const grouped = new Map<string, BucketRow[]>();
  const scopeKeyOf = (row: DivisionKeyBackfillRow) =>
    `${row.commissariatId}\u0000${row.periodId}`;

  for (const row of sorted) {
    const inspection = inspectDivisionName(row.name);
    if (inspection.problem) {
      plan.invalid.push({ id: row.id, name: row.name, problem: inspection.problem });
      continue;
    }
    const stale = row.nameKey !== null && row.nameKey !== inspection.nameKey;
    if (!stale && row.nameKey === inspection.nameKey) {
      plan.unchanged++;
      continue;
    }
    const bucketKey = `${scopeKeyOf(row)}\u0000${inspection.nameKey}`;
    const bucket = grouped.get(bucketKey) ?? [];
    bucket.push({
      id: row.id,
      name: row.name,
      existingKey: row.nameKey,
      reason: stale ? 'STALE_KEY' : 'DUPLICATE',
    });
    grouped.set(bucketKey, bucket);
    if (!stale) plan.toFill.push({ ...row, nameKey: inspection.nameKey });
  }

  for (const [bucketKey, bucket] of grouped) {
    // Satu baris yang kuncinya menyalahi namanya sendiri sudah cukup untuk
    // berhenti; dua baris pada kunci yang sama juga.
    const nameKey = bucketKey.slice(bucketKey.lastIndexOf('\u0000') + 1);
    if (bucket.length > 1)
      plan.collisions.push({
        nameKey,
        rows: bucket.map((row) => ({ ...row, reason: 'DUPLICATE' as const })),
      });
    else if (bucket[0].reason === 'STALE_KEY')
      plan.collisions.push({ nameKey, rows: bucket });
  }

  return plan;
};
