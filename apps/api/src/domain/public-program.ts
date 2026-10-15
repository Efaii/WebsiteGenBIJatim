import {
  inferScheduleMode,
  toCalendarDate,
  type ProgramScheduleColumns,
} from "./program-write";
import {
  projectProgramGallery,
  type ProgramGalleryProjection,
  type ProgramMediaRow,
} from "./program-media";

type ProgramPhoto = { filePath: string };

export const isCancelledProgramStatus = (value: string) =>
  value.trim().toLowerCase().includes('cancel');

export const publicProgramWhere = () => ({
  publicationStatus: 'PUBLISHED' as const,
  executionStatus: { not: 'CANCELLED' as const },
  status: { not: { contains: 'cancel' } },
});

type PublicProgramRecord = {
  id: string;
  programKe: number;
  namaProker: string;
  divisi: string;
  formatPelaksanaan: string;
  status: string;
  deskripsiProker: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  foto1: string | null;
  foto2: string | null;
  foto3: string | null;
  foto4: string | null;
  foto5: string | null;
  foto6: string | null;
  photos: ProgramPhoto[];
  publicationStatus: string;
  executionStatus: string;
  commissariat?: { name: string; slug: string };
  /* Kolom jadwal (warisan); opsional supaya pemanggil lama tetap kompil. */
  scheduleMode?: string | null;
  tanggalProker: Date | null;
  dateLabel: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  /* Objectives tersimpan sebagai Json; proyeksi meneruskan string bersih. */
  objectives?: unknown;
  period?: { label: string | null } | null;
  /*
   * T10 (#124). Semuanya OPSIONAL supaya setiap pemanggil lama
   * (`public-program.test.ts`, proyeksi CMS, skrip) tetap kompil dan tetap
   * menghasilkan galeri yang sama: tanpa `hasManagedGallery` yang bernilai
   * true, proyeksi memakai derivasi warisan seperti sebelumnya.
   */
  hasManagedGallery?: boolean | null;
  mediaAssets?: ProgramMediaRow[] | null;
};

/**
 * Format satu tanggal kalender persis seperti kartu publik (`id-ID`, UTC).
 *
 * Diekspor supaya kontrak CMS memakai format yang identik: perbedaan format
 * antara pratinjau admin dan halaman publik pernah terjadi dan dianggap regresi.
 */
export const programCalendarLabel = (value: Date): string =>
  value.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Jadwal tampilan program publik.
 *
 * Aturan (ADR 0008/0009 + keputusan koordinator T09):
 * - `dateLabel` teks SELALU menang bila ada; itu satu-satunya tempat jadwal
 *   berkala/kondisional dan rentang hasil rekonsiliasi hidup, dan tidak boleh
 *   ditimpa tanggal turunan.
 * - Tanpa label: tanggal kalender yang dapat dipastikan diformat; rentang
 *   lengkap ditampilkan sebagai `mulai - selesai`.
 * - Tanpa label dan tanpa tanggal: label Periode (atau `fallbackLabel`).
 *
 * `dateIso` tetap menjadi penanda kronologi. Untuk rentang, penandanya adalah
 * tanggal SELESAI (ADR 0009), bukan tanggal mulai.
 *
 * Dua bentuk pemanggilan dipertahankan supaya tes/konsumen lama
 * (`programDate(date, label)`) tetap bekerja:
 * - `programDate(columns)` — bentuk lengkap, dipakai proyeksi.
 * - `programDate(tanggalProker, dateLabel)` — bentuk lama tanpa kolom rentang.
 */
export function programDate(
  program: PublicProgramRecord | (Date | null),
  label?: string | null,
): {
  date: string;
  dateIso: string | null;
  dateLabel: string | null;
  scheduleMode: string | null;
} {
  const columns: ProgramScheduleColumns =
    program instanceof Date || program === null
      ? {
          scheduleMode: null,
          tanggalProker: program,
          dateLabel: label ?? null,
          startDate: null,
          endDate: null,
        }
      : {
          scheduleMode: program.scheduleMode ?? null,
          tanggalProker: program.tanggalProker,
          dateLabel: program.dateLabel,
          startDate: program.startDate ?? null,
          endDate: program.endDate ?? null,
        };
  const periodLabel =
    program instanceof Date || program === null
      ? null
      : program.period?.label ?? null;
  const fallback = periodLabel ?? 'Periode 2025/2026';
  return buildProgramDate(columns, fallback);
}

