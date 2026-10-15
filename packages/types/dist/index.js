"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.membershipImportErrorCodeSchema = exports.programGalleryWriteSchema = exports.programMediaItemSchema = exports.PROGRAM_GALLERY_LIMIT_HINT = exports.PROGRAM_GALLERY_LIMITS = exports.programScheduleReadSchema = exports.programWriteSchema = exports.canonicalDateSchema = exports.isCanonicalCalendarDate = exports.CANONICAL_DATE_PATTERN = exports.PROGRAM_SCHEDULE_MODE_HINTS = exports.PROGRAM_SCHEDULE_MODE_LABELS = exports.programScheduleModeSchema = exports.PROGRAM_SCHEDULE_MODES = exports.newsWriteSchema = exports.newsCategorySchema = exports.canonicalResourceIdSchema = exports.divisionWriteSchema = exports.periodWriteSchema = exports.membershipWriteSchema = exports.errorEnvelopeSchema = exports.successEnvelopeSchema = exports.apiErrorSchema = exports.responseMetaSchema = exports.paginationMetaSchema = exports.membershipStatusSchema = exports.publicationStatusSchema = exports.cmsRoleSchema = exports.MEMBERSHIP_STATUSES = exports.PUBLICATION_STATUSES = exports.CMS_ROLES = void 0;
const zod_1 = require("zod");
exports.CMS_ROLES = [
    "ADMIN_GLOBAL",
    "SEKRETARIS_UMUM",
    "SEKRETARIS_DIVISI",
];
exports.PUBLICATION_STATUSES = [
    "DRAFT",
    "SUBMITTED",
    "APPROVED",
    "PUBLISHED",
    "REJECTED",
    "ARCHIVED",
];
exports.MEMBERSHIP_STATUSES = ["ACTIVE", "INACTIVE"];
exports.cmsRoleSchema = zod_1.z.enum(exports.CMS_ROLES);
exports.publicationStatusSchema = zod_1.z.enum(exports.PUBLICATION_STATUSES);
exports.membershipStatusSchema = zod_1.z.enum(exports.MEMBERSHIP_STATUSES);
exports.paginationMetaSchema = zod_1.z.object({
    page: zod_1.z.number().int().positive(),
    pageSize: zod_1.z.number().int().positive().max(100),
    total: zod_1.z.number().int().nonnegative(),
    hasNextPage: zod_1.z.boolean(),
});
exports.responseMetaSchema = zod_1.z.object({
    requestId: zod_1.z.string().min(1),
    pagination: exports.paginationMetaSchema.optional(),
});
exports.apiErrorSchema = zod_1.z.object({
    code: zod_1.z.enum([
        "VALIDATION_ERROR",
        "UNAUTHENTICATED",
        "FORBIDDEN",
        "NOT_FOUND",
        "CONFLICT",
        "UNSUPPORTED_MEDIA_TYPE",
        "RATE_LIMITED",
        "INTERNAL_ERROR",
    ]),
    message: zod_1.z.string().min(1),
    fields: zod_1.z.record(zod_1.z.string(), zod_1.z.array(zod_1.z.string())).optional(),
});
const successEnvelopeSchema = (data) => zod_1.z.object({ data, meta: exports.responseMetaSchema });
exports.successEnvelopeSchema = successEnvelopeSchema;
exports.errorEnvelopeSchema = zod_1.z.object({
    error: exports.apiErrorSchema,
    meta: zod_1.z.object({ requestId: zod_1.z.string().min(1) }),
});
const canonicalScopeSchema = zod_1.z.object({
    commissariatId: zod_1.z.string().uuid(),
    periodId: zod_1.z.string().uuid(),
    divisionId: zod_1.z.string().uuid().nullable(),
});
exports.membershipWriteSchema = canonicalScopeSchema
    .extend({
    name: zod_1.z.string().trim().min(1),
    position: zod_1.z.string().trim().min(1),
    studyProgram: zod_1.z.string().trim().min(1),
    publicationStatus: exports.publicationStatusSchema.optional(),
    membershipStatus: exports.membershipStatusSchema.optional(),
})
    .strict();
