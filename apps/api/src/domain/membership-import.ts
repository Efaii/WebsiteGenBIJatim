/*
 * Domain murni untuk impor Awardee ber-scope (T08 / #122).
 *
 * Seluruh aturan yang menentukan nasib satu baris impor hidup di sini, bebas
 * I/O, supaya dapat diuji tanpa database maupun Express:
 *
 *   - resolusi Divisi dari nilai mentah berkas (exact → alias scope → pilihan
 *     operator pada pratinjau) tanpa pernah menebak (fuzzy) dan tanpa pernah
 *     membuat Divisi baru;
 *   - identitas baris dan kecocokan ke baris live tanpa menggabungkan orang
 *     hanya karena nama + prodi sama;
 *   - klasifikasi baris dan hitungan yang menghalangi SELURUH commit;
 *   - jam kedaluwarsa pratinjau dan deteksi baseline usang memakai
 *     `Membership.contentVersion`, BUKAN `updatedAt`.
 *
 * Kosakata: satu "raw value" adalah nilai kolom `Divisi` sebagaimana tertulis
 * di berkas. Satu "mapping" adalah pilihan operator yang mengikat raw value itu
 * ke satu Divisi resmi di dalam scope pratinjau.
 */

import { ImportPreviewStatus, ImportRowClassification } from '@prisma/client';

/** Panjang kolom `Division.name`/`MembershipImportMapping.rawValue` (VarChar(191)). */
export const IMPORT_MAPPING_VALUE_MAX = 191;

/** Umur satu pratinjau; setelah ini commit ditolak dan pratinjau harus dibuat ulang. */
export const IMPORT_PREVIEW_TTL_MS = 30 * 60 * 1000;

/** Ambang konfirmasi eksplisit + bukti cadangan untuk batch besar. */
export const LARGE_IMPORT_ROW_THRESHOLD = 100;

/** Klasifikasi yang menghalangi SELURUH commit; tidak ada simpan sebagian. */
export const BLOCKING_IMPORT_CLASSIFICATIONS: readonly ImportRowClassification[] = [
  ImportRowClassification.INVALID,
  ImportRowClassification.AMBIGUOUS_MATCH,
  ImportRowClassification.DUPLICATE_IN_FILE,
];

/**
 * Status batch yang menunggu keputusan manusia.
 *
 * `COMMITTED` belum diajukan; `SUBMITTED` menunggu Admin. Keduanya adalah
 * pekerjaan hidup, jadi keduanya muncul di inventaris penutupan Periode.
 * `PREVIEW_READY` sengaja tidak termasuk: ia sudah terwakili hitungan built-in
 * `previews` dan akan kedaluwarsa sendiri, sehingga menghitungnya lagi akan
 * menggandakan pekerjaan yang sama.
 */
export const IMPORT_AWAITING_DECISION_STATUSES: readonly string[] = [
  'COMMITTED',
  'SUBMITTED',
];

/* ------------------------------------------------------------------ *
 * Normalisasi nilai mentah
 * ------------------------------------------------------------------ */

/**
 * Bentuk tampilan nilai mentah Divisi.
 *
 * Hanya perbedaan yang tidak terlihat mata yang diseragamkan (spasi tepi,
 * spasi ganda, tab). Huruf besar/kecil dan tanda baca DIPERTAHANKAN pada nilai
 * tampilan karena laporan dan audit harus memperlihatkan apa yang benar-benar
 * ditulis operator di berkas.
 */
export const normalizeImportRawValue = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number')
    return String(value).replace(/\s+/g, ' ').trim();
  return '';
};

/**
 * Kunci perbandingan nilai mentah.
 *
 * Dibandingkan tanpa peduli huruf besar/kecil dan tanpa peduli variasi
 * pemisah `&`/`dan`, karena satu nilai mentah yang sama harus mendapat SATU
 * pilihan operator untuk seluruh barisnya. Kunci ini tidak pernah dipakai
 * lintas scope: ia hanya berlaku di dalam satu pratinjau.
 */
export const importRawValueKey = (value: unknown): string =>
  normalizeImportRawValue(value).toLowerCase();

