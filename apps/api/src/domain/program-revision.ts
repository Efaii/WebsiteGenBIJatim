/*
 * Domain murni untuk pengajuan & penerbitan revisi Program Kerja
 * (T12 / issue #126).
 *
 * Berkas ini bebas I/O (tanpa Prisma/Express/fs) supaya keputusan yang paling
 * mahal akibatnya dapat diuji sebagai fungsi murni:
 *
 * 1. KAPAN sebuah revisi boleh dibuat/diajukan dan oleh siapa — pemilik program
 *    pada Periode penugasan yang TERBUKA, bukan sekretaris berikutnya pada
 *    histori lama, dan bukan program Divisi lain.
 * 2. APAKAH revisi boleh disimpan/disetujui pada keadaan publikasinya
 *    (DRAFT/SUBMITTED/APPROVED/REJECTED/PUBLISHED/cancelled).
 * 3. URUTAN LANGKAH promosi yang harus dijalankan satu transaksi, beserta
 *    kebalikannya bila salah satu langkah gagal.
 * 4. PERBEDAAN sebelum/sesudah yang dibaca reviewer — per-field, bukan
 *    sekedar "ada perubahan".
 * 5. Apa yang DIPERTAHANKAN setelah promosi: versi lama tetap terbaca sebagai
 *    baris revisi, dan berkas lamanya hanya boleh dibersihkan bila benar-benar
 *    tidak dirujuk siapa pun.
 *
 * Tidak ada fungsi di sini yang menghapus berkas. `promotionCleanupCandidates`
 * hanya MENYUSUN daftar kandidat; penghapusan sesungguhnya dilakukan pemanggil
 * lewat `cleanupUnreferencedProgramMedia` (sadar-rujukan) — bukan `unlink`
 * langsung, dan bukan penyapuan direktori.
 */

/** Status publikasi baris revisi; cermin `enum PublicationStatus` di schema. */
export const PROGRAM_REVISION_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
  'PUBLISHED',
  'REJECTED',
  'ARCHIVED',
] as const;
export type ProgramRevisionStatus = (typeof PROGRAM_REVISION_STATUSES)[number];

export const isProgramRevisionStatus = (value: unknown): value is ProgramRevisionStatus =>
  typeof value === 'string' && (PROGRAM_REVISION_STATUSES as readonly string[]).includes(value);

/**
 * Status revisi yang dianggap MASIH AKTIF (menahan pembuatan revisi kedua).
 *
 * `DRAFT` dan `SUBMITTED` adalah pekerjaan yang belum selesai; keduanya menahan
 * revisi baru supaya dua pengajuan tidak saling menimpa. `APPROVED` ikut aktif:
 * revisi yang sudah disetujui belum tayang, jadi membiarkan revisi kedua
 * dibuatkan akan mempromosikan dua versi berbeda ke satu baris terbit.
 *
 * `REJECTED` SENGAJA tidak aktif: spec §11 menuntut pengaju dapat memperbaiki
 * dan mengajukan ulang, dan histori penolakannya tetap tersimpan karena barisnya
 * tidak pernah dihapus.
 */
export const ACTIVE_PROGRAM_REVISION_STATUSES: readonly ProgramRevisionStatus[] = [
  'DRAFT',
  'SUBMITTED',
  'APPROVED',
];

/** Status revisi yang boleh disunting pengaju (simpan draft / perbaikan). */
export const EDITABLE_PROGRAM_REVISION_STATUSES: readonly ProgramRevisionStatus[] = [
  'DRAFT',
  'REJECTED',
];

/**
 * Status revisi yang boleh DIAJUKAN ke admin global.
 *
 * `REJECTED` ikut: pengaju memperbaiki lalu mengajukan ulang. Baris revisinya
 * sama — histori penolakan terbaca dari `rejectionReason` dan dari audit event,
 * bukan dari baris kedua yang dibuat untuk kesempatan kedua.
 */
