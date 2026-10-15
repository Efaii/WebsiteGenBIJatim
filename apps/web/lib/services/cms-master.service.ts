import api from "@/lib/api";

/**
 * Klien master data Komisariat → Periode → Divisi untuk halaman admin
 * `/admin/data`.
 *
 * Semua operasi tulis hanya berhasil untuk sesi ADMIN_GLOBAL; pesan error dari
 * API (mis. periode masih dipakai) diteruskan apa adanya supaya UI tidak
 * menampilkan sukses palsu.
 */

export type CmsMasterDivision = {
  id: string;
  name: string;
};

export type CmsMasterPeriod = {
  id: string;
  label: string;
  lifecycleStatus: "OPEN" | "CLOSED";
  closedAt: string | null;
  divisions: CmsMasterDivision[];
};

export type CmsMasterCommissariat = {
  id: string;
  slug: string;
  name: string;
  periods: CmsMasterPeriod[];
};

export type CopyDivisionsResult = {
  targetPeriodId: string;
  targetLabel: string;
  sourcePeriodId: string;
  sourceLabel: string;
  created: number;
  skipped: number;
  ignoredInvalid: number;
  createdNames: string[];
  skippedNames: string[];
};

/** Pemakaian satu Divisi; dipakai untuk menjelaskan penolakan penghapusan. */
export type CmsDivisionUsage = {
  memberships: number;
  programs: number;
  assignments: number;
  importAliases: number;
  importRows: number;
  membershipChanges: number;
  description: string | null;
};

export type CmsDivisionAccountState = { activeAccounts: number };

export type CmsDivision = {
  id: string;
  name: string;
  /** `null` bila baris warisan belum di-backfill; UI tidak perlu menampilkannya. */
  nameKey: string | null;
  effectiveNameKey: string;
  commissariatId: string;
  periodId: string;
  usage: CmsDivisionUsage;
  account: CmsDivisionAccountState;
  referenceCount: number;
};

export type CmsDivisionReadiness = {
  lifecycle: { status: "OPEN" | "CLOSED"; closedAt: string | null; note: string };
  divisions: {
    count: number;
    nameKeyComplete: boolean;
    nameKeyMissing: number;
    /** Enam Divisi hanyalah contoh operasional, bukan syarat sistem. */
    referenceCardinality: number;
  };
  accounts: {
    approvedDivisions: number | null;
    activeAccounts: number | null;
    /** `null` berarti modul pengajuan akun belum tersedia — bukan nol. */
    pendingRequests: number | null;
    unavailable: boolean;
    divisionsWithoutAccount: string[];
    note: string;
  };
  content: {
    publishedAwardee: number;
    publishedPrograms: number;
    profil: { labelScoped: true; periodSlug: string; available: boolean };
  };
};

/**
 * Setup/kesiapan Divisi satu Komisariat–Periode.
 *
 * Sekretaris umum selalu menerima penugasannya; Admin Global menyebut scope
 * secara eksplisit. Server tidak pernah mempercayai scope dari client, jadi
 * parameter di sini hanya *permintaan*, bukan penentu kewenangan.
 */
export type CmsDivisionSetup = {
  context: {
    role: "ADMIN_GLOBAL" | "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: "OPEN" | "CLOSED";
      closedAt: string | null;
      closureReason: string | null;
    };
    canManageDivisions: boolean;
    writeBlockedReason: string | null;
  };
  divisions: CmsDivision[];
  readiness: CmsDivisionReadiness;
  copySources: Array<{
    id: string;
    label: string;
    lifecycleStatus: "OPEN" | "CLOSED";
    divisionCount: number;
    isOpen: boolean;
  }>;
  sourceDivisions: Record<string, Array<{ id: string; name: string }>>;
};

const pickData = <T>(data: T | undefined, message: string): T => {
  if (data === undefined) throw new Error(message);
  return data;
};

/**
 * Daftar komisariat beserta periode dan divisinya.
 *
 * Daftar ini adalah master publik dan TIDAK boleh dipakai sebagai sumber
 * kesiapan akun/publikasi: ia tidak memuat fakta tersebut. Gunakan
 * `getCmsDivisionSetup` untuk panel kesiapan ber-scope.
 */
export const getCmsMasters = async (): Promise<CmsMasterCommissariat[]> => {
  const response = await api.get<{ data?: CmsMasterCommissariat[] }>(
    "/v1/masters",
    { withCredentials: true },
  );
  return Array.isArray(response.data.data) ? response.data.data : [];
};

