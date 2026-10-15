/*
 * Domain murni untuk penulisan Program Kerja (T09 / issue #123).
 *
 * Kontrak transport kanonik (`programWriteSchema`, `programScheduleModeSchema`,
 * `canonicalDateSchema`) hidup di `packages/types/src/index.ts` dan menjadi
 * bentuk resmi request. Berkas ini memuat ATURAN yang tidak dapat dinyatakan
 * oleh skema bentuk saja — perencanaan kolom jadwal, aturan warisan, dan
 * kelengkapan submission — sehingga sengaja bebas I/O (tanpa Prisma/Express)
 * dan bebas impor lintas-paket: `packages/types` dikonsumsi lewat build
 * workspace, sedangkan domain API harus dapat dikompilasi dan diuji apa adanya.
 *
 * Keputusan yang diuji lewat berkas ini:
 *
 * 1. Normalisasi payload tulis yang ramah draft: field yang TIDAK dikirim
 *    berarti tidak berubah; hanya field yang benar-benar dikirim yang ditulis.
 * 2. Semantik tiga mode jadwal beserta aturan warisan lama (mode null).
 * 3. Kelengkapan SUBMISSION, terpisah dari kelengkapan draft.
 *
 * Aturan jadwal mengikuti ADR 0008/0009 dan keputusan koordinator T09:
 * - hanya tanggal kalender yang dapat dipastikan yang menjadi penanda
 *   kronologi;
 * - untuk rentang, tanggal SELESAI adalah penanda kalender;
 * - jadwal teks tidak pernah dipaksa ke tanggal sentinel dan tidak diparsing
 *   runtime;
 * - baris warisan dengan `scheduleMode` null TIDAK PERNAH ditulis ulang massal;
 *   modenya hanya disimpulkan saat baca.
 */

/** Mode jadwal yang dikenal; selaras `PROGRAM_SCHEDULE_MODES` di @repo/types. */
export const PROGRAM_SCHEDULE_MODES = ["SINGLE", "RANGE", "TEXT"] as const;
export type ProgramScheduleMode = (typeof PROGRAM_SCHEDULE_MODES)[number];

/** Bentuk kolom jadwal apa adanya dari database. */
export type ProgramScheduleColumns = {
  scheduleMode: string | null;
  tanggalProker: Date | null;
  dateLabel: string | null;
  startDate: Date | null;
  endDate: Date | null;
};

export type InferredScheduleMode = ProgramScheduleMode | null;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Tanggal kalender Gregorian `YYYY-MM-DD` yang benar-benar ada.
 *
 * Cerminan `isCanonicalCalendarDate` di `@repo/types` (satu aturan, dua
 * boundary): round-trip lewat `Date.UTC` menolak tanggal yang menggulung
 * (mis. `2026-02-30` menjadi 2 Maret) dan tahun di luar 1900–2999.
 */