export const SUBMITTABLE_PROGRAM_REVISION_STATUSES: readonly ProgramRevisionStatus[] = [
  'DRAFT',
  'REJECTED',
];

/* -------------------------------------------------------------------------- */
/* Kelayakan: siapa, kapan, dan pada keadaan apa                              */
/* -------------------------------------------------------------------------- */

export type ProgramRevisionEligibilityInput = {
  /** Status publikasi PROGRAM induk (bukan revisi). */
  programPublicationStatus: string;
  /**
   * Pemilik program. `null` berarti baris warisan hasil rekonsiliasi; T09 sudah
   * memutuskan kepemilikan seperti itu TIDAK PERNAH ditebak, dan T12 mewarisi
   * keputusan itu apa adanya.
   */
  authorAccountId: string | null;
  /** Akun pelaku dan perannya. */
  actorAccountId: string | null;
  actorRole: string;
  /** Scope akun pelaku (dari penugasan, tidak pernah dari klien). */
  actorCommissariatId: string | null;
  actorPeriodId: string | null;
  actorDivisionId: string | null;
  /** Scope program. */
  programCommissariatId: string;
  programPeriodId: string | null;
  programDivisionId: string | null;
  /** Lifecycle Periode penugasan (`OPEN`/`CLOSED`), dibaca di dalam transaksi. */
  periodLifecycleStatus: string | null | undefined;
  /** Jumlah revisi aktif (DRAFT/SUBMITTED/APPROVED, belum dibatalkan). */
  activeRevisionCount: number;
  /** Jumlah revisi aktif yang DIBUAT akun ini (untuk pesan "milik Anda"). */
  ownActiveRevisionCount?: number;
};

export type ProgramRevisionRefusal = {
  ok: false;
  /** Kode HTTP kanonik: 400 bentuk/alasan, 403 wewenang, 409 keadaan/klaim. */
  status: 400 | 403 | 404 | 409;
  code: 'VALIDATION_ERROR' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT';
  message: string;
};

export type ProgramRevisionEligibility =
  | { ok: true }
  | ProgramRevisionRefusal;

/**
 * Boleh tidaknya MEMBUAT revisi baru untuk sebuah program terbit.
 *
 * Urutan pemeriksaan disengaja dan penting:
 *
 * 1. KEPEMILIKAN lebih dulu daripada keadaan publikasi. Sekretaris berikutnya
 *    yang membuka program lama harus menerima "bukan milik akun penugasan ini",
 *    bukan pesan tentang status/revisi yang justru membocorkan pekerjaan orang
 *    lain di program itu.
 * 2. Baris tanpa pemilik ditolak eksplisit, tidak pernah diklaim.
 * 3. Periode tertutup menolak mutasi sekretaris — tetapi TIDAK menghancurkan
 *    versi terbit yang sudah ada (fungsi ini hanya menolak pembuatan revisi).
 * 4. Baru kemudian keadaan publikasi dan klaim "satu revisi aktif".
 */
export const canCreateProgramRevision = (
  input: ProgramRevisionEligibilityInput,
): ProgramRevisionEligibility => {
  const isAdmin = input.actorRole === 'ADMIN_GLOBAL';

  if (!isAdmin) {
    if (!input.authorAccountId)
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Program kerja lama tanpa pemilik akun tidak dapat direvisi.',
      };
    if (input.authorAccountId !== input.actorAccountId)
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Program kerja bukan milik akun penugasan ini.',
      };
    if (!input.actorCommissariatId || input.actorCommissariatId !== input.programCommissariatId)
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Program kerja berada di luar Komisariat penugasan akun ini.',
      };
    if (!input.actorPeriodId || input.actorPeriodId !== input.programPeriodId)
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message:
          'Program kerja berada pada Periode lain. Histori periode lama hanya dapat dikoreksi Admin Global.',
      };
    if (input.actorRole === 'SEKRETARIS_DIVISI' && input.actorDivisionId !== input.programDivisionId)
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Program kerja ini milik Divisi lain.',
      };
    if (input.periodLifecycleStatus !== 'OPEN')
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        message:
          'Periode sudah ditutup: revisi tidak dapat dibuat lagi. Histori periode tertutup hanya dapat dikoreksi Admin Global.',
      };
  }

  if (input.programPublicationStatus !== 'PUBLISHED')
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Revisi hanya berlaku untuk Program Kerja yang sudah terbit. Program Kerja ini belum memiliki versi terbit untuk dibandingkan.',
    };

  if (input.activeRevisionCount > 0)
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        (input.ownActiveRevisionCount ?? 0) > 0
          ? 'Masih ada revisi aktif untuk Program Kerja ini. Lanjutkan atau selesaikan revisi itu sebelum membuat yang baru.'
          : 'Program Kerja ini sedang direvisi akun lain pada periode yang sama. Selesaikan revisi yang berjalan lebih dulu.',
    };

  return { ok: true };
};

