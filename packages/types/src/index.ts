export interface BPHMember {
  role: string;
  name: string;
  image: string;
  university: string;
  major?: string;
  division?: string;
  instagram?: string;
  linkedin?: string;
}

export interface NewsItem {
  id: number | string;
  title: string;
  slug?: string;
  category: "Kegiatan" | "Webinar" | "Sosial" | "Edukasi" | "Pelatihan";
  date: string;
  image_color: string;
  image?: string;
  snippet: string;
}

export interface ProkerData {
  id: number | string;
  title: string;
  slug?: string;
  commissariat?: string;
  divisi?: string;
  type?: string;
  audience: "Internal" | "External";
  status: "Completed" | "On-going" | "Upcoming" | "Recurring";
  date: string;
  dateIso: string | null;
  dateLabel?: string | null;
  time?: string;
  location?: string;
  format?: "Offline" | "Online" | "Hybrid";
  link?: string;
  description: string;
  description_long?: string;
  background?: string;
  objectives?: string[];
  kpi?: string[];
  impact?: string[];
  benefits?: string[];
  evaluation?: string;

  // Real DB Fields mapped from backend
  kpiTukTarget?: string;
  dampak?: string;
  evaluasi?: string;
  linkProposalPdf?: string;
  linkLpjPdf?: string;
  dokumentasiDrive?: string;
  proposalLink?: string;
  lpjLink?: string;
  /*
   * `documentation` sebelumnya dideklarasikan DUA KALI di interface ini — sekali
   * sebagai `string` (sisa era lampiran teks) dan sekali sebagai
   * `ProgramMediaItem[]` (T10). Deklarasi terakhir menang, tetapi TypeScript
   * menandai bentrokan ini pada deklarasi gabungan dan pembaca kode dapat
   * memakai tipe yang salah. Hanya bentuk array yang dipakai seluruh pemanggil
   * (`public-program`, CMS, halaman detail, pratinjau), jadi bentuk `string`
   * dihapus.
   */
  commissariatSlug?: string;
  newsUrl?: string;
  gallery?: string[];
  image?: string;
  /**
   * T10 (#124): cover yang DIPILIH operator, selalu salah satu anggota
   * `gallery` — tidak pernah unggahan ketujuh dan tidak pernah berkas terpisah.
   * `undefined`/`null` berarti program tanpa cover; itu sah hanya bila galeri
   * benar-benar kosong.
   */
  cover?: string | null;
  /**
   * T10 (#124): dokumentasi terurut sebagai objek, dipakai kartu daftar dan
   * galeri detail. `gallery` (path saja) tetap dikirim demi pemanggil lama.
   */
  documentation?: ProgramMediaItem[];
}

/** T10 (#124): satu anggota galeri Program Kerja pada kontrak baca. */
export interface ProgramMediaItem {
  /** Path publik yang disajikan; bukan bentuk persistence. */
  src: string;
  /** Teks alternatif yang ditulis operator; boleh kosong. */
  alt: string;
  /** Nama berkas asli saat diunggah, untuk ditampilkan di pengelola CMS. */
  filename: string;
  /** Posisi 0-based di dalam galeri yang sudah dipilih operator. */
  position: number;
  /** Cover galeri ini; tepat satu anggota bernilai true bila galeri tidak kosong. */
  isCover: boolean;
}

export interface EventItem extends Partial<ProkerData> {
  id: string;
  date: string;
  day: string;
  title: string;
  commissariat: string;
  type: string;
  time: string;
  location: string;
  description?: string;
  image?: string;
  audience: "Internal" | "External";
  link?: string;
  dateIso: string; // for filtering
  month?: string;
  status?: "Completed" | "On-going" | "Upcoming" | "Recurring";
}

export interface Event {
  id: string | number;
  year: number;
  month: string;
  isFuture: boolean;
  items: EventItem[];
}

export interface CalendarGroup {
  month: string;
  items: EventItem[];
}

export interface Awardee {
  id: string;
  name: string;
  position: string;
  studyProgram: string;
  division: string;
  commissariat: { slug: string; name: string };
  period: string;
}

export interface Document {
  id: number;
  title: string;
  type:
    | "SK"
    | "LPJ"
    | "SOP"
    | "Other"
    | "Proposal"
    | "Data"
    | "Materi"
    | "Surat"
    | "Notulensi"
    | "Dokumentasi";
  fileType: "PDF" | "DOCX" | "XLSX" | "PPTX" | "ZIP";
  size: string;
  date: string;
  url?: string;
  category?: string;
}

export interface CommissariatData {
  slug: string;
  name: string;
  university: string;
  logo_univ: string;
  logo_genbi: string;
  cover_image: string;
  description: string;
  socials: {
    instagram: string;
    email: string;
  };
  instagram?: string;
  email?: string;
  memberCount?: number;
  prokerCount?: number;
  bph: BPHMember[];
  divisions: BPHMember[];
  proker: ProkerData[];
  awardees: Awardee[];
  documents: Document[];
}