/** Kunci nama Divisi resmi; sama dengan `divisionNameKey` milik master data. */
export const officialDivisionNameKey = (value: unknown): string =>
  normalizeImportRawValue(value).toLowerCase();

/* ------------------------------------------------------------------ *
 * Resolusi Divisi satu baris
 * ------------------------------------------------------------------ */

export type ImportDivisionCatalogEntry = {
  id: string;
  name: string;
};

/**
 * Hasil resolusi satu nilai mentah Divisi.
 *
 * `UNKNOWN` sengaja menjadi hasil tersendiri, bukan `null`: nilai nonempty yang
 * tidak dikenali TIDAK BOLEH berubah menjadi kosong (anggota tanpa Divisi)
 * secara diam-diam. Ia harus diputuskan operator.
 */
export type ImportDivisionResolution =
  | { status: 'BLANK'; divisionId: null; divisionName: null; via: null }
  | {
      status: 'EXACT';
      divisionId: string;
      divisionName: string;
      via: 'EXACT_OFFICIAL_NAME';
    }
  | {
      status: 'ALIAS';
      divisionId: string;
      divisionName: string;
      via: 'APPROVED_ALIAS';
      aliasScope: 'SCOPE' | 'PERIOD_ONLY';
    }
  | {
      status: 'CHOSEN';
      divisionId: string;
      divisionName: string;
      via: 'PREVIEW_MAPPING';
    }
  | { status: 'UNKNOWN'; divisionId: null; divisionName: null; via: null };

/** Entri alias yang sudah disetujui untuk scope impor. */
export type ImportApprovedAlias = {
  rawValue: string;
  divisionId: string | null;
  /** `true` bila alias terikat Komisariat–Periode (bukan alias lintas scope). */
  scoped: boolean;
};

/** Pilihan operator yang tersimpan pada pratinjau. */
export type ImportPreviewMapping = {
  rawValue: string;
  divisionId: string;
  divisionName: string;
};

/**
 * Resolusi satu nilai mentah Divisi ke Divisi resmi di dalam scope.
 *
 * URUTANNYA MENGIKAT dan sengaja dipilih:
 *
 * 1. `EXACT` — nama resmi yang sama (setelah normalisasi) selalu menang;
 * 2. `CHOSEN` — pilihan operator pada pratinjau ini menang atas alias, karena
 *    operator melihat konteks berkasnya sekarang;
 * 3. `ALIAS` — alias yang SUDAH disetujui Admin untuk scope yang sama;
 * 4. `UNKNOWN` — tidak ada tebakan. Tidak ada pencocokan sebagian, tidak ada
 *    jarak edit, tidak ada pembuatan Divisi baru.
 *
 * Target yang tidak ada di katalog scope ini diabaikan, sehingga alias atau
 * pilihan yang menunjuk Komisariat–Periode lain tidak pernah bocor masuk.
 */
export const resolveImportDivision = (input: {
  rawValue: unknown;
  catalog: readonly ImportDivisionCatalogEntry[];
  aliases?: readonly ImportApprovedAlias[];
  mappings?: readonly ImportPreviewMapping[];
}): ImportDivisionResolution => {
  const display = normalizeImportRawValue(input.rawValue);
  if (!display) return { status: 'BLANK', divisionId: null, divisionName: null, via: null };
  const key = importRawValueKey(display);
  const byId = new Map(input.catalog.map((item) => [item.id, item]));

  const exact = input.catalog.find(
    (item) => officialDivisionNameKey(item.name) === key,
  );
  if (exact)
    return {
      status: 'EXACT',
      divisionId: exact.id,
      divisionName: exact.name,
      via: 'EXACT_OFFICIAL_NAME',
    };

  const chosen = input.mappings?.find(
    (item) => importRawValueKey(item.rawValue) === key,
  );
  if (chosen) {
    const target = byId.get(chosen.divisionId);
    if (target)
      return {
        status: 'CHOSEN',
        divisionId: target.id,
        divisionName: target.name,
        via: 'PREVIEW_MAPPING',
      };
  }

  const alias = input.aliases?.find(
    (item) => importRawValueKey(item.rawValue) === key,
  );
  if (alias?.divisionId) {
    const target = byId.get(alias.divisionId);
    if (target)
      return {
        status: 'ALIAS',
        divisionId: target.id,
        divisionName: target.name,
        via: 'APPROVED_ALIAS',
        aliasScope: alias.scoped ? 'SCOPE' : 'PERIOD_ONLY',
      };
  }

  return { status: 'UNKNOWN', divisionId: null, divisionName: null, via: null };
};