/* -------------------------------------------------------------------------- */
/* Transisi status revisi                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Transisi publikasi yang sah untuk baris REVISI.
 *
 * Berbeda dari transisi program: revisi yang sudah `PUBLISHED` bersifat FINAL
 * (isinya sudah menjadi versi terbit program), dan `ARCHIVED` menutup riwayat.
 * Karena itu tidak ada jalan dari `PUBLISHED`/`ARCHIVED` ke status lain.
 */
const REVISION_TRANSITIONS: Record<ProgramRevisionStatus, readonly ProgramRevisionStatus[]> = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['APPROVED', 'REJECTED', 'PUBLISHED'],
  APPROVED: ['PUBLISHED'],
  REJECTED: ['DRAFT', 'SUBMITTED'],
  PUBLISHED: [],
  ARCHIVED: [],
};

export const programRevisionTransitions = (
  from: ProgramRevisionStatus,
): readonly ProgramRevisionStatus[] => REVISION_TRANSITIONS[from] ?? [];

export type RevisionDecisionInput = {
  from: string;
  to: string;
  /** Peran akun pelaku; hanya ADMIN_GLOBAL yang boleh memutuskan. */
  role: string;
  /** Alasan penolakan; WAJIB untuk `REJECTED`. */
  rejectionReason?: string | null;
};

export type RevisionDecision = { ok: true } | ProgramRevisionRefusal;

/**
 * Keputusan review satu langkah.
 *
 * Aturan yang dipegang:
 * - pengaju hanya boleh mengajukan (`SUBMITTED`); menyetujui/menerbitkan/
 *   mengarsipkan adalah kewenangan Admin Global;
 * - `REJECTED` WAJIB beralasan, dan alasan kosong/spasi ditolak;
 * - `PUBLISHED` adalah keputusan tunggal yang mempromosikan isi + galeri +
 *   dokumen; ia karena itu diterima baik dari `SUBMITTED` maupun dari
 *   `APPROVED` supaya pengajuan lama tidak tersangkut di `APPROVED`;
 * - keadaan yang sudah final ditolak dengan pesan yang menyebut keadaan
 *   terbarunya, sehingga UI dapat memulihkan tanpa menerbitkan ulang.
 */
export const decideProgramRevision = (input: RevisionDecisionInput): RevisionDecision => {
  const from = input.from as ProgramRevisionStatus;
  const to = input.to as ProgramRevisionStatus;

  if (!isProgramRevisionStatus(input.from) || !isProgramRevisionStatus(input.to))
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: 'Status revisi tidak dikenal.',
    };

  if (input.role !== 'ADMIN_GLOBAL' && to !== 'SUBMITTED')
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN',
      message: 'Hanya Admin Global yang dapat menyetujui, menerbitkan, atau menolak revisi.',
    };

  if (from === to)
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: `Revisi sudah berstatus ${from}. Tidak ada perubahan yang perlu disimpan.`,
    };

  if (from === 'PUBLISHED')
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message:
        'Revisi ini sudah diterbitkan; isinya kini menjadi versi terbit Program Kerja. Ajukan revisi baru untuk perubahan berikutnya.',
    };

  if (from === 'ARCHIVED')
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: 'Revisi ini sudah diarsipkan dan tidak dapat diubah lagi.',
    };

  if (!REVISION_TRANSITIONS[from].includes(to))
    return {
      ok: false,
      status: 409,
      code: 'CONFLICT',
      message: `Transisi revisi dari ${from} ke ${to} tidak diizinkan.`,
    };

  if (to === 'REJECTED' && !(input.rejectionReason ?? '').trim())
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Alasan penolakan wajib diisi.',
    };

  return { ok: true };
};