export const isCanonicalCalendarDate = (value: string): boolean => {
  if (!ISO_DATE.test(value)) return false;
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

/** `Date` → `YYYY-MM-DD` memakai komponen UTC (tanggal kalender murni). */
export const toCalendarDate = (value: Date | null | undefined): string | null => {
  if (!value) return null;
  const time = value.getTime();
  if (Number.isNaN(time)) return null;
  return new Date(value).toISOString().slice(0, 10);
};

/**
 * Tanggal kalender dari nilai klien.
 *
 * Menerima `YYYY-MM-DD` (kontrak kanonik) dan timestamp ISO (adapter batas
 * untuk pemanggil lama) tetapi SELALU mengembalikan tanggal UTC. String kosong
 * berarti "tidak ada tanggal"; format lain dianggap tidak valid.
 */
export const parseCalendarInput = (
  value: string | null | undefined,
): { ok: true; date: string | null } | { ok: false } => {
  if (value === null || value === undefined) return { ok: true, date: null };
  const text = value.trim();
  if (text.length === 0) return { ok: true, date: null };
  if (ISO_DATE.test(text)) {
    return isCanonicalCalendarDate(text) ? { ok: true, date: text } : { ok: false };
  }
  // Adapter warisan: timestamp ISO lengkap dinormalkan ke tanggal UTC-nya.
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return { ok: false };
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return { ok: false };
  return { ok: true, date: toCalendarDate(parsed) };
};

/** `YYYY-MM-DD` → `Date` pada tengah malam UTC, atau null. */
export const calendarDateToUtc = (value: string | null): Date | null =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;

/**
 * Simpulkan mode jadwal untuk baris WARISAN (`scheduleMode` null).
 *
 * Aturan, berdasarkan bentuk data hasil rekonsiliasi:
 * - label teks + tanggal kalender → RANGE bila ada dua endpoint berbeda,
 *   selain itu SINGLE (rekonsiliasi menyimpan label rentang BERSAMA tanggal);
 * - hanya label teks tanpa tanggal → TEXT;
 * - hanya tanggal kalender → SINGLE;
 * - semuanya kosong → null (draft tanpa jadwal; bukan tebakan).
 *
 * Simpulan ini hanya untuk MEMBACA. Tidak pernah dipakai untuk menulis ulang
 * baris lama, sehingga label dan tanggal lama tetap utuh.
 */
export const inferScheduleMode = (
  columns: ProgramScheduleColumns,
): InferredScheduleMode => {
  const stored = columns.scheduleMode?.trim().toUpperCase();
  if (stored === "SINGLE" || stored === "RANGE" || stored === "TEXT") return stored;

  const start = toCalendarDate(columns.startDate);
  const end = toCalendarDate(columns.endDate);
  const marker = toCalendarDate(columns.tanggalProker);
  const label = columns.dateLabel?.trim() ?? "";

  if (start && end && start !== end) return "RANGE";
  if (label.length > 0 && !marker && !start && !end) return "TEXT";
  if (marker || start || end) return "SINGLE";
  return label.length > 0 ? "TEXT" : null;
};

/**
 * Tanggal kalender yang boleh dipakai kronologi (umpan "Kegiatan Terakhir").
 *
 * `null` untuk jadwal teks berkala/kondisional: tidak ada tanggal rekaan.
 * Rentang memakai tanggal SELESAI (ADR 0009); mode lain memakai penanda
 * tersimpan `tanggalProker`, lalu tanggal mulai. `endDate` tidak pernah
 * dipromosikan menjadi penanda untuk mode SINGLE supaya draft rentang parsial
 * tidak diam-diam terbaca sebagai kegiatan bertanggal.
 */
export const scheduleChronologyDate = (columns: ProgramScheduleColumns): Date | null => {
  const mode = inferScheduleMode(columns);
  if (mode === "TEXT") return null;
  if (mode === "RANGE") return columns.endDate ?? columns.tanggalProker ?? null;
  return columns.tanggalProker ?? columns.startDate ?? null;
};

/** Nilai jadwal yang akan ditulis; setiap field `undefined` = tidak berubah. */
export type ScheduleWrite = {
  scheduleMode?: string | null;
  tanggalProker?: Date | null;
  startDate?: Date | null;
  endDate?: Date | null;
  dateLabel?: string | null;
};

export type ScheduleWriteResult =
  | { ok: true; data: ScheduleWrite }
  | { ok: false; fields: Record<string, string[]> };

const fail = (fields: Record<string, string[]>): ScheduleWriteResult => ({
  ok: false,
  fields,
});

/**
 * Susun perubahan jadwal untuk satu payload.
 *
 * `current` adalah kolom tersimpan; `input` hanya field yang DIKIRIM klien.
 * Karena itu PATCH yang tidak menyentuh jadwal mengembalikan `{}` dan baris
 * lama (termasuk label+rentang hasil rekonsiliasi) tetap byte-identik.
 *
 * Mode yang dipilih menentukan kolom mana yang ditulis:
 * - SINGLE: `tanggalProker = startDate = endDate = tanggal`, `dateLabel` dibersihkan;
 * - RANGE: `startDate`/`endDate` diisi, `tanggalProker = endDate` (penanda
 *   kalender ADR 0009), `dateLabel` boleh tetap berisi label rentang;
 * - TEXT: hanya `dateLabel`; SEMUA kolom kalender dibersihkan supaya kegiatan
 *   berkala tidak pernah masuk kronologi.
 */
export const planScheduleWrite = (input: {
  current: ProgramScheduleColumns;
  /** Mode yang dikirim klien; `undefined` = tidak berubah. */
  mode?: ProgramScheduleMode | null;
  /** Endpoint yang dikirim klien; `undefined` = tidak berubah. */
  startDate?: string | null;
  endDate?: string | null;
  dateLabel?: string | null;
}): ScheduleWriteResult => {
  const modeSent = input.mode !== undefined;
  const endpointSent =
    input.startDate !== undefined || input.endDate !== undefined;
  const labelSent = input.dateLabel !== undefined;

  if (!modeSent && !endpointSent && !labelSent) return { ok: true, data: {} };

  const currentMode = inferScheduleMode(input.current);
  /*
   * Mode efektif.
   *
   * Mode yang dikirim klien selalu menang. Bila klien hanya mengirim endpoint
   * tanpa mode, mode tersimpan dipakai — KECUALI baris itu terbaca sebagai
   * jadwal teks: di situ mode lama tidak boleh "menelan" tanggal yang baru saja
   * diketik pengguna (cabang TEXT membersihkan seluruh kolom kalender). Endpoint
   * eksplisit pada baris teks karena itu dipromosikan menjadi jadwal bertanggal.
   */
  const effectiveMode: ProgramScheduleMode | null = modeSent
    ? (input.mode ?? null)
    : endpointSent && currentMode === "TEXT"
      ? input.endDate
        ? "RANGE"
        : "SINGLE"
      : currentMode;

  const startParsed =
    input.startDate === undefined
      ? { ok: true as const, date: toCalendarDate(input.current.startDate) }
      : parseCalendarInput(input.startDate);
  const endParsed =
    input.endDate === undefined
      ? { ok: true as const, date: toCalendarDate(input.current.endDate) }
      : parseCalendarInput(input.endDate);

  if (!startParsed.ok)
    return fail({ startDate: ["Tanggal mulai harus berformat YYYY-MM-DD."] });
  if (!endParsed.ok)
    return fail({ endDate: ["Tanggal selesai harus berformat YYYY-MM-DD."] });

  const currentLabel = input.current.dateLabel ?? "";
  const nextLabel =
    input.dateLabel === undefined
      ? input.current.dateLabel
      : (input.dateLabel ?? "").trim() || null;

  // Draft boleh belum lengkap: mode tetap dicatat walau endpointnya kosong.
  if (effectiveMode === null) {
    const data: ScheduleWrite = {};
    if (modeSent) data.scheduleMode = null;
    if (input.startDate !== undefined) data.startDate = calendarDateToUtc(startParsed.date);
    if (input.endDate !== undefined) data.endDate = calendarDateToUtc(endParsed.date);
    if (labelSent) data.dateLabel = nextLabel;
    return { ok: true, data };
  }

  if (effectiveMode === "TEXT") {
    const text = (nextLabel ?? "").trim();
    // Menghapus label pada mode TEXT berarti mengosongkan jadwal, bukan error:
    // draft memang boleh belum punya jadwal.
    return {
      ok: true,
      data: {
        scheduleMode: "TEXT",
        dateLabel: text.length > 0 ? text : null,
        tanggalProker: null,
        startDate: null,
        endDate: null,
      },
    };
  }

  if (effectiveMode === "SINGLE") {
    const date = startParsed.date ?? endParsed.date;
    if (!date) {
      /*
       * Draft bertahap: mode dan endpoint yang sudah diisi tetap tersimpan,
       * dan TIDAK ada tanggal yang dikarang. `dateLabel` sengaja dibiarkan
       * (undefined = tidak berubah) supaya label lama tidak hilang hanya karena
       * pengguna baru memilih mode.
       */
      const data: ScheduleWrite = {
        scheduleMode: "SINGLE",
        tanggalProker: null,
        startDate: calendarDateToUtc(startParsed.date),
        endDate: calendarDateToUtc(endParsed.date),
      };
      if (labelSent) data.dateLabel = nextLabel;
      return { ok: true, data };
    }
    return {
      ok: true,
      data: {
        scheduleMode: "SINGLE",
        tanggalProker: calendarDateToUtc(date),
        startDate: calendarDateToUtc(date),
        endDate: calendarDateToUtc(date),
        /*
         * Tanggal nyata menggantikan label lama supaya kartu tidak menampilkan
         * label basi dari mode sebelumnya.
         */
        dateLabel: null,
      },
    };
  }

  /*
   * RANGE.
   *
   * Endpoint disimpan APA ADANYA (boleh hanya satu terisi) supaya draft
   * bertahap tidak kehilangan ketikan pengguna. `tanggalProker` baru diisi
   * ketika rentangnya lengkap — tidak ada endpoint yang dikarang dari sisi
   * lain, dan tidak ada tanggal selesai yang disamakan dengan tanggal mulai.
   */
  const start = startParsed.date;
  const end = endParsed.date;
  if (start && end && end < start)
    return fail({
      endDate: ["Tanggal selesai tidak boleh sebelum tanggal mulai."],
    });
  const rangeData: ScheduleWrite = {
    scheduleMode: "RANGE",
    startDate: calendarDateToUtc(start),
    endDate: calendarDateToUtc(end),
    // ADR 0009: tanggal SELESAI adalah penanda kalender program.
    tanggalProker: start && end ? calendarDateToUtc(end) : null,
  };
  /*
   * Label hanya ditulis bila klien benar-benar mengirimnya, sehingga rentang
   * parsial tidak menghapus label lama.
   */
  if (labelSent) rangeData.dateLabel = nextLabel;
  return { ok: true, data: rangeData };
};

/**
 * Kelengkapan yang diminta saat SUBMISSION saja.
 *
 * Draft boleh belum lengkap; yang diperiksa di sini hanya field yang memang
 * dibutuhkan agar pengajuan dapat ditinjau: judul, deskripsi naratif,
 * KPI/Target (teks terlihat setelah sanitasi), format pelaksanaan, dan jadwal
 * lengkap sesuai mode yang dipilih.
 *
 * Dampak, Evaluasi, foto, dan LPJ SENGAJA tidak diwajibkan: kegiatan bisa saja
 * belum berlangsung, sehingga menuntut hasil akan mendorong pengguna mengarang
 * outcome.
 */
export type SubmissionContent = {
  title: string;
  description: string;
  format: string;
  kpiPlainText: string;
  scheduleMode: ProgramScheduleMode | null;
  startDate: string | null;
  endDate: string | null;
  dateLabel: string | null;
};

export const validateSubmission = (
  content: SubmissionContent,
): Record<string, string[]> => {
  const fields: Record<string, string[]> = {};
  if (!content.title.trim()) fields.title = ["Judul wajib diisi sebelum diajukan."];
  if (!content.description.trim())
    fields.description = ["Deskripsi wajib diisi sebelum diajukan."];
  if (!content.format.trim())
    fields.format = ["Format pelaksanaan wajib diisi sebelum diajukan."];
  if (!content.kpiPlainText.trim())
    fields.kpiTukTarget = ["KPI/Target wajib diisi sebelum diajukan."];

  const start = content.startDate;
  const end = content.endDate;
  const label = (content.dateLabel ?? "").trim();

  /*
   * Jadwal teks berdiri sendiri: teksnya ADALAH jadwalnya, jadi tidak ada
   * tanggal yang boleh dituntut. Menuntut tanggal di sini akan memaksa
   * kegiatan berkala dibuatkan tanggal rekaan — persis yang dilarang ADR 0008.
   */
  if (content.scheduleMode === "TEXT") {
    if (!label) fields.dateLabel = ["Jadwal teks wajib diisi sebelum diajukan."];
    return fields;
  }

  if (!start && !end) {
    fields.startDate = ["Jadwal wajib diisi sebelum diajukan."];
    return fields;
  }
  if (start && end && end < start)
    fields.endDate = ["Tanggal selesai tidak boleh sebelum tanggal mulai."];
  return fields;
};

/**
 * Apakah sebuah string terlihat sebagai HTML teks kaya?
 *
 * Dipakai HANYA untuk memutuskan jalur render, bukan untuk menyatakan konten
 * aman. Gerbang keamanan sesungguhnya ada di `sanitizeRichText` (server) dan
 * `isSafeRichHtml` (klien).
 */
export const looksLikeRichHtml = (value: string): boolean =>
  /<(p|br|strong|b|em|i|u|s|ul|ol|li|h2|h3|blockquote|a)[\s>/]/i.test(value);