/**
 * Setup/kesiapan Divisi satu Komisariat–Periode (Admin Global & Sekretaris umum).
 *
 * `periodId` boleh dikosongkan oleh halaman Sekretaris umum: server memakai
 * periode penugasan akun dan menolak ID yang menyimpang, sehingga client tidak
 * pernah menjadi penentu kewenangan.
 */
export const getCmsDivisionSetup = async (scope: {
  periodId?: string;
  commissariatId?: string;
}): Promise<CmsDivisionSetup> => {
  const params = new URLSearchParams();
  if (scope.periodId) params.set("periodId", scope.periodId);
  if (scope.commissariatId) params.set("commissariatId", scope.commissariatId);
  const query = params.toString();
  const response = await api.get<{ data?: CmsDivisionSetup }>(
    `/v1/masters/divisions/setup${query ? `?${query}` : ""}`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Setup Divisi tidak tersedia.");
};

/** Buat Periode baru; label wajib berformat YYYY/YYYY. */
export const createCmsPeriod = async (input: {
  commissariatId: string;
  label: string;
}): Promise<{ id: string; label: string; commissariatId: string }> => {
  const response = await api.post<{
    data?: { id: string; label: string; commissariatId: string };
  }>("/v1/masters/periods", input, { withCredentials: true });
  return pickData(response.data.data, "Respons buat periode kosong.");
};

/** Hapus Periode; 409 bila masih punya Divisi/Awardee/ProgramKerja. */
export const deleteCmsPeriod = async (id: string): Promise<void> => {
  await api.delete(`/v1/masters/periods/${id}`, { withCredentials: true });
};

/** Buat Divisi baru pada satu Periode. */
export const createCmsDivision = async (input: {
  name: string;
  commissariatId: string;
  periodId: string;
}): Promise<CmsDivision> => {
  const response = await api.post<{ data?: CmsDivision }>(
    "/v1/masters/divisions",
    input,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons buat divisi kosong.");
};

/**
 * Ganti nama Divisi tanpa mengubah identitasnya.
 *
 * `expectedNameKey` adalah penjaga optimistis: bila nama sudah diubah akun lain
 * sejak daftar dimuat, server menjawab 409 alih-alih menimpa perubahan itu.
 */
export const renameCmsDivision = async (
  id: string,
  input: { name: string; expectedNameKey?: string },
): Promise<CmsDivision> => {
  const response = await api.patch<{ data?: CmsDivision }>(
    `/v1/masters/divisions/${id}`,
    input,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons ubah nama divisi kosong.");
};

/** Hapus Divisi; 409 bila masih dipakai Membership/ProgramKerja/akun/pratinjau. */
export const deleteCmsDivision = async (id: string): Promise<void> => {
  await api.delete(`/v1/masters/divisions/${id}`, { withCredentials: true });
};

/** Salin nama Divisi dari Periode sumber ke Periode tujuan (idempoten). */
export const copyCmsPeriodDivisions = async (
  targetPeriodId: string,
  fromPeriodId: string,
): Promise<CopyDivisionsResult> => {
  const response = await api.post<{ data?: CopyDivisionsResult }>(
    `/v1/masters/periods/${targetPeriodId}/copy-divisions`,
    { fromPeriodId },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons salin divisi kosong.");
};

/**
 * Inventaris pekerjaan penutupan Periode.
 *
 * `records[].resolvable` ditentukan server dari registry resolver: UI tidak
 * boleh menebak sendiri status mana yang boleh diarsipkan. `items[].kind`
 * menyebut resolver yang menghitungnya (`null` bila modul itu belum memasang
 * resolver), sehingga jenis blocker dari tiket downstream tidak pernah menjadi
 * jalan buntu yang tak terlihat.
 */
export type PeriodClosureInventory = {
  period: { id: string; label: string; lifecycleStatus: 'OPEN' | 'CLOSED'; closedAt: string | null };
  items: { key: string; label: string; count: number; kind: string | null }[];
  records: { kind: string; id: string; label: string; status: string; resolvable: boolean }[];
  unresolvedCount: number;
};
export const getCmsPeriodClosureInventory = async (id: string): Promise<PeriodClosureInventory> => {
  const response = await api.get<{ data?: PeriodClosureInventory }>(`/v1/masters/periods/${id}/closure-inventory`, { withCredentials: true });
  return pickData(response.data.data, 'Inventaris penutupan tidak tersedia.');
};
export const closeCmsPeriod = async (id: string, reason: string): Promise<void> => {
  await api.post(`/v1/masters/periods/${id}/close`, { reason }, { withCredentials: true });
};
export const resolveCmsPeriodWork = async (periodId: string, input: { kind: string; id: string; reason: string }): Promise<void> => {
  await api.post(`/v1/masters/periods/${periodId}/resolve-work`, input, { withCredentials: true });
};