/**
 * Apakah suntingan isi revisi diizinkan pada keadaan ini.
 *
 * `SUBMITTED` sengaja TIDAK dapat disunting: revisi yang sedang ditinjau harus
 * stabil, dan perubahan diam-diam setelah pengajuan akan membuat keputusan
 * reviewer berdasarkan isi yang sudah tidak ada. Pengaju menunggu keputusan,
 * atau revisinya ditolak lebih dulu.
 */
export const canEditProgramRevisionContent = (status: string): boolean =>
  EDITABLE_PROGRAM_REVISION_STATUSES.includes(status as ProgramRevisionStatus);

/* -------------------------------------------------------------------------- */
/* Klaim "satu revisi aktif"                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Kunci klaim revisi aktif.
 *
 * Nilainya stabil per program, sehingga kolom unik nullable pada baris revisi
 * dapat dipakai sebagai klaim yang ditegakkan DATABASE: baris aktif memegang
 * kuncinya, baris yang ditolak/dibatalkan/dipromosikan melepasnya (NULL).
 *
 * MySQL memperlakukan banyak NULL sebagai nilai yang berbeda, jadi riwayat
 * revisi tidak pernah saling bentrok; yang tidak mungkin terjadi adalah DUA
 * baris aktif untuk satu program.
 */
export const programRevisionClaimKey = (programKerjaId: string): string =>
  `${programKerjaId}:ACTIVE`;

/**
 * Apakah baris revisi memegang klaim aktif, menurut keadaan barisnya.
 *
 * Dipakai sebagai cermin murni dari aturan yang ditegakkan indeks unik, supaya
 * logikanya dapat diuji tanpa database.
 */
export const holdsProgramRevisionClaim = (row: {
  publicationStatus: string;
  cancelledAt?: Date | string | null;
  activeClaimKey?: string | null;
}): boolean =>
  !row.cancelledAt &&
  ACTIVE_PROGRAM_REVISION_STATUSES.includes(row.publicationStatus as ProgramRevisionStatus) &&
  typeof row.activeClaimKey === 'string' &&
  row.activeClaimKey.length > 0;

/* -------------------------------------------------------------------------- */
/* Urutan promosi (satu transaksi)                                            */
/* -------------------------------------------------------------------------- */

/**
 * Langkah promosi, DALAM URUTAN yang harus dijalankan.
 *
 * Urutannya bukan selera: `ProgramKerjaRevision` menghapus baris revisi dengan
 * CASCADE, dan `ProgramMediaAsset.revisionId` adalah foreign key ke baris itu.
 * Karena itu baris media harus DIPINDAHKAN ke cakupan program SEBELUM baris
 * revisinya dihapus — kalau dibalik, seluruh galeri revisi (termasuk berkas
 * yang baru saja dipromosikan) akan ikut terhapus oleh cascade.
 */
