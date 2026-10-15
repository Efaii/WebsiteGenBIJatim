import api from "@/lib/api";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

/**
 * URL unduhan template impor.
 *
 * Dengan scope, berkas yang diunduh membawa daftar Divisi RESMI milik
 * Komisariat–Periode penugasan operator beserta lembar petunjuk. Tanpa scope,
 * berkasnya tetap persis seperti kontrak lama (satu sheet "Data").
 */
export const cmsAwardeeImportTemplateUrl = (
  scope?: { commissariatId: string; periodId: string } | null,
) => {
  const base = `${API_URL}/v1/membership-imports/template`;
  if (!scope?.commissariatId || !scope?.periodId) return base;
  const params = new URLSearchParams({
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
  });
  return `${base}?${params.toString()}`;
};

export type CmsAwardeePublicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED";

export type CmsAwardeeMembershipStatus = "ACTIVE" | "INACTIVE";

/** Status usulan perubahan Awardee (terpisah dari status publikasi baris). */
export type CmsMembershipChangeStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export type CmsMembershipChangeKind = "CREATE" | "UPDATE";

export type CmsMembershipChangeDiffRow = {
  field: "name" | "position" | "studyProgram" | "division";
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

export type CmsMembershipBaseline = {
  schemaVersion: number;
  membershipId: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
  name: string;
  position: string;
  studyProgram: string;
  publicationStatus: CmsAwardeePublicationStatus;
  membershipStatus: CmsAwardeeMembershipStatus;
  contentVersion: number;
  updatedAt: string;
} | null;

/**
 * Usulan perubahan Awardee.
 *
 * `status` adalah status USULAN, bukan status publikasi. Keduanya sengaja
 * dibaca terpisah: entri yang sudah terbit tetap tayang selama usulannya
 * ditinjau, jadi menggabungkannya menjadi satu kolom akan
 * menyembunyikan fakta itu dari operator.
 */
export type CmsMembershipChange = {
  id: string;
  membershipId: string;
  kind: CmsMembershipChangeKind;
  kindLabel: string;
  source: "MANUAL" | "IMPORT" | "ADMIN_CORRECTION";
  status: CmsMembershipChangeStatus;
  statusLabel: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
  editVersion: number;
  baselineContentVersion: number;
  baseline: CmsMembershipBaseline;
  diff: CmsMembershipChangeDiffRow[];
  rejectionReason: string | null;
  cancellationReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  appliedAt: string | null;
  cancelledAt: string | null;
  supersedesId: string | null;
  supersededAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CmsAwardee = {
  id: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionId: string | null;
  division?: { name: string } | null;
  membershipStatus: CmsAwardeeMembershipStatus;
  publicationStatus: CmsAwardeePublicationStatus;
  rejectionReason: string | null;
  updatedAt: string;
  /** Versi konten terbit; baseline wajib saat menyimpan usulan. */
  contentVersion: number;
  period?: {
    label: string;
    lifecycleStatus?: "OPEN" | "CLOSED";
  } | null;
  commissariat?: { name: string } | null;
  /** Usulan aktif atas baris ini, bila ada. */
  activeChange?: CmsMembershipChange | null;
};

/**
 * Konteks baca/tulis yang dihitung SERVER.
 *
 * `canWrite` hanya benar untuk periode penugasan yang benar-benar terbuka.
 * `readOnlyReason` menjelaskan sebabnya, sehingga UI dapat memberi alasan
 * alih-alih sekadar menghilangkan tombol.
 */
export type CmsAwardeeScope = {
  commissariatId: string | null;
  assignedPeriodId: string | null;
  selectedPeriodId: string | null;
  canWrite: boolean;
  readOnlyReason: string | null;
};

export type CmsAwardeeListResult = {
  items: CmsAwardee[];
  scope: CmsAwardeeScope;
};

export type CmsAwardeePeriodOption = {
  id: string;
  label: string;
  commissariatId: string;
  commissariatName: string;
  /** Jumlah Divisi pada periode ini; `0` berarti belum siap dipakai impor. */
  divisionCount?: number;
  lifecycleStatus?: "OPEN" | "CLOSED";
  /** Periode histori tetap terbaca, tetapi tidak dapat ditulisi. */
  canWrite?: boolean;
};

export type CmsAwardeeOptions = {
  period: { id: string; label: string; lifecycleStatus?: "OPEN" | "CLOSED" } | null;
  commissariat: { id: string; name: string } | null;
  divisions: Array<{ id: string; name: string }>;
  periods?: CmsAwardeePeriodOption[];
  commissariats?: Array<{ id: string; name: string }>;
  assignedPeriodId?: string;
};

export type AwardeeWritePayload = {
  name: string;
  position: string;
  studyProgram: string;
  divisionId?: string | null;
  membershipStatus?: CmsAwardeeMembershipStatus;
};

const pickData = <T>(data: T | undefined, message: string): T => {
  if (data === undefined) throw new Error(message);
  return data;
};

/** URL pratinjau direktori prospektif (presentasi publik + usulan). */
export const cmsAwardeeDirectoryPreviewUrl = (input: {
  periodId: string;
  changeId?: string;
}) => {
  const params = new URLSearchParams({ periodId: input.periodId });
  if (input.changeId) params.set("changeId", input.changeId);
  return `/v1/memberships/cms/directory-preview?${params.toString()}`;
};

/**
 * Daftar Awardee Data untuk satu periode baca.
 *
 * `periodId` adalah konteks BACA; mengosongkannya berarti seluruh periode
 * Komisariat akun yang masih tersimpan — tanpa batas dua tahun.
 */
export const getCmsAwardees = async (
  periodId?: string,
): Promise<CmsAwardeeListResult> => {
  const suffix = periodId ? `?periodId=${encodeURIComponent(periodId)}` : "";
  const response = await api.get<{
    data?: CmsAwardee[];
    meta?: { scope?: CmsAwardeeScope };
  }>(`/v1/memberships/cms${suffix}`, { withCredentials: true });
  return {
    items: response.data.data ?? [],
    scope: response.data.meta?.scope ?? {
      commissariatId: null,
      assignedPeriodId: null,
      selectedPeriodId: periodId ?? null,
      canWrite: false,
      readOnlyReason: null,
    },
  };
};

/**
 * Buat entri Awardee baru.
 *
 * `operationId` memberi idempotensi: mengulang permintaan yang sama setelah
 * jaringan terputus mengembalikan usulan yang sama, bukan membuat entri kedua.
 */
export const createCmsAwardee = async (
  payload: AwardeeWritePayload,
  operationId?: string,
): Promise<CmsMembershipChange> => {
  const response = await api.post<{ data?: CmsMembershipChange }>(
    "/v1/memberships/cms",
    { ...payload, ...(operationId ? { operationId } : {}) },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons tambah Awardee kosong.");
};

/**
 * Simpan usulan perubahan.
 *
 * `changeId` + `expectedEditVersion` menargetkan usulan yang sudah ada; tanpa
 * keduanya dibuat usulan baru. Entri yang sudah terbit memerlukan
 * `baselineContentVersion` dari baris yang sedang disunting, supaya penerbitan
 * tidak pernah menimpa perubahan yang lebih baru tanpa terdeteksi.
 */
export const saveCmsAwardeeChange = async (input: {
  membershipId: string;
  changeId?: string | null;
  fields: AwardeeWritePayload;
  expectedEditVersion?: number;
  baselineContentVersion?: number;
  correction?: "inPlace" | "newSubmission";
  operationId?: string;
}): Promise<CmsMembershipChange> => {
  const response = await api.patch<{ data?: CmsMembershipChange }>(
    `/v1/memberships/cms/${input.membershipId}`,
    {
      fields: input.fields,
      ...(input.changeId ? { changeId: input.changeId } : {}),
      ...(input.expectedEditVersion === undefined
        ? {}
        : { expectedEditVersion: input.expectedEditVersion }),
      ...(input.baselineContentVersion === undefined
        ? {}
        : { baselineContentVersion: input.baselineContentVersion }),
      ...(input.correction ? { correction: input.correction } : {}),
      ...(input.operationId ? { operationId: input.operationId } : {}),
    },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons simpan Awardee kosong.");
};

/** Ajukan SATU usulan terpilih (tidak menyapu seluruh draft scope). */
export const submitCmsAwardeeChange = async (
  changeId: string,
  expectedEditVersion: number,
): Promise<CmsMembershipChange> => {
  const response = await api.post<{ data?: CmsMembershipChange }>(
    `/v1/memberships/cms/changes/${changeId}/submit`,
    { expectedEditVersion },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pengajuan Awardee kosong.");
};

/** Batalkan usulan draft milik sendiri; baris live tidak tersentuh. */
export const cancelCmsAwardeeChange = async (input: {
  changeId: string;
  reason: string;
  expectedEditVersion?: number;
}): Promise<CmsMembershipChange> => {
  const response = await api.post<{ data?: CmsMembershipChange }>(
    `/v1/memberships/cms/changes/${input.changeId}/cancel`,
    {
      reason: input.reason,
      ...(input.expectedEditVersion === undefined
        ? {}
        : { expectedEditVersion: input.expectedEditVersion }),
    },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pembatalan usulan kosong.");
};

/** Riwayat usulan satu Awardee, termasuk keputusan yang sudah final. */
export const getCmsAwardeeChangeHistory = async (
  membershipId: string,
): Promise<CmsMembershipChange[]> => {
  const response = await api.get<{ data?: CmsMembershipChange[] }>(
    `/v1/memberships/cms/${membershipId}/changes`,
    { withCredentials: true },
  );
  return response.data.data ?? [];
};

/* ------------------------------------------------------------------ *
 * Pratinjau direktori prospektif
 * ------------------------------------------------------------------ */

export type CmsAwardeePreviewRow = {
  id: string;
  name: string;
  position: string;
  studyProgram: string;
  divisionName: string;
  proposed: boolean;
  live: boolean;
};

export type CmsAwardeeDirectoryPreview = {
  scope: {
    commissariatId: string;
    commissariatName: string | null;
    periodId: string;
    periodLabel: string | null;
    lifecycleStatus: string | null;
  };
  rows: CmsAwardeePreviewRow[];
  pendingRows: Array<CmsAwardeePreviewRow & { reason: string }>;
  counts: {
    livePublished: number;
    proposedIncluded: number;
    pending: number;
    notEligible: number;
  };
  selection: {
    policy: "ALL_OWN_SCOPE_ACTIVE_CHANGES" | "EXPLICIT_CHANGE_IDS";
    changeIds: string[];
    warnings: string[];
  };
};

/** Pratinjau direktori: presentasi publik dengan usulan di-overlay. */
export const getCmsAwardeeDirectoryPreview = async (input: {
  periodId: string;
  changeId?: string | null;
}): Promise<CmsAwardeeDirectoryPreview> => {
  const response = await api.get<{ data?: CmsAwardeeDirectoryPreview }>(
    cmsAwardeeDirectoryPreviewUrl({
      periodId: input.periodId,
      changeId: input.changeId ?? undefined,
    }),
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pratinjau Awardee kosong.");
};

/** Opsi divisi per scope; khusus admin global untuk tinjauan pemetaan impor. */
export const getCmsAwardeeScopeOptions = async (
  commissariatId: string,
  periodId: string,
): Promise<CmsAwardeeOptions> => {
  const query = `commissariatId=${encodeURIComponent(commissariatId)}&periodId=${encodeURIComponent(periodId)}`;
  const response = await api.get<{ data?: CmsAwardeeOptions }>(
    `/v1/memberships/cms/options?${query}`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons opsi scope kosong.");
};

/** Periode satu komisariat; hanya periode yang benar-benar ada yang dikembalikan. */
export const getCmsAwardeePeriodOptions = async (
  commissariatId: string,
): Promise<CmsAwardeeOptions> => {
  const query = `commissariatId=${encodeURIComponent(commissariatId)}`;
  const response = await api.get<{ data?: CmsAwardeeOptions }>(
    `/v1/memberships/cms/options?${query}`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons opsi periode kosong.");
};

export type AwardeeImportRowClassification =
  | "NEW"
  | "UPDATED"
  | "UNCHANGED"
  | "INVALID"
  | "AMBIGUOUS_MATCH"
  | "DUPLICATE_IN_FILE";

export type AwardeeImportRow = {
  rowNumber: number;
  classification: AwardeeImportRowClassification;
  errors: string[];
  rawValues: Record<string, unknown>;
  normalizedValues: {
    komisariat?: string | null;
    nama?: string | null;
    jabatan?: string | null;
    divisi?: string | null;
    prodi?: string | null;
  } | null;
  matchedMembershipId: string | null;
  mappedDivisionId: string | null;
};

export type AwardeeImportPreviewResult = {
  previewId: string;
  sourceFileHash: string;
  sourceSheet: string;
  totalRows: number;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
  rows: AwardeeImportRow[];
};

/** Unggah berkas Excel dan buat pratinjau impor Awardee. */
export const previewCmsAwardeeImport = async (
  file: File,
  commissariatId: string,
  periodId: string,
): Promise<AwardeeImportPreviewResult> => {
  const form = new FormData();
  form.append("file", file);
  form.append("commissariatId", commissariatId);
  form.append("periodId", periodId);
  const response = await api.post<{ data?: AwardeeImportPreviewResult }>(
    "/v1/membership-imports/preview",
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return pickData(response.data.data, "Respons pratinjau impor kosong.");
};

/** Simpan pratinjau ke data (status COMMITTED). */
export const commitCmsAwardeeImport = async (
  previewId: string,
  options: { confirmLargeImport?: boolean; backupEvidenceId?: string } = {},
): Promise<{ previewId: string; status: string }> => {
  const response = await api.post<{
    data?: { previewId: string; status: string };
  }>(
    "/v1/membership-imports/commit",
    { previewId, ...options },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons commit impor kosong.");
};

/** Ajukan batch impor untuk disetujui admin global. */
export const submitCmsAwardeeImport = async (
  previewId: string,
): Promise<{ previewId: string; status: string }> => {
  const response = await api.post<{
    data?: { previewId: string; status: string };
  }>(
    `/v1/membership-imports/${previewId}/submit`,
    {},
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pengajuan impor kosong.");
};

/** Setujui pemetaan divisi (khusus admin global) agar pratinjau ulang mengenalinya. */
export const reviewCmsAwardeeImportAlias = async (payload: {
  kind: "DIVISION";
  rawValue: string;
  commissariatId: string;
  periodId: string;
  divisionId: string;
}): Promise<void> => {
  await api.post("/v1/membership-imports/aliases/review", payload, {
    withCredentials: true,
  });
};

/* ------------------------------------------------------------------ *
 * Pemetaan Divisi & panduan template (T08 / #122)
 * ------------------------------------------------------------------ */

/** Satu masalah pada satu baris berkas, sudah berupa kalimat tindakan. */
export type CmsImportRowProblem = { code: string; message: string };

/** Satu pilihan pemetaan: nilai mentah berkas → Divisi resmi scope. */
export type CmsImportMapping = {
  rawValue: string;
  divisionId: string;
  divisionName: string;
};

/** Satu keputusan yang MASIH harus diambil operator. */
export type CmsImportMappingDecision = {
  rawValue: string;
  rawValueKey: string;
  rowNumbers: number[];
  choices: Array<{ id: string; name: string }>;
};

/**
 * Gerbang aksi yang dihitung server.
 *
 * UI memakai nilai ini untuk mengaktifkan tombol, dan server memanggilnya lagi
 * di dalam transaksinya — tombol yang tampak aktif tidak pernah ditolak dengan
 * alasan yang tidak terlihat pengguna.
 */
export type CmsImportBatchGate = {
  canCommit: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  blockedBy: string | null;
  message: string | null;
};

export type CmsImportDetailRow = {
  rowNumber: number;
  classification: string;
  problems: CmsImportRowProblem[];
  rawValues: Record<string, unknown>;
  normalizedValues: Record<string, unknown> | null;
  rawDivision: string;
  matchedMembershipId: string | null;
  matchedMembershipName: string | null;
  mappedDivisionId: string | null;
  mappedDivisionName: string | null;
  divisionVia: string | null;
  baselineContentVersion: number | null;
  /** Isi live sekarang, untuk kolom sebelum → sesudah. */
  live: {
    name: string;
    position: string;
    studyProgram: string;
    divisionName: string | null;
  } | null;
  changedFields: string[];
};

/** Ringkasan pratinjau lengkap; satu sumber untuk layar impor dan review. */
export type CmsImportDetail = {
  preview: {
    id: string;
    status: string;
    sourceFilename: string;
    commissariatId: string;
    periodId: string;
    periodLabel: string;
    commissariatName: string;
    expiresAt: string;
    committedAt: string | null;
    createdAt: string;
    counts: {
      totalRows: number;
      newCount: number;
      updatedCount: number;
      unchangedCount: number;
      invalidCount: number;
      ambiguousCount: number;
      duplicateCount: number;
    };
    rejectionReason: string | null;
  };
  mappings: CmsImportMapping[];
  mappingDecisions: CmsImportMappingDecision[];
  divisions: Array<{ id: string; name: string }>;
  gate: CmsImportBatchGate;
  rows: CmsImportDetailRow[];
};

/** Panduan kolom + daftar Divisi resmi; dokumen yang sama dengan di berkas. */
export type CmsImportGuide = {
  scope: { commissariatName: string; periodLabel: string } | null;
  dataSheet: string;
  emptyRows: number;
  columns: Array<{
    header: string;
    key: string;
    required: boolean;
    meaning: string;
    rule: string;
    examples: string[];
  }>;
  exampleHeaders: string[];
  exampleRows: string[][];
  divisions: string[];
  approvedAliases: Array<{ rawValue: string; divisionName: string }>;
};

/**
 * Ambil panduan template untuk satu scope.
 *
 * Dipanggil halaman impor supaya penjelasan di layar dan di dalam workbook
 * berasal dari dokumen yang sama — dua sumber terpisah pasti menyimpang.
 */
export const getCmsAwardeeImportGuide = async (scope?: {
  commissariatId: string;
  periodId: string;
} | null): Promise<CmsImportGuide> => {
  const response = await api.get<{ data?: CmsImportGuide }>(
    "/v1/membership-imports/template/guide",
    {
      params: scope?.commissariatId && scope?.periodId ? scope : undefined,
      withCredentials: true,
    },
  );
  return pickData(response.data.data, "Respons panduan impor kosong.");
};

/** Ringkasan satu pratinjau/batch, sudah dinilai ulang oleh server. */
export const getCmsAwardeeImportDetail = async (
  previewId: string,
): Promise<CmsImportDetail> => {
  const response = await api.get<{ data?: CmsImportDetail }>(
    `/v1/membership-imports/${previewId}`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pratinjau impor kosong.");
};

/**
 * Simpan pilihan pemetaan Divisi pada pratinjau.
 *
 * Server mengganti seluruh himpunan pemetaan (bukan menambal sebagian), lalu
 * mengembalikan ringkasan yang sudah dinilai ulang — jadi pilihan yang dihapus
 * operator benar-benar hilang, dan angka yang ia lihat adalah angka yang akan
 * disimpan.
 */
export const saveCmsAwardeeImportMappings = async (
  previewId: string,
  mappings: Array<{ rawValue: string; divisionId: string }>,
): Promise<CmsImportDetail> => {
  const response = await api.patch<{ data?: CmsImportDetail }>(
    `/v1/membership-imports/${previewId}/mappings`,
    { mappings },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons penyimpanan pemetaan kosong.");
};

/**
 * Pratinjau DIREKTORI PUBLIK untuk satu batch impor.
 *
 * Susunannya datang dari komposisi T07 yang sama dengan halaman publik, jadi
 * yang dilihat reviewer adalah hasil akhir yang sesungguhnya — bukan tabel
 * input mentah. Usulan yang belum akan tampil tetap dilaporkan sebagai
 * `pendingRows` beserta alasannya.
 */
export type CmsImportDirectoryPreview = CmsAwardeeDirectoryPreview & {
  batch: {
    id: string;
    status: string;
    sourceFilename: string;
    proposedChangeCount: number;
    mappings: CmsImportMapping[];
    changesPublicDirectory: boolean;
  };
};

export const getCmsAwardeeImportDirectoryPreview = async (
  previewId: string,
): Promise<CmsImportDirectoryPreview> => {
  const response = await api.get<{ data?: CmsImportDirectoryPreview }>(
    `/v1/membership-imports/${previewId}/directory-preview`,
    { withCredentials: true },
  );
  return pickData(
    response.data.data,
    "Respons pratinjau direktori batch kosong.",
  );
};

/**
 * Baris antrean review Awardee manual: satu USULAN, bukan satu Membership.
 *
 * `membership` membawa keadaan live saat ini (untuk kolom sebelum/sesudah dan
 * deteksi baseline usang), sedangkan field tingkat atas adalah isi usulan yang
 * diajukan.
 */
export type CmsMembershipReviewItem = CmsMembershipChange & {
  membership: {
    id: string;
    commissariatId: string;
    periodId: string;
    publicationStatus: CmsAwardeePublicationStatus;
    membershipStatus: CmsAwardeeMembershipStatus;
    contentVersion: number;
    name: string;
    position: string;
    studyProgram: string;
    divisionId: string | null;
    commissariatName: string | null;
    periodLabel: string | null;
    periodLifecycleStatus: "OPEN" | "CLOSED" | null;
    divisionName: string | null;
  };
  proposedDivisionName: string | null;
  baselineDivisionName: string | null;
  /** Baris live sudah berubah: penerbitan akan menolak dengan 409. */
  baselineStale: boolean;
  baselineStaleReasons: string[];
};

/** Antrean pengajuan manual (SUBMITTED) untuk halaman Persetujuan Awardee. */
export const getCmsAwardeeReviewQueue = async (): Promise<
  CmsMembershipReviewItem[]
> => {
  const response = await api.get<{ data?: CmsMembershipReviewItem[] }>(
    "/v1/memberships/cms/review",
    { withCredentials: true },
  );
  return response.data.data ?? [];
};

/**
 * Setujui pengajuan sekaligus terbitkan (khusus admin global).
 *
 * `changeId` adalah ID USULAN. `expectedEditVersion` membuat klik ganda dan
 * reviewer kedua menghasilkan konflik 409 yang dapat dipulihkan, bukan
 * penerbitan kedua.
 */
export const approveCmsAwardee = async (
  changeId: string,
  expectedEditVersion?: number,
): Promise<void> => {
  await api.post(
    `/v1/memberships/cms/changes/${changeId}/approve`,
    expectedEditVersion === undefined ? {} : { expectedEditVersion },
    { withCredentials: true },
  );
};

/** Tolak pengajuan dengan catatan wajib (khusus admin global). */
export const rejectCmsAwardee = async (
  changeId: string,
  reason: string,
  expectedEditVersion?: number,
): Promise<void> => {
  await api.post(
    `/v1/memberships/cms/changes/${changeId}/reject`,
    {
      reason,
      ...(expectedEditVersion === undefined ? {} : { expectedEditVersion }),
    },
    { withCredentials: true },
  );
};

/**
 * Arsipkan usulan yang ditinggalkan (khusus admin global).
 *
 * Dipakai supaya penutupan Periode tidak pernah terblokir selamanya oleh draft
 * atau pengajuan yang tak lagi dilanjutkan. TIDAK PERNAH mengubah atau
 * menghapus baris Awardee live.
 */
export const archiveCmsAwardeeChange = async (input: {
  changeId: string;
  reason: string;
  expectedEditVersion?: number;
}): Promise<void> => {
  await api.post(
    `/v1/memberships/cms/changes/${input.changeId}/archive`,
    {
      reason: input.reason,
      ...(input.expectedEditVersion === undefined
        ? {}
        : { expectedEditVersion: input.expectedEditVersion }),
    },
    { withCredentials: true },
  );
};

export type CmsImportBatch = {
  id: string;
  sourceFilename: string;
  status: string;
  totalRows: number;
  newCount: number;
  updatedCount: number;
  unchangedCount: number;
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
  committedAt: string | null;
  createdAt: string;
  uploaderName: string;
  commissariatName: string;
  periodLabel: string;
  /**
   * Pemetaan Divisi yang ikut batch ini.
   *
   * Sengaja dikirim bersama daftar batch supaya Admin melihat "nilai di berkas
   * → Divisi resmi" BERDAMPINGAN dengan datanya, bukan di layar terpisah yang
   * mudah terlewat.
   */
  mappings: Array<{ rawValue: string; divisionName: string }>;
};

export type CmsImportBatchRow = {
  rowNumber: number;
  classification: string;
  problems: CmsImportRowProblem[];
  rawValues: Record<string, unknown>;
  normalizedValues: Record<string, unknown> | null;
  rawDivision: string;
  mappedDivisionId: string | null;
  mappedDivisionName: string | null;
  divisionVia: string | null;
  changedFields: string[];
  live: CmsImportDetailRow["live"];
};

/** Antrean batch impor untuk admin global, default status SUBMITTED. */
export const getCmsImportBatches = async (
  status = "SUBMITTED",
): Promise<CmsImportBatch[]> => {
  const response = await api.get<{ data?: CmsImportBatch[] }>(
    "/v1/membership-imports",
    { params: { status }, withCredentials: true },
  );
  return response.data.data ?? [];
};

/**
 * Isi satu batch impor untuk pratinjau di halaman persetujuan.
 *
 * Bentuknya adalah ringkasan lengkap yang SAMA dengan layar impor
 * (`CmsImportDetail`): masalah per baris, nilai mentah Divisi, tujuan
 * pemetaannya, dan gerbang aksi. Reviewer dan pengunggah karena itu membaca
 * angka yang sama dari satu sumber.
 */
export const getCmsImportBatchDetail = async (
  id: string,
): Promise<CmsImportDetail> => {
  const response = await api.get<{ data?: CmsImportDetail }>(
    `/v1/membership-imports/${id}`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pratinjau batch kosong.");
};

/** Setujui batch impor sekaligus terbitkan barisnya (khusus admin global). */
export const approveCmsImportBatch = async (id: string): Promise<void> => {
  await api.post(
    `/v1/membership-imports/${id}/approve`,
    {},
    { withCredentials: true },
  );
};

/** Tolak batch impor dengan catatan wajib (khusus admin global). */
export const rejectCmsImportBatch = async (
  id: string,
  reason: string,
): Promise<void> => {
  await api.post(
    `/v1/membership-imports/${id}/reject`,
    { reason },
    { withCredentials: true },
  );
};
