/*
 * Domain murni untuk detail Program Kerja CMS.
 *
 * Berkas ini sengaja bebas I/O (tanpa Prisma/Express) supaya keputusan akses
 * dokumen privat, normalisasi galeri, dan pembacaan jadwal dapat diuji sebagai
 * fungsi murni.
 */

import { inferScheduleMode, toCalendarDate, type ProgramScheduleColumns } from './program-write';

/** Peran CMS yang dikenal controller Program Kerja. */
export type ProgramCmsRole = 'ADMIN_GLOBAL' | 'SEKRETARIS_UMUM' | 'SEKRETARIS_DIVISI';

const ADMIN_ROLE: ProgramCmsRole = 'ADMIN_GLOBAL';

const KNOWN_ROLES: string[] = ['ADMIN_GLOBAL', 'SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI'];

/**
 * Boleh tidaknya Proposal/LPJ diunduh pada endpoint privat.
 *
 * Aturan (spec redesign CMS):
 * - tanpa sesi/peran (atau peran tak dikenal) → ditolak;
 * - ADMIN_GLOBAL boleh saat review (`SUBMITTED`), plus `APPROVED`/`PUBLISHED`;
 * - sekretaris lintas komisariat hanya setelah `APPROVED`/`PUBLISHED`.
 *
 * `DRAFT`, `REJECTED`, dan `ARCHIVED` tidak pernah dapat diunduh.
 *
 * Aturan ini SENGAJA tidak berubah untuk T11 (#126): ia menilai PERAN terhadap
 * STATUS PROGRAM. Pembatas tambahan untuk dokumen yang masih ditahap (`STAGED`)
 * hidup di `program-artifact.ts#canDownloadProgramArtifactRow`, yang memanggil
 * fungsi ini lebih dulu — sehingga perilaku lama tetap utuh untuk semua
 * pemanggil yang sudah ada.
 */
export const canDownloadProgramArtifact = (
  role: string | null | undefined,
  publicationStatus: string | null | undefined,
): boolean => {
  if (!role || !KNOWN_ROLES.includes(role)) return false;
  const reviewable = publicationStatus === 'APPROVED' || publicationStatus === 'PUBLISHED';
  if (reviewable) return true;
  return role === ADMIN_ROLE && publicationStatus === 'SUBMITTED';
};

/** Label periode untuk ditampilkan di daftar/detail; `null` bila belum tertaut. */
export const programPeriodLabel = (
  period: { label: string } | null | undefined,
): string | null => (period?.label ? period.label : null);

/** Baris galeri legacy (`foto1`..`foto6`) dalam urutan tampil. */
export const programGallery = (
  legacyPhotos: Array<string | null | undefined>,
  photos: Array<{ filePath: string }>,
): string[] => [
  ...new Set(
    [...legacyPhotos, ...photos.map((photo) => photo.filePath)].filter(
      (photo): photo is string => typeof photo === 'string' && photo.trim().length > 0,
    ),
  ),
];

/** Apakah Program Kerja memiliki minimal satu dokumentasi. */
export const hasProgramGallery = (
  legacyPhotos: Array<string | null | undefined>,
  photos: Array<{ filePath: string }>,
): boolean => programGallery(legacyPhotos, photos).length > 0;

/**
 * Bentuk jadwal baca untuk kontrak CMS.
 *
 * Dipakai supaya CMS dan permukaan publik memakai ATURAN yang sama, bukan dua
 * formatter yang bisa menyimpang: modenya disimpulkan dari kolom tersimpan
 * (`scheduleMode` null = warisan lama) dan endpointnya diteruskan sebagai
 * tanggal kalender `YYYY-MM-DD`, tanpa parsing teks apa pun.
 *
 * `tanggalProker` sengaja tetap dikirim: 104 dari 153 baris rekonsiliasi punya
 * tanggal kalender tetapi `startDate` kosong, sehingga tanpa field itu label
 * CMS jatuh ke "Periode ..." padahal halaman publik menampilkan tanggalnya.
 */
export type ProgramScheduleReadModel = {
  scheduleMode: string | null;
  startDate: string | null;
  endDate: string | null;
  dateLabel: string | null;
  tanggalProker: string | null;
};

export const programScheduleReadModel = (
  program: ProgramScheduleColumns,
): ProgramScheduleReadModel => ({
  scheduleMode: inferScheduleMode(program),
  startDate: toCalendarDate(program.startDate),
  endDate: toCalendarDate(program.endDate),
  dateLabel: program.dateLabel?.trim() || null,
  tanggalProker: toCalendarDate(program.tanggalProker),
});