export const PROGRAM_REVISION_PROMOTION_STEPS = [
  /** 1. Gerbang T02: peran + scope penugasan + Periode terbuka + kunci baris. */
  'period-guard',
  /** 2. Baca ulang program & revisi, tolak keadaan yang sudah berubah. */
  'reload-and-claim',
  /** 3. Teks, tujuan, dan jadwal program ditulis dari nilai revisi. */
  'content',
  /** 4. Galeri revisi menjadi galeri program (baris dipindah, berkas dipublikasikan). */
  'gallery',
  /** 5. Dokumen privat: usulan naik `LIVE`, dokumen lama turun `SUPERSEDED`. */
  'artifacts',
  /** 6. Snapshot versi lama disimpan pada baris revisi yang diarsipkan. */
  'retain-previous-version',
  /** 7. Baris revisi diarsipkan dan klaim aktifnya dilepas. */
  'archive-and-release-claim',
  /** 8. Audit keputusan tanpa isi dan tanpa kunci storage. */
  'audit',
] as const;
export type ProgramRevisionPromotionStep = (typeof PROGRAM_REVISION_PROMOTION_STEPS)[number];

/** Urutan pemulihan saat promosi gagal SETELAH sebagian langkah dijalankan. */
export const PROGRAM_REVISION_ROLLBACK_STEPS = [
  /** Dokumen: usulan kembali `STAGED`, dokumen lama kembali `LIVE`. */
  'artifacts',
  /** Galeri: baris media kembali ke cakupan revisi dan berkas kembali privat. */
  'gallery',
  /** Teks/jadwal: dipulihkan dari snapshot yang dibaca SEBELUM langkah pertama. */
  'content-snapshot',
] as const;

/* -------------------------------------------------------------------------- */
/* Snapshot versi terbit + perbedaan (diff)                                   */
/* -------------------------------------------------------------------------- */

/** Kolom teks program yang dipromosikan dari revisi. */
export type ProgramContentColumns = {
  namaProker: string;
  divisi: string;
  deskripsiProker: string;
  formatPelaksanaan: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  scheduleMode: string | null;
  dateLabel: string | null;
  startDate: Date | string | null;
  endDate: Date | string | null;
  tanggalProker: Date | string | null;
  executionStatus: string;
  objectives: unknown;
};

/** Bentuk kolom teks revisi (nama kolomnya sama dengan program). */
export type RevisionContentColumns = Omit<ProgramContentColumns, 'executionStatus'> & {
  executionStatus?: string | null;
};

const isoDay = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  return date.toISOString().slice(0, 10);
};

const objectiveList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];

const text = (value: string | null | undefined): string => (value ?? '').trim();

/**
 * Snapshot versi TERBIT sebelum promosi.
 *
 * Disimpan pada baris revisi (`previousSnapshot`) tepat sebelum isinya menjadi
 * versi terbit, sehingga versi lama tetap TERBACA sebagai riwayat — bukan hanya
 * "tidak dihapus" secara teknis, tetapi benar-benar dapat ditampilkan kembali
 * beserta galeri dan dokumennya.
 */
export type ProgramVersionSnapshot = {
  namaProker: string;
  divisi: string;
  deskripsiProker: string;
  formatPelaksanaan: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  scheduleMode: string | null;
  dateLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  tanggalProker: string | null;
  executionStatus: string;
  objectives: string[];
  /**
   * Galeri versi terbit SEBELUM promosi: daftar path dalam urutan tampil dan
   * path cover-nya. Berkas-berkas ini bukan milik program ini lagi setelah
   * promosi, tetapi rujukannya tetap dicatat supaya (a) kartu versi lama masih
   * dapat digambarkan dan (b) pembersihan sadar-rujukan tahu apa yang tidak
   * boleh dihapus.
   */
  gallery: string[];
  cover: string | null;
  /** Id baris media versi lama, untuk audit dan pembersihan sadar-rujukan. */
  mediaAssetIds: string[];
  /** Id dokumen LIVE versi lama per kind. */
  artifacts: Record<string, string>;
};