/**
 * Nilai mentah nonempty yang belum punya tujuan di scope ini.
 *
 * Dipakai dua arah: sebagai daftar pilihan yang harus diputuskan operator, dan
 * sebagai gerbang "belum boleh disimpan" — selama daftar ini tidak kosong,
 * validasi dan commit ditolak.
 */
export const collectUnresolvedDivisionValues = (input: {
  rawValues: readonly unknown[];
  catalog: readonly ImportDivisionCatalogEntry[];
  aliases?: readonly ImportApprovedAlias[];
  mappings?: readonly ImportPreviewMapping[];
}): string[] => {
  const seen = new Map<string, string>();
  for (const rawValue of input.rawValues) {
    const resolution = resolveImportDivision({
      rawValue,
      catalog: input.catalog,
      aliases: input.aliases,
      mappings: input.mappings,
    });
    if (resolution.status !== 'UNKNOWN') continue;
    const display = normalizeImportRawValue(rawValue);
    if (!seen.has(importRawValueKey(display))) seen.set(importRawValueKey(display), display);
  }
  return [...seen.values()];
};

/* ------------------------------------------------------------------ *
 * Retensi laporan
 * ------------------------------------------------------------------ */

/**
 * Status batch yang laporannya boleh dibuang setelah masa retensi.
 *
 * `COMMITTED`, `SUBMITTED`, `PREVIEW_READY`, dan `STALE` SENGAJA DIKELUARKAN:
 * keempatnya masih memuat pekerjaan hidup atau keputusan yang belum final.
 * Menghapus batch `COMMITTED`/`SUBMITTED` akan mencascade barisnya dan mencabut
 * usulan `MembershipChange` dari antrean review — pekerjaan hilang tanpa jejak.
 */
/*
 * Daftar ini bertipe `ImportPreviewStatus[]` (bukan `string[]`) supaya dapat
 * dipakai langsung sebagai filter Prisma. Dengan `string[]`, pemakaian
 * `status: { in: [...DAFTAR] }` ditolak typecheck — dan memperlebar tipe di
 * titik pemakaian akan melepas jaminan bahwa setiap nilai memang status yang
 * dikenal enum.
 */
export const PURGEABLE_IMPORT_PREVIEW_STATUSES: readonly ImportPreviewStatus[] = [
  ImportPreviewStatus.EXPIRED,
  ImportPreviewStatus.FAILED,
  ImportPreviewStatus.APPROVED,
  ImportPreviewStatus.REJECTED,
];

/** Status batch yang tidak pernah dibuang karena masih memuat pekerjaan. */
export const RETAINED_IMPORT_PREVIEW_STATUSES: readonly ImportPreviewStatus[] = [
  ImportPreviewStatus.PREVIEW_READY,
  ImportPreviewStatus.COMMITTED,
  ImportPreviewStatus.SUBMITTED,
  ImportPreviewStatus.STALE,
];

export type ImportPurgeDecision = 'PURGE' | 'RETAIN_PROPOSAL' | 'RETAIN_STATUS';

/**
 * Putusan retensi untuk satu batch.
 *
 * URUTANNYA MENGIKAT: riwayat keputusan menang atas masa retensi. Batch yang
 * masih punya usulan tidak pernah dibuang, walau statusnya "sudah selesai" —
 * baris impornya adalah satu-satunya jejak asal usulan itu.
 *
 * Diekspor sebagai fungsi murni supaya aturan ini dapat diuji tanpa database
 * dan tidak dapat dilanggar diam-diam oleh perubahan daftar status.
 */