exports.periodWriteSchema = zod_1.z
    .object({
    label: zod_1.z
        .string()
        .trim()
        .regex(/^\d{4}\/\d{4}$/),
})
    .strict();
exports.divisionWriteSchema = zod_1.z
    .object({
    name: zod_1.z.string().trim().min(1),
    commissariatId: zod_1.z.string().uuid(),
    periodId: zod_1.z.string().uuid(),
})
    .strict();
exports.canonicalResourceIdSchema = zod_1.z.string().uuid();
exports.newsCategorySchema = zod_1.z.enum([
    "KEGIATAN",
    "WEBINAR",
    "SOSIAL",
    "EDUKASI",
    "PELATIHAN",
]);
exports.newsWriteSchema = zod_1.z
    .object({
    title: zod_1.z.string().trim().min(1).max(160),
    excerpt: zod_1.z.string().trim().max(280),
    content: zod_1.z.string().trim().max(50000),
    category: exports.newsCategorySchema.nullable().optional(),
    author: zod_1.z.string().trim().min(1).max(120).optional(),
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
exports.PROGRAM_SCHEDULE_MODES = ["SINGLE", "RANGE", "TEXT"];
exports.programScheduleModeSchema = zod_1.z.enum(exports.PROGRAM_SCHEDULE_MODES);
/** Label Indonesia untuk pemilih mode jadwal di form. */
exports.PROGRAM_SCHEDULE_MODE_LABELS = {
    SINGLE: "Tanggal tunggal",
    RANGE: "Rentang tanggal",
    TEXT: "Jadwal teks (berkala/kondisional)",
};
exports.PROGRAM_SCHEDULE_MODE_HINTS = {
    SINGLE: "Satu tanggal pasti pelaksanaan.",
    RANGE: "Tanggal mulai dan selesai; tanggal selesai dipakai sebagai penanda kronologi.",
    TEXT: "Untuk kegiatan berkala, kondisional, atau yang tanggalnya belum pasti. Tidak diubah menjadi tanggal.",
};
exports.CANONICAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Tanggal kalender Gregorian `YYYY-MM-DD` yang benar-benar ada.
 *
 * Round-trip lewat `Date.UTC` menolak tanggal yang "menggulung" (mis.
 * `2026-02-30` menjadi 2 Maret) dan tahun di luar 1900–2999. Nilai berzona
 * waktu (`2026-11-10T00:00:00Z`) sengaja ditolak: kontrak kanonik hanya
 * menerima tanggal, bukan timestamp.
 */
const isCanonicalCalendarDate = (value) => {
    if (!exports.CANONICAL_DATE_PATTERN.test(value))
        return false;
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(5, 7));
    const day = Number(value.slice(8, 10));
    if (year < 1900 || year > 2999)
        return false;
    const roundTrip = new Date(Date.UTC(year, month - 1, day));
    return (roundTrip.getUTCFullYear() === year &&
        roundTrip.getUTCMonth() === month - 1 &&
        roundTrip.getUTCDate() === day);
};
exports.isCanonicalCalendarDate = isCanonicalCalendarDate;
exports.canonicalDateSchema = zod_1.z
    .string()
    .trim()
    .regex(exports.CANONICAL_DATE_PATTERN, "Tanggal harus berformat YYYY-MM-DD.")
    .refine(exports.isCanonicalCalendarDate, "Tanggal kalender tidak valid (tanggal atau bulan di luar rentang).");
/**
 * Kontrak tulis Program Kerja (field datar).
 *
 * Absen berarti TIDAK BERUBAH pada PATCH, dan berarti "belum diisi" pada
 * create. Karena itu klien yang tidak menyentuh sebuah field tidak boleh
 * mengirim field itu: menyimpan draft tidak pernah menghapus isi lama.
 */
exports.programWriteSchema = zod_1.z
    .object({
    title: zod_1.z.string().trim().max(160).optional(),
    description: zod_1.z.string().max(20000).optional(),
    objectives: zod_1.z.array(zod_1.z.string().max(500)).max(50).optional(),
    format: zod_1.z.string().trim().max(120).optional(),
    kpiTukTarget: zod_1.z.string().max(20000).optional(),
    dampak: zod_1.z.string().max(20000).optional(),
    evaluasi: zod_1.z.string().max(20000).optional(),
    scheduleMode: exports.programScheduleModeSchema.nullable().optional(),
    startDate: exports.canonicalDateSchema.nullable().optional(),
    endDate: exports.canonicalDateSchema.nullable().optional(),
    dateLabel: zod_1.z.string().trim().max(200).nullable().optional(),
    /**
     * Adapter batas untuk pemanggil lama (`dateIso`). Menerima `YYYY-MM-DD`
     * maupun timestamp ISO dan dinormalkan ke tanggal UTC. Bertabrakan dengan
     * `startDate` yang eksplisit → ditolak.
     */
    dateIso: zod_1.z.string().trim().max(40).nullable().optional(),
    /**
     * Diterima demi kompatibilitas payload lama tetapi DIABAIKAN: Divisi selalu
     * berasal dari penugasan akun, bukan dari pilihan klien.
     */
    divisi: zod_1.z.string().trim().max(160).optional(),
    // Scope eksplisit hanya untuk ADMIN_GLOBAL; sekretaris selalu dari akun.
    commissariatId: exports.canonicalResourceIdSchema.optional(),
    periodId: exports.canonicalResourceIdSchema.optional(),
    divisionId: exports.canonicalResourceIdSchema.optional(),
})
    .strict();
/**
 * Bentuk baca jadwal yang harus identik di CMS, pratinjau, dan halaman publik.
 * Dipakai sebagai kontrak kesetaraan, bukan sebagai parser runtime baru.
 */
exports.programScheduleReadSchema = zod_1.z.object({
    scheduleMode: exports.programScheduleModeSchema.nullable(),
    startDate: zod_1.z.string().nullable(),
    endDate: zod_1.z.string().nullable(),
    dateLabel: zod_1.z.string().nullable(),
    tanggalProker: zod_1.z.string().nullable(),
    periodLabel: zod_1.z.string().nullable().optional(),
});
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
exports.PROGRAM_GALLERY_LIMITS = {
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
    acceptedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
};
/**
 * Pesan batas yang ditampilkan SEBELUM unggah.
 *
 * Ditulis di shared package supaya UI dan API tidak pernah menyebut angka yang
 * berbeda — dokumentasi batas yang salah lebih buruk daripada tanpa dokumentasi.
 */
exports.PROGRAM_GALLERY_LIMIT_HINT = `Maksimal ${exports.PROGRAM_GALLERY_LIMITS.maxImages} gambar per Program Kerja ` +
    `(salah satunya menjadi cover, bukan gambar tambahan). ` +
    `Format JPEG, PNG, atau WebP, maksimal ${Math.round(exports.PROGRAM_GALLERY_LIMITS.maxBytes / (1024 * 1024))} MB per gambar.`;
/** Bentuk baca satu anggota galeri; identik di CMS, pratinjau, dan publik. */
exports.programMediaItemSchema = zod_1.z.object({
    src: zod_1.z.string().min(1),
    alt: zod_1.z.string(),
    filename: zod_1.z.string(),
    position: zod_1.z.number().int().min(0),
    isCover: zod_1.z.boolean(),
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
exports.programGalleryWriteSchema = zod_1.z
    .object({
    /** Urutan anggota yang diinginkan, disebut dengan id aset. */
    order: zod_1.z.array(zod_1.z.string().min(1)).max(exports.PROGRAM_GALLERY_LIMITS.maxImages).optional(),
    /** Anggota yang dipilih sebagai cover; `null` mengosongkan cover. */
    cover: zod_1.z.string().min(1).nullable().optional(),
    /** Teks alternatif per id aset. */
    alt: zod_1.z
        .record(zod_1.z.string(), zod_1.z.string().max(exports.PROGRAM_GALLERY_LIMITS.maxAltLength))
        .optional(),
    /**
     * Menyatakan galeri yang dikirim adalah galeri LENGKAP, sehingga server
     * menuntut invariant "ada gambar ⇒ tepat satu cover" sebelum menyimpan.
     * `false`/absen berarti perubahan sebagian (mis. hanya alt satu gambar).
     */
    complete: zod_1.z.boolean().optional(),
})
    .strict();
exports.membershipImportErrorCodeSchema = zod_1.z.enum([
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