export const programVersionSnapshot = (input: {
  program: ProgramContentColumns;
  gallery: string[];
  cover: string | null;
  mediaAssetIds: string[];
  artifacts: Record<string, string>;
}): ProgramVersionSnapshot => ({
  namaProker: input.program.namaProker,
  divisi: input.program.divisi,
  deskripsiProker: input.program.deskripsiProker,
  formatPelaksanaan: input.program.formatPelaksanaan,
  kpiTukTarget: input.program.kpiTukTarget,
  dampak: input.program.dampak,
  evaluasi: input.program.evaluasi,
  scheduleMode: input.program.scheduleMode,
  dateLabel: input.program.dateLabel,
  startDate: isoDay(input.program.startDate),
  endDate: isoDay(input.program.endDate),
  tanggalProker: isoDay(input.program.tanggalProker),
  executionStatus: input.program.executionStatus,
  objectives: objectiveList(input.program.objectives),
  gallery: [...input.gallery],
  cover: input.cover,
  mediaAssetIds: [...input.mediaAssetIds],
  artifacts: { ...input.artifacts },
});

/** Kolom yang ditulis ke baris program saat promosi. */
export const programContentWrite = (
  revision: RevisionContentColumns,
  snapshot: ProgramVersionSnapshot,
): Record<string, unknown> => ({
  namaProker: revision.namaProker,
  divisi: revision.divisi,
  deskripsiProker: revision.deskripsiProker,
  formatPelaksanaan: revision.formatPelaksanaan,
  kpiTukTarget: revision.kpiTukTarget,
  dampak: revision.dampak,
  evaluasi: revision.evaluasi,
  scheduleMode: revision.scheduleMode,
  dateLabel: revision.dateLabel,
  startDate: revision.startDate ?? null,
  endDate: revision.endDate ?? null,
  tanggalProker: revision.tanggalProker ?? null,
  objectives: Array.isArray(revision.objectives)
    ? objectiveList(revision.objectives)
    : snapshot.objectives,
  /*
   * Status pelaksanaan SENGAJA tidak dipromosikan dari revisi: spec §11 dan
   * keputusan T09 memisahkan status pelaksanaan dari publikasi. Revisi yang
   * menyentuh "Dampak/Evaluasi" tidak boleh diam-diam menandai kegiatan selesai.
   */
  publicationStatus: 'PUBLISHED' as const,
  rejectionReason: null,
});

/**
 * Kolom yang ditulis saat promosi DIGULUNG karena langkah berikutnya gagal.
 *
 * Dipakai HANYA bila transaksi tidak dapat digulung oleh database (mis. karena
 * pemanggil memutuskan melanjutkan transaksi setelah kegagalan yang tertangkap).
 * Pada jalur normal, kegagalan apa pun membatalkan seluruh transaksi dan
 * pemulihan ini tidak diperlukan sama sekali.
 */
export const programContentRestore = (
  snapshot: ProgramVersionSnapshot,
): Record<string, unknown> => ({
  namaProker: snapshot.namaProker,
  divisi: snapshot.divisi,
  deskripsiProker: snapshot.deskripsiProker,
  formatPelaksanaan: snapshot.formatPelaksanaan,
  kpiTukTarget: snapshot.kpiTukTarget,
  dampak: snapshot.dampak,
  evaluasi: snapshot.evaluasi,
  scheduleMode: snapshot.scheduleMode,
  dateLabel: snapshot.dateLabel,
  startDate: snapshot.startDate ? new Date(`${snapshot.startDate}T00:00:00.000Z`) : null,
  endDate: snapshot.endDate ? new Date(`${snapshot.endDate}T00:00:00.000Z`) : null,
  tanggalProker: snapshot.tanggalProker ? new Date(`${snapshot.tanggalProker}T00:00:00.000Z`) : null,
  executionStatus: snapshot.executionStatus,
  objectives: snapshot.objectives,
  publicationStatus: 'PUBLISHED' as const,
});

/* -------------------------------------------------------------------------- */
/* Perbedaan sebelum/sesudah                                                  */
/* -------------------------------------------------------------------------- */

