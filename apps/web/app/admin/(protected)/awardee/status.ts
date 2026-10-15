/**
 * Label dan kelas status publikasi Awardee.
 *
 * Selaras dengan pola `berita/status.ts` dan `proker/status.ts`: warna
 * semantik hanya untuk status, aksen `genbi-blue` tetap untuk aksi.
 */

export const AWARDEE_STATUS_BADGE =
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold";

export const AWARDEE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Menunggu persetujuan",
  APPROVED: "Disetujui",
  PUBLISHED: "Terbit",
  REJECTED: "Ditolak",
  ARCHIVED: "Arsip",
};

export const AWARDEE_STATUS_CLASS: Record<string, string> = {
  DRAFT: "border-slate-200 bg-slate-100 text-slate-600",
  SUBMITTED: "border-amber-200 bg-amber-50 text-amber-700",
  APPROVED: "border-genbi-haze bg-genbi-light text-genbi-blue",
  PUBLISHED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  ARCHIVED: "border-slate-200 bg-slate-50 text-slate-500",
};

export const awardeeStatusClass = (status: string): string =>
  AWARDEE_STATUS_CLASS[status] ?? AWARDEE_STATUS_CLASS.DRAFT;

export const AWARDEE_MEMBERSHIP_LABEL: Record<string, string> = {
  ACTIVE: "Aktif",
  INACTIVE: "Nonaktif",
};

/*
 * Label status USULAN perubahan, dipisahkan dari status publikasi baris.
 *
 * Keduanya sengaja tidak digabung: entri terbit yang sedang diusulkan
 * perubahannya tetap berstatus "Terbit" di halaman publik, sementara usulannya
 * berstatus "Menunggu persetujuan". Satu kolom gabungan akan menyembunyikan
 * fakta itu dari operator.
 */
export const CHANGE_STATUS_BADGE =
  "inline-flex items-center rounded-[4px] border px-2 py-0.5 text-xs font-semibold";

export const CHANGE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft usulan",
  SUBMITTED: "Menunggu persetujuan",
  APPROVED: "Sudah diterbitkan",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
};

export const CHANGE_STATUS_CLASS: Record<string, string> = {
  DRAFT: "border-slate-200 bg-slate-100 text-slate-600",
  SUBMITTED: "border-amber-200 bg-amber-50 text-amber-700",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-700",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  CANCELLED: "border-slate-200 bg-slate-50 text-slate-500",
};

export const changeStatusClass = (status: string): string =>
  CHANGE_STATUS_CLASS[status] ?? CHANGE_STATUS_CLASS.DRAFT;