export const purgeRetentionDecision = (input: {
  status: string;
  hasLinkedProposal: boolean;
}): ImportPurgeDecision => {
  if (input.hasLinkedProposal) return 'RETAIN_PROPOSAL';
  /*
   * Status yang tidak dikenal SELALU dipertahankan (fail closed): lebih baik
   * menyimpan batch yang sebenarnya sudah mati daripada menghapus batch yang
   * ternyata masih memuat pekerjaan. Karena itu pencocokannya memakai
   * perbandingan string, bukan `includes` bertipe enum.
   */
  if (
    !PURGEABLE_IMPORT_PREVIEW_STATUSES.some(
      (status) => status === input.status,
    )
  )
    return 'RETAIN_STATUS';
  return 'PURGE';
};

/* ------------------------------------------------------------------ *
 * Identitas baris dan kecocokan ke baris live
 * ------------------------------------------------------------------ */

/**
 * Kunci identitas di dalam berkas: Komisariat + Nama + Prodi.
 *
 * Dipakai untuk mendeteksi baris ganda DI DALAM satu berkas, bukan untuk
 * memutuskan bahwa dua baris adalah orang yang sama.
 */
export const buildImportRowIdentity = (row: {
  komisariat: string;
  nama: string;
  prodi: string;
}): string =>
  [
    normalizeImportRawValue(row.komisariat).toLowerCase(),
    normalizeImportRawValue(row.nama).toLowerCase(),
    normalizeImportRawValue(row.prodi).toLowerCase(),
  ].join('|');

/** Baris live yang boleh dipertimbangkan sebagai kecocokan. */
export type ImportIdentityCandidate = {
  id: string;
  name: string;
  studyProgram: string;
};

export type ImportIdentityMatch = {
  /** `NONE` berarti baris baru; `ONE` berarti pembaruan; `AMBIGUOUS` memblokir. */
  kind: 'NONE' | 'ONE' | 'AMBIGUOUS';
  membershipId: string | null;
  /** Jumlah kandidat, supaya pesan dapat menjelaskan mengapa ambigu. */
  candidateCount: number;
};

/**
 * Kecocokan identitas satu baris impor ke baris live.
 *
 * ATURAN YANG SENGAJA DIPILIH: nama + prodi saja TIDAK PERNAH menggabungkan
 * orang. Bila lebih dari satu entri live memakai nama + prodi yang sama, hasilnya
 * `AMBIGUOUS` dan baris itu memblokir commit sampai operator memperbaiki berkas
 * atau memakai importer per orang. Menggabungkan dua orang berbeda akan
 * menimpa data orang lain, dan itu tidak dapat dibatalkan oleh operator.
 */
export const matchImportIdentity = (
  row: { nama: string; prodi: string },
  candidates: readonly ImportIdentityCandidate[],
): ImportIdentityMatch => {
  const key = [
    normalizeImportRawValue(row.nama).toLowerCase(),
    normalizeImportRawValue(row.prodi).toLowerCase(),
  ].join('|');
  const matches = candidates.filter(
    (item) =>
      [
        normalizeImportRawValue(item.name).toLowerCase(),
        normalizeImportRawValue(item.studyProgram).toLowerCase(),
      ].join('|') === key,
  );
  if (matches.length === 0)
    return { kind: 'NONE', membershipId: null, candidateCount: 0 };
  if (matches.length > 1)
    return { kind: 'AMBIGUOUS', membershipId: null, candidateCount: matches.length };
  return { kind: 'ONE', membershipId: matches[0].id, candidateCount: 1 };
};

/* ------------------------------------------------------------------ *
 * Klasifikasi baris
 * ------------------------------------------------------------------ */

export type ImportRowErrorCode =
  | 'INVALID_COMMISSARIAT'
  | 'INVALID_ROW'
  | 'UNMAPPED_DIVISION'
  | 'DUPLICATE_IN_FILE'
  | 'AMBIGUOUS_MATCH';

/**
 * Pesan operator untuk setiap kode masalah.
 *
 * Dikirim bersama barisnya supaya UI tidak perlu menerjemahkan kode sendiri dan
 * supaya pesan yang dibaca reviewer sama dengan yang dibaca pengunggah.
 */