export interface KorkomData {
  name: string;
  university: string;
  bph: BPHMember[];
  divisions: BPHMember[];
  documents: Document[];
}

import { z } from "zod";

export const CMS_ROLES = [
  "ADMIN_GLOBAL",
  "SEKRETARIS_UMUM",
  "SEKRETARIS_DIVISI",
] as const;
export const PUBLICATION_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "PUBLISHED",
  "REJECTED",
  "ARCHIVED",
] as const;
export const MEMBERSHIP_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type CmsRole = (typeof CMS_ROLES)[number];
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const cmsRoleSchema = z.enum(CMS_ROLES);
export const publicationStatusSchema = z.enum(PUBLICATION_STATUSES);
export const membershipStatusSchema = z.enum(MEMBERSHIP_STATUSES);

export const paginationMetaSchema = z.object({
  page: z.number().int().positive(),
  pageSize: z.number().int().positive().max(100),
  total: z.number().int().nonnegative(),
  hasNextPage: z.boolean(),
});

export const responseMetaSchema = z.object({
  requestId: z.string().min(1),
  pagination: paginationMetaSchema.optional(),
});

export const apiErrorSchema = z.object({
  code: z.enum([
    "VALIDATION_ERROR",
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "NOT_FOUND",
    "CONFLICT",
    "UNSUPPORTED_MEDIA_TYPE",
    "RATE_LIMITED",
    "INTERNAL_ERROR",
  ]),
  message: z.string().min(1),
  fields: z.record(z.string(), z.array(z.string())).optional(),
});

export const successEnvelopeSchema = <T extends z.ZodType>(data: T) =>
  z.object({ data, meta: responseMetaSchema });

export const errorEnvelopeSchema = z.object({
  error: apiErrorSchema,
  meta: z.object({ requestId: z.string().min(1) }),
});

const canonicalScopeSchema = z.object({
  commissariatId: z.string().uuid(),
  periodId: z.string().uuid(),
  divisionId: z.string().uuid().nullable(),
});

export const membershipWriteSchema = canonicalScopeSchema
  .extend({
    name: z.string().trim().min(1),
    position: z.string().trim().min(1),
    studyProgram: z.string().trim().min(1),
    publicationStatus: publicationStatusSchema.optional(),
    membershipStatus: membershipStatusSchema.optional(),
  })
  .strict();

export const periodWriteSchema = z
  .object({
    label: z
      .string()
      .trim()
      .regex(/^\d{4}\/\d{4}$/),
  })
  .strict();

export const divisionWriteSchema = z
  .object({
    name: z.string().trim().min(1),
    commissariatId: z.string().uuid(),
    periodId: z.string().uuid(),
  })
  .strict();

export const canonicalResourceIdSchema = z.string().uuid();

export const newsCategorySchema = z.enum([
  "KEGIATAN",
  "WEBINAR",
  "SOSIAL",
  "EDUKASI",
  "PELATIHAN",
]);
export const newsWriteSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    excerpt: z.string().trim().max(280),
    content: z.string().trim().max(50000),
    category: newsCategorySchema.nullable().optional(),
    author: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

/*
 * ---------------------------------------------------------------------------
 * Program Kerja — kontrak tulis/baca kanonik (T09 / issue #123)
 * ---------------------------------------------------------------------------
 *
 * Program kerja diinput MANUAL lewat form; tidak ada impor Excel dan tidak ada
 * endpoint bulk. Kontrak ini adalah satu-satunya bentuk resmi request tulis
 * (create/PATCH/revisi) sekaligus bentuk baca jadwal yang harus identik antara
 * CMS, pratinjau admin, dan halaman publik.
 *
 * Aturan jadwal (ADR 0008/0009, keputusan koordinator T09):
 * - field datar `startDate`/`endDate`/`dateLabel` dipertahankan apa adanya;
 * - `scheduleMode` opsional (SINGLE | RANGE | TEXT);
 * - `scheduleMode` null pada baris tersimpan = warisan lama, DISIMPULKAN saat
 *   baca dan tidak pernah ditulis ulang massal;
 * - hanya tanggal kalender yang dapat dipastikan yang menjadi penanda
 *   kronologi; untuk rentang, tanggal SELESAI yang menjadi penanda;
 * - jadwal teks tidak pernah dipaksa menjadi tanggal sentinel dan tidak
 *   diparsing saat runtime.
 */

export const PROGRAM_SCHEDULE_MODES = ["SINGLE", "RANGE", "TEXT"] as const;
export type ProgramScheduleMode = (typeof PROGRAM_SCHEDULE_MODES)[number];
export const programScheduleModeSchema = z.enum(PROGRAM_SCHEDULE_MODES);