const buildProgramDate = (
  program: ProgramScheduleColumns,
  fallback: string,
) => {
  const mode = inferScheduleMode(program);
  const start = toCalendarDate(program.startDate);
  const end = toCalendarDate(program.endDate);
  const label = program.dateLabel?.trim() ?? '';
  /*
   * Penanda kalender: kolom tersimpan `tanggalProker` (penanda resmi ADR 0009),
   * lalu tanggal SELESAI untuk rentang, lalu tanggal MULAI untuk jadwal
   * bertanggal tunggal yang penandanya belum tersimpan.
   *
   * Urutan ini penting: draft rentang yang baru terisi sebagian tidak pernah
   * diam-diam terbaca sebagai kegiatan bertanggal, sedangkan jadwal tunggal yang
   * tanggalnya sudah diisi tetap muncul walaupun penandanya belum ditulis ulang.
   * Mode TEXT tidak pernah punya penanda, sehingga kegiatan berkala tidak masuk
   * kronologi.
   */
  const marker =
    mode === 'TEXT'
      ? null
      : program.tanggalProker ??
        (mode === 'RANGE' ? program.endDate ?? null : program.startDate ?? null);

  /*
   * Rentang lengkap dan berbeda ditampilkan utuh ketika tidak ada label teks.
   * Label teks tetap lebih dulu karena rentang hasil rekonsiliasi sering
   * memuat rangkaian sesi yang tidak dapat diringkas menjadi dua tanggal.
   */
  const rangeLabel =
    !label && start && end && start !== end
      ? `${programCalendarLabel(new Date(`${start}T00:00:00.000Z`))} - ${programCalendarLabel(new Date(`${end}T00:00:00.000Z`))}`
      : null;

  const display =
    label || rangeLabel || (marker ? programCalendarLabel(marker) : fallback);

  /*
   * `dateLabel` mempertahankan aturan lama PERSIS untuk baris yang sudah punya
   * perilaku tetap:
   * - label teks menang bila ada (termasuk saat tanggal kalender juga ada);
   * - bila ada tanggal kalender tanpa label, nilainya `null` seperti sebelumnya;
   * - bila tidak ada tanggal sama sekali, jatuh ke label Periode.
   *
   * Satu tambahan yang memang diperlukan: rentang baru tanpa label teks
   * menghasilkan label rentang, supaya kartu menampilkan rentang yang sama
   * dengan yang dilihat operator di pratinjau.
   */
  const dateLabel = label || (marker ? rangeLabel : fallback);

  return {
    date: display,
    dateIso: marker ? toCalendarDate(marker) : null,
    dateLabel,
    scheduleMode: mode,
  };
};

export const programGallery = (
  legacyPhotos: Array<string | null>,
  photos: ProgramPhoto[],
) => [
  ...new Set(
    [...legacyPhotos, ...photos.map((photo) => photo.filePath)]
      .filter((photo): photo is string => Boolean(photo)),
  ),
];

/*
 * ---------------------------------------------------------------------------
 * T12 (#126) — PROYEKSI GALERI VERSI TERBIT.
 *
 * Sebelum T12, ketiga permukaan publik (`/api/commissariats/:slug`,
 * `/api/commissariats/proker`, `/api/commissariats/:slug/proker/:id`) mengirim
 * `foto1..foto6` + `ProgramKerjaPhoto` APA ADANYA. Itu cukup selama belum ada
 * galeri kelolaan, karena `foto1..foto6` memang sumber kebenarannya.
 *
 * Setelah promosi revisi, `foto1..foto6` hanyalah CERMIN dari galeri terbit
 * (T10 menulisnya sebagai proyeksi, bukan sebagai data), sedangkan urutan dan
 * cover yang sebenarnya hidup pada baris `ProgramMediaAsset`. Tanpa memuat
 * baris-baris itu, halaman publik akan kehilangan urutan, cover, dan teks
 * alternatif yang baru saja dipromosikan - padahal CMS/pratinjau sudah
 * memakainya, sehingga kedua permukaan akan menyimpang.
 *
 * Karena itu `publicProgramInclude` menjadi satu-satunya cara permukaan publik
 * mengambil program: ia selalu menyertakan baris media cakupan PROGRAM
 * (`revisionId: null`) dengan urutan yang sama dengan proyeksi CMS.
 *
 * Baris revisi yang masih ditahan TIDAK PERNAH ikut: filternya eksplisit
 * `revisionId: null`, sehingga usulan yang belum disetujui tidak dapat bocor ke
 * daftar, detail, sitemap, atau kartu mana pun.
 *
 * Bentuknya sengaja MUTABLE (bukan `as const`): Prisma menuntut array `orderBy`
 * yang mutable, dan `as const` membuat tipe `readonly` yang ditolak.
 */