export const IMPORT_ROW_PROBLEM_MESSAGES: Record<ImportRowErrorCode, string> = {
  INVALID_COMMISSARIAT:
    'Nama komisariat tidak cocok dengan scope yang dipilih.',
  INVALID_ROW: 'Nama, jabatan, atau program studi belum terisi.',
  UNMAPPED_DIVISION:
    'Nilai Divisi belum dikenali di periode ini dan belum dipetakan.',
  DUPLICATE_IN_FILE: 'Sama dengan baris lain di berkas ini.',
  AMBIGUOUS_MATCH:
    'Nama dan program studi cocok dengan lebih dari satu entri Awardee, jadi baris ini tidak dapat digabungkan tanpa keputusan operator.',
};

export const importRowProblemMessage = (code: string): string =>
  IMPORT_ROW_PROBLEM_MESSAGES[code as ImportRowErrorCode] ?? code;

/** Klasifikasi kanonik dari kode masalah + hasil kecocokan. */
export const classifyImportRow = (input: {
  errors: readonly string[];
  hasMatch: boolean;
  unchanged: boolean;
}): ImportRowClassification => {
  if (input.errors.includes('DUPLICATE_IN_FILE'))
    return ImportRowClassification.DUPLICATE_IN_FILE;
  if (input.errors.includes('AMBIGUOUS_MATCH'))
    return ImportRowClassification.AMBIGUOUS_MATCH;
  if (input.errors.length) return ImportRowClassification.INVALID;
  if (!input.hasMatch) return ImportRowClassification.NEW;
  return input.unchanged
    ? ImportRowClassification.UNCHANGED
    : ImportRowClassification.UPDATED;
};

/** Hitungan per klasifikasi; satu-satunya sumber angka pada pratinjau. */
export type ImportRowCounts = {
  totalRows: number;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
};

export const emptyImportRowCounts = (): ImportRowCounts => ({
  totalRows: 0,
  newCount: 0,
  updatedCount: 0,
  unchangedCount: 0,
  invalidCount: 0,
  ambiguousCount: 0,
  duplicateCount: 0,
});

/**
 * Terjemahkan kolom hitungan database menjadi bentuk domain.
 *
 * Satu penerjemah supaya nama kolom dan nama field tidak pernah berbeda antara
 * jalur unggah, jalur pemetaan ulang, dan jalur baca.
 */
export const toImportRowCounts = (preview: {
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
}): ImportRowCounts => ({
  totalRows:
    preview.newCount +
    preview.updatedCount +
    preview.unchangedCount +
    preview.invalidCount +
    preview.ambiguousCount +
    preview.duplicateCount,
  newCount: preview.newCount,
  updatedCount: preview.updatedCount,
  unchangedCount: preview.unchangedCount,
  invalidCount: preview.invalidCount,
  ambiguousCount: preview.ambiguousCount,
  duplicateCount: preview.duplicateCount,
});

/** Kebalikannya: bentuk domain menjadi kolom `MembershipImportPreview`. */
export const toImportCountColumns = (counts: ImportRowCounts) => ({
  newCount: counts.newCount,
  updatedCount: counts.updatedCount,
  unchangedCount: counts.unchangedCount,
  invalidCount: counts.invalidCount,
  ambiguousCount: counts.ambiguousCount,
  duplicateCount: counts.duplicateCount,
});

export const tallyImportRowCounts = (
  rows: readonly { classification: ImportRowClassification }[],
): ImportRowCounts =>
  rows.reduce<ImportRowCounts>((acc, row) => {
    acc.totalRows += 1;
    switch (row.classification) {
      case ImportRowClassification.NEW:
        acc.newCount += 1;
        break;
      case ImportRowClassification.UPDATED:
        acc.updatedCount += 1;
        break;
      case ImportRowClassification.UNCHANGED:
        acc.unchangedCount += 1;
        break;
      case ImportRowClassification.AMBIGUOUS_MATCH:
        acc.ambiguousCount += 1;
        break;
      case ImportRowClassification.DUPLICATE_IN_FILE:
        acc.duplicateCount += 1;
        break;
      default:
        acc.invalidCount += 1;
        break;
    }
    return acc;
  }, emptyImportRowCounts());