/** Label Indonesia untuk pemilih mode jadwal di form. */
export const PROGRAM_SCHEDULE_MODE_LABELS: Record<ProgramScheduleMode, string> =
  {
    SINGLE: "Tanggal tunggal",
    RANGE: "Rentang tanggal",
    TEXT: "Jadwal teks (berkala/kondisional)",
  };

export const PROGRAM_SCHEDULE_MODE_HINTS: Record<ProgramScheduleMode, string> = {
  SINGLE: "Satu tanggal pasti pelaksanaan.",
  RANGE:
    "Tanggal mulai dan selesai; tanggal selesai dipakai sebagai penanda kronologi.",
  TEXT: "Untuk kegiatan berkala, kondisional, atau yang tanggalnya belum pasti. Tidak diubah menjadi tanggal.",
};

export const CANONICAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Tanggal kalender Gregorian `YYYY-MM-DD` yang benar-benar ada.
 *
 * Round-trip lewat `Date.UTC` menolak tanggal yang "menggulung" (mis.
 * `2026-02-30` menjadi 2 Maret) dan tahun di luar 1900–2999. Nilai berzona
 * waktu (`2026-11-10T00:00:00Z`) sengaja ditolak: kontrak kanonik hanya
 * menerima tanggal, bukan timestamp.
 */
export const isCanonicalCalendarDate = (value: string): boolean => {
  if (!CANONICAL_DATE_PATTERN.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < 1900 || year > 2999) return false;
  const roundTrip = new Date(Date.UTC(year, month - 1, day));
  return (
    roundTrip.getUTCFullYear() === year &&
    roundTrip.getUTCMonth() === month - 1 &&
    roundTrip.getUTCDate() === day
  );
};

export const canonicalDateSchema = z
  .string()
  .trim()
  .regex(CANONICAL_DATE_PATTERN, "Tanggal harus berformat YYYY-MM-DD.")
  .refine(
    isCanonicalCalendarDate,
    "Tanggal kalender tidak valid (tanggal atau bulan di luar rentang).",
  );

/**
 * Kontrak tulis Program Kerja (field datar).
 *
 * Absen berarti TIDAK BERUBAH pada PATCH, dan berarti "belum diisi" pada
 * create. Karena itu klien yang tidak menyentuh sebuah field tidak boleh
 * mengirim field itu: menyimpan draft tidak pernah menghapus isi lama.
 */
export const programWriteSchema = z
  .object({
    title: z.string().trim().max(160).optional(),
    description: z.string().max(20000).optional(),
    objectives: z.array(z.string().max(500)).max(50).optional(),
    format: z.string().trim().max(120).optional(),
    kpiTukTarget: z.string().max(20000).optional(),
    dampak: z.string().max(20000).optional(),
    evaluasi: z.string().max(20000).optional(),
    scheduleMode: programScheduleModeSchema.nullable().optional(),
    startDate: canonicalDateSchema.nullable().optional(),
    endDate: canonicalDateSchema.nullable().optional(),
    dateLabel: z.string().trim().max(200).nullable().optional(),
    /**
     * Adapter batas untuk pemanggil lama (`dateIso`). Menerima `YYYY-MM-DD`
     * maupun timestamp ISO dan dinormalkan ke tanggal UTC. Bertabrakan dengan
     * `startDate` yang eksplisit → ditolak.
     */
    dateIso: z.string().trim().max(40).nullable().optional(),
    /**
     * Diterima demi kompatibilitas payload lama tetapi DIABAIKAN: Divisi selalu
     * berasal dari penugasan akun, bukan dari pilihan klien.
     */
    divisi: z.string().trim().max(160).optional(),
    // Scope eksplisit hanya untuk ADMIN_GLOBAL; sekretaris selalu dari akun.
    commissariatId: canonicalResourceIdSchema.optional(),
    periodId: canonicalResourceIdSchema.optional(),
    divisionId: canonicalResourceIdSchema.optional(),
  })
  .strict();

/**
 * Bentuk baca jadwal yang harus identik di CMS, pratinjau, dan halaman publik.
 * Dipakai sebagai kontrak kesetaraan, bukan sebagai parser runtime baru.
 */
export const programScheduleReadSchema = z.object({
  scheduleMode: programScheduleModeSchema.nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  dateLabel: z.string().nullable(),
  tanggalProker: z.string().nullable(),
  periodLabel: z.string().nullable().optional(),
});

export type ProgramWrite = z.infer<typeof programWriteSchema>;
export type ProgramScheduleRead = z.infer<typeof programScheduleReadSchema>;

