import type { AwardeeImportRowClassification } from "@/lib/services/cms-membership.service";

/**
 * Logika murni pemilihan scope impor Awardee.
 *
 * Dipisahkan dari komponen supaya aturan "scope lengkap", filter periode per
 * komisariat, dan invalidasi pratinjau dapat diperiksa tanpa React maupun API.
 */

export type ImportScope = {
  commissariatId: string;
  periodId: string;
};

export type ImportPeriodOption = {
  id: string;
  label: string;
  commissariatId: string;
  commissariatName: string;
  /** Jumlah Divisi; `0` berarti periode belum siap dipakai impor. */
  divisionCount?: number;
  lifecycleStatus?: "OPEN" | "CLOSED";
};

export type ScopeSelection = {
  commissariatId: string;
  periodId: string;
};

/**
 * Klasifikasi baris yang menghalangi penyimpanan batch. Divisi belum
 * terpetakan masuk sebagai INVALID, jadi ikut terblokir. UNCHANGED tidak
 * termasuk karena baris tidak berubah bukan kesalahan.
 */
export const BLOCKING_IMPORT_CLASSIFICATIONS: readonly AwardeeImportRowClassification[] =
  ["INVALID", "AMBIGUOUS_MATCH", "DUPLICATE_IN_FILE"];

/** Scope lengkap hanya bila kedua ID canonical terisi. */
export const isCompleteImportScope = (
  scope: Partial<ScopeSelection> | null | undefined,
): scope is ImportScope =>
  Boolean(scope?.commissariatId && scope?.periodId);

/** Periode selalu difilter ke komisariat pemiliknya. */
export const filterPeriodsByCommissariat = (
  periods: readonly ImportPeriodOption[],
  commissariatId: string,
): ImportPeriodOption[] =>
  commissariatId
    ? periods.filter((period) => period.commissariatId === commissariatId)
    : [];

/**
 * Periode siap dipakai impor hanya bila punya Divisi.
 *
 * Impor memetakan kolom `Divisi` berkas ke Divisi scope; tanpa Divisi setiap
 * baris pasti gagal. Periode seperti itu tetap ditampilkan sebagai penanda
 * (agar terlihat perlu dilengkapi), tetapi tidak dapat dipilih.
 */
export const isImportPeriodReady = (period: {
  divisionCount?: number;
  lifecycleStatus?: "OPEN" | "CLOSED";
}): boolean => period.lifecycleStatus !== "CLOSED" && (period.divisionCount === undefined || period.divisionCount > 0);

/** Daftar komisariat unik dari periode nyata; tidak ada opsi palsu. */
export const commissariatOptionsFromPeriods = (
  periods: readonly ImportPeriodOption[],
): Array<{ id: string; name: string }> => {
  const seen = new Map<string, string>();
  for (const period of periods) {
    if (!seen.has(period.commissariatId))
      seen.set(period.commissariatId, period.commissariatName);
  }
  return [...seen.entries()].map(([id, name]) => ({ id, name }));
};

/**
 * Jumlah baris bermasalah pada pratinjau (peringatan UI).
 *
 * Menerima `string` — bukan union sempit — karena klasifikasi datang dari dua
 * bentuk server yang berbeda: respons unggah (union sempit) dan detail terbaru
 * (string). Keanggotaannya tetap diputuskan daftar klasifikasi penghalang yang
 * sama, sejalan dengan `countBlockingClassificationRows` di API.
 */
export const countBlockingRows = (
  rows: ReadonlyArray<{ classification: string }>,
): number =>
  rows.filter((row) =>
    (BLOCKING_IMPORT_CLASSIFICATIONS as readonly string[]).includes(
      row.classification,
    ),
  ).length;

/** Pratinjau hanya sah untuk scope tempat ia dibuat. */
export const isPreviewScopeCompatible = (
  previewScope: ImportScope | null,
  selectedScope: Partial<ScopeSelection> | null | undefined,
): boolean =>
  Boolean(
    previewScope &&
      isCompleteImportScope(selectedScope) &&
      previewScope.commissariatId === selectedScope.commissariatId &&
      previewScope.periodId === selectedScope.periodId,
  );

export type ScopeChangeKind = "commissariat" | "period";

export type ScopeChangePlan = {
  /** Pratinjau lama harus dibuang? */
  invalidatesPreview: boolean;
  /** Perlu konfirmasi pengguna sebelum perubahan diterapkan? */
  requiresConfirmation: boolean;
  /** Periode harus direset sebagai bagian dari perubahan komisariat. */
  resetsPeriod: boolean;
};

/**
 * Rencana perubahan scope.
 *
 * Ganti komisariat selalu mereset periode. Bila sudah ada pratinjau, perubahan
 * scope apa pun meminta konfirmasi lalu membatalkan hasil pratinjau lama.
 */
export const planScopeChange = (
  kind: ScopeChangeKind,
  hasPreview: boolean,
): ScopeChangePlan => ({
  invalidatesPreview: hasPreview,
  requiresConfirmation: hasPreview,
  resetsPeriod: kind === "commissariat",
});

/** Tombol pratinjau/unggah hanya aktif saat scope lengkap dan berkas ada. */
export const canStartPreview = (input: {
  hasFile: boolean;
  selectedScope: Partial<ScopeSelection> | null | undefined;
  busy: boolean;
}): boolean =>
  input.hasFile && isCompleteImportScope(input.selectedScope) && !input.busy;

/** Simpan/ajukan hanya boleh memakai preview yang cocok dengan scope aktif. */
export const canUsePreviewForScope = (input: {
  hasPreview: boolean;
  previewScope: ImportScope | null;
  selectedScope: Partial<ScopeSelection> | null | undefined;
  busy: boolean;
}): boolean =>
  input.hasPreview &&
  isPreviewScopeCompatible(input.previewScope, input.selectedScope) &&
  !input.busy;