export type ProgramRevisionDiffEntry = {
  /** Kunci stabil untuk UI; memakai nama field kontrak, bukan kolom database. */
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

const EMPTY_TEXT = '—';

const displayText = (value: string | null | undefined): string => {
  const cleaned = text(value);
  return cleaned.length > 0 ? cleaned : EMPTY_TEXT;
};

const displayList = (value: unknown): string => {
  const list = objectiveList(value);
  return list.length > 0 ? list.join(' | ') : EMPTY_TEXT;
};

const displayDate = (value: Date | string | null | undefined): string => isoDay(value) ?? EMPTY_TEXT;

const scheduleText = (row: {
  scheduleMode: string | null;
  dateLabel: string | null;
  startDate: Date | string | null;
  endDate: Date | string | null;
  tanggalProker: Date | string | null;
}): string => {
  const label = text(row.dateLabel);
  if (label) return label;
  const start = isoDay(row.startDate);
  const end = isoDay(row.endDate);
  if (start && end && start !== end) return `${start} - ${end}`;
  const marker = isoDay(row.tanggalProker) ?? start;
  if (marker) return marker;
  return EMPTY_TEXT;
};

/**
 * Perbandingan per-field versi terbit vs usulan revisi.
 *
 * Reviewer harus dapat memutuskan tanpa membuka dua layar. Karena itu diff ini
 * disusun dari kolom yang SAMA dengan yang dipromosikan: kalau sebuah kolom
 * ikut berubah saat promosi tetapi tidak muncul di sini, keputusan review akan
 * kehilangan dasar. Sebaliknya tidak ada field yang tampil di sini tanpa ikut
 * dipromosikan.
 */
export const programRevisionDiff = (input: {
  program: ProgramContentColumns & { photos?: unknown; mediaAssets?: unknown };
  revision: RevisionContentColumns;
  /** Ringkasan galeri/cover versi terbit dan versi usulan. */
  liveGallery: string[];
  revisionGallery: string[];
  liveCover: string | null;
  revisionCover: string | null;
  /** Ringkasan dokumen per kind: `{ proposal: 'nama file' | null, ... }`. */
  liveArtifacts: Record<string, string | null>;
  revisionArtifacts: Record<string, string | null>;
}): ProgramRevisionDiffEntry[] => {
  const rows: Array<{ field: string; label: string; before: string; after: string }> = [
    {
      field: 'title',
      label: 'Judul',
      before: displayText(input.program.namaProker),
      after: displayText(input.revision.namaProker),
    },
    {
      field: 'description',
      label: 'Deskripsi',
      before: displayText(input.program.deskripsiProker),
      after: displayText(input.revision.deskripsiProker),
    },
    {
      field: 'objectives',
      label: 'Tujuan',
      before: displayList(input.program.objectives),
      after: displayList(input.revision.objectives),
    },
    {
      field: 'format',
      label: 'Format pelaksanaan',
      before: displayText(input.program.formatPelaksanaan),
      after: displayText(input.revision.formatPelaksanaan),
    },
    {
      field: 'schedule',
      label: 'Jadwal',
      before: scheduleText(input.program),
      after: scheduleText({
        scheduleMode: input.revision.scheduleMode,
        dateLabel: input.revision.dateLabel,
        startDate: input.revision.startDate,
        endDate: input.revision.endDate,
        tanggalProker: input.revision.tanggalProker,
      }),
    },
    {
      field: 'kpiTukTarget',
      label: 'KPI / Target',
      before: displayText(input.program.kpiTukTarget),
      after: displayText(input.revision.kpiTukTarget),
    },
    {
      field: 'dampak',
      label: 'Dampak',
      before: displayText(input.program.dampak),
      after: displayText(input.revision.dampak),
    },
    {
      field: 'evaluasi',
      label: 'Evaluasi',
      before: displayText(input.program.evaluasi),
      after: displayText(input.revision.evaluasi),
    },
    {
      field: 'gallery',
      label: 'Galeri',
      before: displayText(input.liveGallery.join(' | ')),
      after: displayText(input.revisionGallery.join(' | ')),
    },
    {
      field: 'cover',
      label: 'Cover',
      before: displayText(input.liveCover),
      after: displayText(input.revisionCover),
    },
  ];

  for (const kind of Object.keys({ ...input.liveArtifacts, ...input.revisionArtifacts }).sort()) {
    rows.push({
      field: `artifact.${kind}`,
      label: kind === 'proposal' ? 'Dokumen Proposal' : kind === 'lpj' ? 'Dokumen LPJ' : `Dokumen ${kind}`,
      before: displayText(input.liveArtifacts[kind] ?? null),
      after: displayText(input.revisionArtifacts[kind] ?? null),
    });
  }

  return rows.map((row) => ({ ...row, changed: row.before !== row.after }));
};

/** Apakah diff memuat setidaknya satu perubahan. */
export const programRevisionHasChanges = (entries: ProgramRevisionDiffEntry[]): boolean =>
  entries.some((entry) => entry.changed);

/** Ringkasan singkat untuk antrean review: "3 dari 12 bagian berubah". */
export const programRevisionDiffSummary = (entries: ProgramRevisionDiffEntry[]): string => {
  const changed = entries.filter((entry) => entry.changed);
  if (changed.length === 0) return 'Tidak ada perubahan isi dibanding versi terbit.';
  return `${changed.length} dari ${entries.length} bagian berubah: ${changed
    .map((entry) => entry.label)
    .join(', ')}.`;
};

/* -------------------------------------------------------------------------- */
/* Pembersihan sadar-rujukan setelah promosi                                  */
/* -------------------------------------------------------------------------- */

/**
 * Kandidat berkas yang boleh DIPERIKSA untuk dibersihkan setelah promosi.
 *
 * Fungsi ini hanya MENYUSUN daftar; ia tidak menghapus apa pun dan tidak
 * memutuskan "tidak dirujuk". Keputusan itu milik
 * `cleanupUnreferencedProgramMedia`, yang menghitung rujukan nyata di database
 * (baris media di cakupan mana pun, `ProgramKerjaPhoto`, dan `foto1..foto6`)
 * sebelum menyentuh berkas.
 *
 * Aturan yang dipegang di sini: berkas versi terbit yang TIDAK ikut dipromosikan
 * menjadi kandidat; berkas yang masih dipakai versi usulan (karena dipindahkan,
 * bukan disalin) tidak pernah menjadi kandidat; path warisan dan path di luar
 * storage kelolaan galeri tidak pernah masuk daftar sama sekali.
 */
export const promotionCleanupCandidates = (input: {
  /** Kunci storage anggota galeri versi terbit SEBELUM promosi. */
  previousGalleryKeys: string[];
  /** Kunci storage anggota galeri yang baru dipromosikan. */
  promotedGalleryKeys: string[];
  /** Prefiks yang dikelola API untuk galeri ini. */
  managedPublicPrefix: string;
  managedStagingPrefix: string;
}): string[] => {
  const promoted = new Set(input.promotedGalleryKeys);
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const key of input.previousGalleryKeys) {
    if (!key || promoted.has(key) || seen.has(key)) continue;
    seen.add(key);
    const managed =
      key.startsWith(input.managedPublicPrefix) ||
      (key.startsWith(input.managedStagingPrefix) && !key.includes('..') && !key.startsWith('/'));
    if (!managed) continue;
    candidates.push(key);
  }
  return candidates;
};

/**
 * Apakah baris revisi layak DIPERTAHANKAN sebagai riwayat versi.
 *
 * Versi yang pernah terbit TIDAK PERNAH dihapus: barisnya diarsipkan, isinya
 * tetap ada, dan snapshot versi sebelumnya tersimpan di dalamnya. Fungsi ini
 * dipakai untuk memastikan operasi pembersihan apa pun tidak menyentuh baris
 * yang sudah pernah tayang.
 */
export const isRetainedProgramRevision = (row: {
  publicationStatus: string;
  publishedAt?: Date | string | null;
}): boolean =>
  row.publicationStatus === 'PUBLISHED' ||
  row.publicationStatus === 'ARCHIVED' ||
  Boolean(row.publishedAt);