export const countBlockingImportRows = (
  summary: Pick<ImportRowCounts, 'invalidCount' | 'ambiguousCount' | 'duplicateCount'>,
): number => summary.invalidCount + summary.ambiguousCount + summary.duplicateCount;

export const hasBlockingImportRows = (
  summary: Pick<ImportRowCounts, 'invalidCount' | 'ambiguousCount' | 'duplicateCount'>,
): boolean => countBlockingImportRows(summary) > 0;

/**
 * Penghalang tingkat baris sebagai lapisan kedua.
 *
 * Counter pada pratinjau dapat tidak sinkron dengan barisnya (mis. perubahan
 * kode di masa lalu). Commit membaca baris, jadi baris yang tetap menentukan —
 * counter yang salah tidak boleh meloloskan batch bermasalah.
 */
export const countBlockingClassificationRows = (
  rows: readonly { classification: string }[],
): number =>
  rows.filter((row) =>
    (BLOCKING_IMPORT_CLASSIFICATIONS as readonly string[]).includes(
      row.classification,
    ),
  ).length;

/* ------------------------------------------------------------------ *
 * Kesiapan scope dan kedaluwarsa
 * ------------------------------------------------------------------ */

/**
 * Scope impor hanya lengkap bila kedua ID canonical terisi.
 *
 * Bentuk ini sengaja identik dengan `ImportScope` pada service supaya nilai
 * yang sama dapat dipakai lintas lapisan tanpa konversi.
 */
export const isCompleteImportScope = (
  scope: { commissariatId?: string | null; periodId?: string | null } | null | undefined,
): scope is { commissariatId: string; periodId: string } =>
  Boolean(scope?.commissariatId && scope?.periodId);

/** Apakah sebuah Periode siap dipakai impor Awardee (punya Divisi dan terbuka). */
export const isImportPeriodReady = (period: {
  divisionCount?: number;
  lifecycleStatus?: string | null;
}): boolean =>
  period.lifecycleStatus !== 'CLOSED' &&
  (period.divisionCount === undefined || period.divisionCount > 0);

/** Pratinjau hanya sah untuk scope tempat ia dibuat. */
export const isPreviewScopeCompatible = (
  previewScope: { commissariatId?: string | null; periodId?: string | null } | null | undefined,
  requestedScope: { commissariatId?: string | null; periodId?: string | null } | null | undefined,
): boolean =>
  isCompleteImportScope(previewScope) &&
  isCompleteImportScope(requestedScope) &&
  previewScope.commissariatId === requestedScope.commissariatId &&
  previewScope.periodId === requestedScope.periodId;

/** Batas berlaku sebuah pratinjau; dihitung sekali agar konsisten. */
export const importPreviewExpiresAt = (createdAt: Date): Date =>
  new Date(createdAt.getTime() + IMPORT_PREVIEW_TTL_MS);

export const isImportPreviewExpired = (input: {
  expiresAt: Date;
  now: Date;
}): boolean => input.expiresAt.getTime() <= input.now.getTime();

/* ------------------------------------------------------------------ *
 * Baseline usang
 * ------------------------------------------------------------------ */

/** Baris live yang dibaca saat commit/approve untuk memeriksa baseline. */
export type ImportBaselineRow = {
  id: string;
  contentVersion: number;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
};

export type ImportBaselineDrift = {
  stale: boolean;
  reasons: string[];
};

/**
 * Deteksi pekerjaan yang lebih baru atas baris yang akan ditimpa.
 *
 * MEMAKAI `contentVersion`, BUKAN `updatedAt`: setiap simpan draft dan setiap
 * penulisan lain menaikkan `updatedAt` tanpa mengubah isi terbit, sehingga
 * memakai `updatedAt` akan menandai batch yang sehat sebagai usang. Sebaliknya
 * `contentVersion` hanya naik ketika isi yang dipromosikan benar-benar berubah.
 */