export const publicProgramInclude = () => ({
  photos: { select: { filePath: true }, orderBy: { createdAt: 'asc' as const } },
  mediaAssets: {
    where: { revisionId: null },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
  },
});

/**
 * Apakah baris media layak disajikan di permukaan publik.
 *
 * Hanya berkas yang SUDAH publik. Berkas yang masih ditahan berada di storage
 * privat tanpa URL yang dapat ditebak; memasukkannya ke proyeksi publik akan
 * menghasilkan `src` yang tidak dapat dimuat - dan pada galeri kelolaan itu
 * berarti cover yang rusak.
 */
const isServedPublicMedia = (row: ProgramMediaRow): boolean => row.status === 'PUBLIC';

/**
 * Galeri versi TERBIT dari baris kelolaan.
 *
 * `null` berarti "tidak ada galeri kelolaan" dan pemanggil harus memakai
 * derivasi warisan seperti sebelumnya. Array (termasuk array kosong) berarti
 * galeri kelolaan OTORITATIF — termasuk saat kosong, yang berarti "tanpa
 * dokumentasi", bukan "kembali ke foto warisan".
 */
export const publishedManagedMedia = (
  program: { hasManagedGallery?: boolean | null; mediaAssets?: ProgramMediaRow[] | null },
): ProgramMediaRow[] | null => {
  if (program.hasManagedGallery !== true) return null;
  return (program.mediaAssets ?? []).filter(isServedPublicMedia);
};

/**
 * Proyeksi galeri+cover bersama (T10 / #124).
 *
 * `hasManagedGallery` yang bernilai true membuat galeri kelolaan otoritatif;
 * selain itu hasilnya adalah derivasi warisan yang PERSIS sama dengan yang
 * sudah tampil hari ini. `resolveSrc` sengaja tidak diisi di proyeksi publik:
 * hanya berkas yang sudah tersaji publik yang punya `src`, sehingga berkas
 * staging tidak pernah dapat bocor lewat endpoint publik.
 */
export const programDocumentation = (program: {
  id?: string;
  namaProker?: string;
  foto1?: string | null;
  foto2?: string | null;
  foto3?: string | null;
  foto4?: string | null;
  foto5?: string | null;
  foto6?: string | null;
  photos: ProgramPhoto[];
  hasManagedGallery?: boolean | null;
  mediaAssets?: ProgramMediaRow[] | null;
}): ProgramGalleryProjection => {
  const managed = publishedManagedMedia(program);
  return projectProgramGallery({
    programKerjaId: program.id ?? '',
    /*
     * Baris kelolaan otoritatif HANYA bila ada anggota yang benar-benar dapat
     * disajikan. Galeri kelolaan yang seluruh berkasnya masih ditahan karena
     * itu jatuh ke derivasi warisan alih-alih menampilkan galeri kosong: yang
     * sedang tayang tetap versi sebelumnya, dan itulah yang benar.
     */
    hasManagedGallery: managed !== null && managed.length > 0,
    revisionId: null,
    legacyPhotos: [
      program.foto1 ?? null,
      program.foto2 ?? null,
      program.foto3 ?? null,
      program.foto4 ?? null,
      program.foto5 ?? null,
      program.foto6 ?? null,
    ],
    photos: program.photos,
    mediaAssets: managed,
    title: program.namaProker ?? null,
  });
};

