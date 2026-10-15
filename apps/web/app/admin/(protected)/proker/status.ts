/**
 * Label dan kelas status Program Kerja.
 *
 * Selaras dengan pola `berita/status.ts`: warna semantik hanya untuk status,
 * aksen `genbi-blue` tetap untuk aksi dan tautan.
 */

export const PROGRAM_STATUS_BADGE =
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold";

export const PROGRAM_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  PUBLISHED: "Terbit",
  REJECTED: "Ditolak",
  ARCHIVED: "Arsip",
};

export const PROGRAM_STATUS_CLASS: Record<string, string> = {
  DRAFT: "border-slate-200 bg-slate-100 text-slate-600",
  SUBMITTED: "border-amber-200 bg-amber-50 text-amber-700",
  APPROVED: "border-genbi-haze bg-genbi-light text-genbi-blue",
  PUBLISHED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  ARCHIVED: "border-slate-200 bg-slate-50 text-slate-500",
};

export const programStatusClass = (status: string): string =>
  PROGRAM_STATUS_CLASS[status] ?? PROGRAM_STATUS_CLASS.DRAFT;

export const PROGRAM_EXECUTION_LABEL: Record<string, string> = {
  PLANNED: "Terencana",
  ONGOING: "Berjalan",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan",
};

export const PROGRAM_EXECUTION_CLASS: Record<string, string> = {
  PLANNED: "border-slate-200 bg-slate-50 text-slate-600",
  ONGOING: "border-sky-200 bg-sky-50 text-sky-700",
  COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  CANCELLED: "border-red-200 bg-red-50 text-red-700",
};

/** Kelas badge status pelaksanaan; default netral untuk nilai tak dikenal. */
export const programExecutionClass = (status: string): string =>
  PROGRAM_EXECUTION_CLASS[status] ?? PROGRAM_EXECUTION_CLASS.PLANNED;

/** Penanda kolom kosong yang jujur (bukan tanda hubung kosong tanpa makna). */
export const EMPTY_VALUE = "Belum diisi";