export const detectImportBaselineDrift = (input: {
  baselineContentVersion: number | null | undefined;
  current: ImportBaselineRow;
}): ImportBaselineDrift => {
  const reasons: string[] = [];
  if (input.baselineContentVersion === null || input.baselineContentVersion === undefined)
    reasons.push('BASELINE_VERSION_MISSING');
  else if (input.current.contentVersion !== input.baselineContentVersion)
    reasons.push('CONTENT_VERSION_CHANGED');
  return { stale: reasons.length > 0, reasons };
};

/**
 * Deteksi baris live yang berubah sejak pratinjau dibuat, untuk lapisan kedua
 * saat commit: `contentVersion` batch tidak bergerak, tetapi isi field live
 * dapat berubah lewat koreksi Admin beralasan.
 */
export const detectImportContentDrift = (input: {
  snapshot: {
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
  };
  current: ImportBaselineRow;
}): ImportBaselineDrift => {
  const reasons: string[] = [];
  if (input.snapshot.name !== input.current.name) reasons.push('NAME_CHANGED');
  if (input.snapshot.position !== input.current.position)
    reasons.push('POSITION_CHANGED');
  if (input.snapshot.studyProgram !== input.current.studyProgram)
    reasons.push('STUDY_PROGRAM_CHANGED');
  if ((input.snapshot.divisionId ?? null) !== (input.current.divisionId ?? null))
    reasons.push('DIVISION_CHANGED');
  return { stale: reasons.length > 0, reasons };
};

/* ------------------------------------------------------------------ *
 * Rencana aksi batch
 * ------------------------------------------------------------------ */

export type ImportBatchGate = {
  /** Boleh menyimpan draft (COMMITTED) sekarang? */
  canCommit: boolean;
  /** Boleh mengajukan (SUBMITTED) sekarang? */
  canSubmit: boolean;
  /** Boleh menyetujui (APPROVED) sekarang? */
  canApprove: boolean;
  /** Kode alasan penolakan; `null` berarti gerbang terbuka. */
  blockedBy: string | null;
  /** Kalimat tindakan untuk operator, bukan sekadar kode. */
  message: string | null;
};

/**
 * Gerbang aksi batch dari satu tempat.
 *
 * UI dan server memanggil fungsi yang sama supaya tombol yang tampak aktif tidak
 * pernah ditolak server dengan alasan yang tidak terlihat pengguna. Server tetap
 * otoritatif: ia memanggilnya lagi di dalam transaksinya.
 */
export const planImportBatchGate = (input: {
  status: string;
  expiresAt: Date;
  counts: Pick<
    ImportRowCounts,
    'invalidCount' | 'ambiguousCount' | 'duplicateCount'
  >;
  unresolvedDivisionValues?: readonly string[];
  now: Date;
}): ImportBatchGate => {
  const blocking = countBlockingImportRows(input.counts);
  const unresolved = input.unresolvedDivisionValues?.length ?? 0;
  const expired = input.status === 'PREVIEW_READY' && isImportPreviewExpired(input);
  const closed: ImportBatchGate = {
    canCommit: false,
    canSubmit: false,
    canApprove: false,
    blockedBy: null,
    message: null,
  };
  if (input.status === 'SUBMITTED')
    return { ...closed, canApprove: true };
  if (input.status === 'COMMITTED') return { ...closed, canSubmit: true };
  if (input.status === 'APPROVED' || input.status === 'STALE')
    return {
      ...closed,
      blockedBy: input.status === 'STALE' ? 'PREVIEW_STALE' : 'ALREADY_APPROVED',
      message:
        input.status === 'STALE'
          ? 'Batch ini ditandai usang: data dasar berubah. Buat pratinjau baru dari berkas yang sudah diperbaiki.'
          : 'Batch ini sudah disetujui dan diterbitkan.',
    };
  if (input.status !== 'PREVIEW_READY' && input.status !== 'REJECTED')
    return {
      ...closed,
      blockedBy: 'INVALID_STATUS',
      message: 'Batch ini tidak berada pada keadaan yang dapat disimpan.',
    };
  if (expired)
    return {
      ...closed,
      blockedBy: 'PREVIEW_EXPIRED',
      message:
        'Pratinjau sudah kedaluwarsa. Unggah ulang berkas untuk membuat pratinjau baru; pemetaan lama tidak dipakai ulang.',
    };
  if (blocking > 0)
    return {
      ...closed,
      blockedBy: 'BLOCKING_ROWS',
      message: `${blocking} baris masih bermasalah. Perbaiki semuanya; batch disimpan seluruhnya atau tidak sama sekali.`,
    };
  if (unresolved > 0)
    return {
      ...closed,
      blockedBy: 'UNMAPPED_DIVISION',
      message: `${unresolved} nilai Divisi belum dipetakan. Pilih Divisi resminya sebelum menyimpan.`,
    };
  return {
    canCommit: true,
    canSubmit: false,
    canApprove: false,
    blockedBy: null,
    message: null,
  };
};