/**
 * Apakah program punya dokumentasi.
 *
 * T10 (#124): galeri KELOLAAN ikut dihitung, bukan hanya kolom warisan. Tanpa
 * itu, program yang dokumentasinya baru diunggah lewat CMS akan dilaporkan
 * "tanpa dokumentasi" — dan `orderProgramsDocumentationFirst` akan menaruhnya
 * di kelompok kartu teks walaupun covernya sudah dipilih operator.
 *
 * Field baru bersifat opsional, sehingga pemanggil lama yang hanya mengirim
 * kolom warisan tetap mendapat jawaban yang sama seperti sebelumnya.
 */
export const hasProgramDocumentation = (program: Pick<PublicProgramRecord, 'foto1' | 'foto2' | 'foto3' | 'foto4' | 'foto5' | 'foto6' | 'photos'> & {
  hasManagedGallery?: boolean | null;
  mediaAssets?: ProgramMediaRow[] | null;
}) =>
  programDocumentation(program).members.length > 0;

export const orderProgramsDocumentationFirst = <T extends Pick<PublicProgramRecord, 'foto1' | 'foto2' | 'foto3' | 'foto4' | 'foto5' | 'foto6' | 'photos' | 'hasManagedGallery' | 'mediaAssets'>>(programs: T[]) =>
  programs
    .map((program, index) => ({
      program,
      index,
      /*
       * Memakai `hasProgramDocumentation` yang sama dengan pemanggil lain, bukan
       * menyalin ekspresinya: kalau definisi dokumentasi berubah, urutan daftar
       * ikut berubah tanpa ada tempat kedua yang bisa tertinggal.
       */
      hasDocumentation: hasProgramDocumentation(program),
    }))
    .sort((left, right) => Number(right.hasDocumentation) - Number(left.hasDocumentation) || left.index - right.index)
    .map(({ program }) => program);

export const isPublicProgram = (program: {
  publicationStatus: string;
  executionStatus: string;
  status: string;
}) => (
  program.publicationStatus === 'PUBLISHED'
  && program.executionStatus !== 'CANCELLED'
  && !isCancelledProgramStatus(program.status)
);

/** Objectives tersimpan sebagai Json; proyeksi hanya meneruskan string bersih. */
const projectObjectives = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

/**
 * Proyeksi publik Program Kerja.
 *
 * `objectives` ikut diproyeksikan (sebelumnya tidak) supaya bagian "Tujuan
 * Kegiatan" benar-benar tampil di halaman publik, bukan hanya di pratinjau
 * admin. Jadwal memakai `programDate` yang sama dengan kontrak CMS, sehingga
 * label yang dilihat operator di pratinjau identik dengan hasil terbit.
 *
 * T10 (#124) menambahkan galeri terurut dan COVER:
 * - `gallery` tetap ada dengan tipe lama (daftar path) supaya kartu daftar dan
 *   pemanggil lama tidak putus;
 * - `cover` adalah anggota galeri yang dipilih operator — bukan berkas
 *   ketujuh — dan itulah yang dipakai kartu daftar sebagai gambar utama;
 * - `documentation` membawa urutan + alt + penanda cover untuk galeri detail.
 *
 * Semua field baru bersifat aditif: baris warisan tanpa galeri kelolaan
 * menghasilkan `cover` = gambar efektif pertama yang sudah tampil hari ini.
 */
export const projectPublicProgram = (program: PublicProgramRecord) => {
  const documentation = programDocumentation(program);
  return {
    id: program.id,
    programKe: program.programKe,
    title: program.namaProker,
    divisi: program.divisi,
    ...(program.commissariat
      ? {
          commissariat: program.commissariat.name,
          commissariatSlug: program.commissariat.slug,
        }
      : {}),
    ...programDate(program),
    format: program.formatPelaksanaan,
    status: program.status,
    description: program.deskripsiProker,
    objectives: projectObjectives(program.objectives),
    kpiTukTarget: program.kpiTukTarget,
    dampak: program.dampak,
    evaluasi: program.evaluasi,
    gallery: documentation.gallery,
    cover: documentation.cover,
    documentation: documentation.documentation,
  };
};