/* -------------------------------------------------------------------------- */
/* T10 (#124) — galeri terurut + cover eksplisit Program Kerja                */
/* -------------------------------------------------------------------------- */

/**
 * Batas galeri Program Kerja.
 *
 * `maxImages` adalah batas JUMLAH GAMBAR TOTAL, bukan "enam plus cover":
 * cover adalah salah satu dari keenam anggota galeri dan tidak pernah menjadi
 * unggahan ketujuh. Nilai ukuran/tipe di bawah adalah batas yang SUDAH ADA di
 * repo (gambar Berita/Konten beranda: 5 MB, JPEG/PNG/WebP, sisi panjang 1920
 * setelah konversi WebP) dan sengaja tidak dinaikkan oleh tiket ini.
 */
export const PROGRAM_GALLERY_LIMITS = {
  maxImages: 6,
  maxBytes: 5 * 1024 * 1024,
  maxAltLength: 300,
  maxFilenameLength: 255,
  /**
   * Dimensi terpanjang berkas yang disimpan setelah dikonversi WebP. Sama
   * dengan batas gambar Berita/Konten beranda; tidak dinaikkan di sini.
   */
  maxSide: 1920,
  webpQuality: 80,
  acceptedMimeTypes: ["image/jpeg", "image/png", "image/webp"] as const,
} as const;

/**
 * Pesan batas yang ditampilkan SEBELUM unggah.
 *
 * Ditulis di shared package supaya UI dan API tidak pernah menyebut angka yang
 * berbeda — dokumentasi batas yang salah lebih buruk daripada tanpa dokumentasi.
 */
export const PROGRAM_GALLERY_LIMIT_HINT =
  `Maksimal ${PROGRAM_GALLERY_LIMITS.maxImages} gambar per Program Kerja ` +
  `(salah satunya menjadi cover, bukan gambar tambahan). ` +
  `Format JPEG, PNG, atau WebP, maksimal ${Math.round(
    PROGRAM_GALLERY_LIMITS.maxBytes / (1024 * 1024),
  )} MB per gambar.`;

/** Bentuk baca satu anggota galeri; identik di CMS, pratinjau, dan publik. */
export const programMediaItemSchema = z.object({
  src: z.string().min(1),
  alt: z.string(),
  filename: z.string(),
  position: z.number().int().min(0),
  isCover: z.boolean(),
});

/**
 * Payload penyuntingan galeri yang dikirim klien.
 *
 * Bentuknya sengaja SEMUA opsional dan `null` punya arti tersendiri:
 * - `order` absen  → urutan tersimpan dipertahankan;
 * - `cover` absen  → cover tersimpan dipertahankan;
 * - `cover: null`  → menghapus cover (SAH hanya bila galeri menjadi kosong);
 * - `cover: "<path/atau/id>"` → memilih anggota galeri sebagai cover.
 *
 * Klien tidak pernah mengirim berkas melalui payload ini: unggah adalah
 * multipart terpisah supaya satu kegagalan berkas tidak membatalkan seluruh
 * suntingan teks, dan supaya unggahan gagal dapat diulang satu per satu.
 */
export const programGalleryWriteSchema = z
  .object({
    /** Urutan anggota yang diinginkan, disebut dengan id aset. */
    order: z.array(z.string().min(1)).max(PROGRAM_GALLERY_LIMITS.maxImages).optional(),
    /** Anggota yang dipilih sebagai cover; `null` mengosongkan cover. */
    cover: z.string().min(1).nullable().optional(),
    /** Teks alternatif per id aset. */
    alt: z
      .record(z.string(), z.string().max(PROGRAM_GALLERY_LIMITS.maxAltLength))
      .optional(),
    /**
     * Menyatakan galeri yang dikirim adalah galeri LENGKAP, sehingga server
     * menuntut invariant "ada gambar ⇒ tepat satu cover" sebelum menyimpan.
     * `false`/absen berarti perubahan sebagian (mis. hanya alt satu gambar).
     */
    complete: z.boolean().optional(),
  })
  .strict();

export type ProgramGalleryWrite = z.infer<typeof programGalleryWriteSchema>;
export type ProgramMediaRead = z.infer<typeof programMediaItemSchema>;

export const membershipImportErrorCodeSchema = z.enum([
  "INVALID_FILE",
  "INVALID_HEADER",
  "INVALID_ROW",
  "INVALID_SCOPE",
  "INVALID_COMMISSARIAT",
  "INVALID_DIVISION",
  "UNMAPPED_DIVISION",
  "AMBIGUOUS_MATCH",
  "DUPLICATE_IN_FILE",
  "AMBIGUOUS_SHEET",
  "PREVIEW_EXPIRED",
  "PREVIEW_STALE",
  "PREVIEW_ALREADY_COMMITTED",
]);

export type MembershipWrite = z.infer<typeof membershipWriteSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