/**
 * Nilai mentah mana yang harus diberi pilihan operator, beserta jumlah barisnya.
 *
 * Hanya nilai yang benar-benar muncul di berkas yang ditawarkan: operator tidak
 * boleh disibukkan kandidat yang tidak dipakai.
 */
export const planImportMappingDecisions = (input: {
  rows: readonly { rawValue: unknown; rowNumber: number }[];
  catalog: readonly ImportDivisionCatalogEntry[];
  aliases?: readonly ImportApprovedAlias[];
  mappings?: readonly ImportPreviewMapping[];
}): Array<{
  rawValue: string;
  rawValueKey: string;
  rowNumbers: number[];
  choices: ImportDivisionCatalogEntry[];
}> => {
  const decisions = new Map<
    string,
    { rawValue: string; rowNumbers: number[] }
  >();
  for (const row of input.rows) {
    const resolution = resolveImportDivision({
      rawValue: row.rawValue,
      catalog: input.catalog,
      aliases: input.aliases,
      mappings: input.mappings,
    });
    if (resolution.status !== 'UNKNOWN') continue;
    const display = normalizeImportRawValue(row.rawValue);
    const key = importRawValueKey(display);
    const current = decisions.get(key) ?? { rawValue: display, rowNumbers: [] };
    current.rowNumbers.push(row.rowNumber);
    decisions.set(key, current);
  }
  return [...decisions.entries()].map(([key, value]) => ({
    rawValue: value.rawValue,
    rawValueKey: key,
    rowNumbers: value.rowNumbers.sort((a, b) => a - b),
    choices: [...input.catalog],
  }));
};

/* ------------------------------------------------------------------ *
 * Promosi alias
 * ------------------------------------------------------------------ */

export type ImportAliasPromotion = {
  kind: 'DIVISION';
  rawValue: string;
  divisionId: string;
  divisionName: string;
};

/**
 * Pilihan mana yang boleh dipromosikan menjadi alias tepercaya.
 *
 * HANYA dipanggil pada jalur persetujuan batch. Pemetaan draft/ditolak tidak
 * pernah melewati fungsi ini, sehingga tidak dapat menjadi tepercaya untuk impor
 * berikutnya atau untuk scope lain — itu keputusan koordinator yang eksplisit.
 *
 * Pilihan yang menunjuk Divisi di luar scope dibuang (fail closed) alih-alih
 * ditulis sebagai alias: alias lintas scope adalah kebocoran yang tidak dapat
 * ditarik kembali oleh operator.
 */
export const planImportAliasPromotion = (input: {
  mappings: readonly ImportPreviewMapping[];
  catalog: readonly ImportDivisionCatalogEntry[];
}): ImportAliasPromotion[] => {
  const byId = new Map(input.catalog.map((item) => [item.id, item]));
  const seen = new Map<string, ImportAliasPromotion>();
  for (const mapping of input.mappings) {
    const target = byId.get(mapping.divisionId);
    const rawValue = normalizeImportRawValue(mapping.rawValue);
    if (!target || !rawValue) continue;
    const key = importRawValueKey(rawValue);
    if (seen.has(key)) continue;
    seen.set(key, {
      kind: 'DIVISION',
      rawValue,
      divisionId: target.id,
      divisionName: target.name,
    });
  }
  return [...seen.values()];
};
