import api, { API_URL } from "@/lib/api";

/**
 * Keadaan satu dokumen privat Program Kerja (T11 / #126).
 *
 * - `ready`   — dokumen yang berlaku (dilayani versi terbit / draft berjalan).
 * - `staged`  — usulan pengganti yang menunggu revisi disetujui.
 * - `history` — pernah berlaku lalu digantikan; dipertahankan sebagai riwayat.
 */
export type CmsProgramArtifactState = "ready" | "staged" | "history";

/** Cermin `enum ProgramArtifactStatus` di schema. */
export type CmsProgramArtifactVisibility = "LIVE" | "STAGED" | "SUPERSEDED";

export type CmsProgramArtifact = {
  id: string;
  kind: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  createdAt?: string;
  /**
   * Keadaan MENTAH dari server. `storageKey` sengaja tidak pernah ada di sini:
   * kunci storage privat tidak diproyeksikan ke client.
   */
  visibility?: CmsProgramArtifactVisibility;
  /** Revisi yang merujuk usulan ini; `null` untuk dokumen yang berlaku. */
  revisionId?: string | null;
  state?: CmsProgramArtifactState;
};

/** Satu slot dokumen (Proposal atau LPJ) yang ditampilkan panel admin. */
export type CmsProgramArtifactSlot = {
  kind: string;
  /** Dokumen yang berlaku sekarang. */
  live: CmsProgramArtifact | null;
  /** Usulan pengganti yang menunggu keputusan revisi. */
  staged: CmsProgramArtifact | null;
  /**
   * Jumlah dokumen lama yang dipertahankan sebagai riwayat (`SUPERSEDED`).
   * Usulan `STAGED` tidak dihitung di sini karena sudah ditampilkan terpisah.
   */
  historyCount: number;
};

export type CmsProgramArtifactSlots = {
  proposal: CmsProgramArtifactSlot;
  lpj: CmsProgramArtifactSlot;
};

/** Bentuk balasan unggah/ganti dokumen. */
export type CmsProgramArtifactUploadResult = CmsProgramArtifactSlots & {
  artifact: CmsProgramArtifact;
  /**
   * `true` bila unggahan menjadi USULAN karena dokumen versi terbit tidak boleh
   * diganti di tempat. UI memakai nilai ini untuk mengatakan apa adanya, bukan
   * mengklaim dokumen sudah terganti.
   */
  staged: boolean;
};

export type CmsProgramPublicationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED";

export type CmsProgramExecutionStatus =
  | "PLANNED"
  | "ONGOING"
  | "COMPLETED"
  | "CANCELLED";

/** Mode jadwal kanonik; `null` berarti baris warisan (disimpulkan saat baca). */
export type CmsProgramScheduleMode = "SINGLE" | "RANGE" | "TEXT" | null;

export type CmsProgramItem = {
  id: string;
  namaProker: string;
  deskripsiProker: string;
  divisi: string;
  formatPelaksanaan: string;
  objectives: string[] | null;
  startDate: string | null;
  endDate: string | null;
  publicationStatus: CmsProgramPublicationStatus;
  executionStatus: CmsProgramExecutionStatus;
  rejectionReason: string | null;
  authorAccountId: string | null;
  canWrite?: boolean;
  periodId?: string | null;
  periodLifecycleStatus?: "OPEN" | "CLOSED" | null;
  updatedAt: string;
  artifacts: CmsProgramArtifact[];
  /**
   * T11 (#126): dokumen yang berlaku dan usulan penggantinya, DIPISAH.
   *
   * Opsional supaya payload lama (dan daftar lintas Komisariat yang tidak
   * memuat dokumen) tetap valid; panel dokumen menghitung ulang dari
   * `artifacts` bila field ini tidak ada.
   */
  artifactSlots?: CmsProgramArtifactSlots;
  commissariat?: { name: string; slug: string };
  /*
   * Kelengkapan detail CMS (#108). Semuanya opsional supaya payload lama tetap
   * valid; API `/v1/programs` mengirimkan nilai ini tanpa mengubah nama field
   * yang sudah dipakai kartu persetujuan dan formulir.
   */
  dateLabel?: string | null;
  /** Tanggal kalender legacy; sumber jadwal bila `startDate` kosong. */
  tanggalProker?: string | null;
  status?: string | null;
  periodLabel?: string | null;
  kpiTukTarget?: string | null;
  dampak?: string | null;
  evaluasi?: string | null;
  gallery?: string[];
  /** Mode jadwal tersimpan; `null` = warisan lama yang perlu disimpulkan. */
  scheduleMode?: CmsProgramScheduleMode;
  /*
   * T10 (#124). `cover` adalah anggota `gallery` yang dipilih operator — bukan
   * berkas ketujuh — dan itulah gambar utama kartu daftar. `documentation`
   * membawa urutan, nama berkas, dan teks alternatif untuk galeri detail.
   */
  cover?: string | null;
  documentation?: CmsProgramMediaDocumentation[];
  /** Bentuk kaya anggota galeri untuk panel pengelola CMS. */
  mediaImages?: CmsProgramMediaImage[];
  /** `true` bila galeri baris ini sudah dikelola CMS (bukan warisan). */
  hasManagedGallery?: boolean;
  /** Kewenangan mengubah galeri: pemilik akun pada draft/penolakan. */
  canManageMedia?: boolean;
};

/** T10 (#124): satu anggota galeri pada kontrak baca CMS. */
export type CmsProgramMediaImage = {
  /**
   * Id baris aset galeri. `null` berarti anggota hasil derivasi WARISAN
   * (`foto1..foto6` + `ProgramKerjaPhoto`) yang belum punya baris kelolaan;
   * anggota seperti itu hanya dapat diurutkan setelah disalin ke galeri
   * kelolaan, karena penyuntingan tidak pernah menulis ke baris arsip.
   */
  id: string | null;
  src: string;
  alt: string;
  filename: string;
  position: number;
  isCover: boolean;
  /** `true` bila berkas masih ditahan (belum tersaji publik). */
  staged: boolean;
  /** `true` bila anggota ini berasal dari data warisan. */
  derived: boolean;
};

/** Bentuk dokumentasi ringkas yang dipakai kartu/galeri. */
export type CmsProgramMediaDocumentation = {
  src: string;
  alt: string;
  filename: string;
  position: number;
  isCover: boolean;
};

/** Batas galeri yang ditampilkan UI sebelum unggah. */
export type CmsProgramMediaLimits = {
  maxImages: number;
  maxBytes: number;
  maxAltLength: number;
};

/** Respons baca/tulis galeri. */
export type CmsProgramMediaState = {
  images: CmsProgramMediaImage[];
  gallery: string[];
  cover: string | null;
  documentation: CmsProgramMediaDocumentation[];
  limit: number;
  remaining: number;
  limits: CmsProgramMediaLimits;
  uploadedId?: string;
  deletedId?: string;
  coverAssetId?: string | null;
  storedPublicly?: boolean;
};

/**
 * Payload tulis Program Kerja.
 *
 * Bentuknya sengaja SEMUA opsional: `PATCH` memperlakukan field yang absen
 * sebagai "tidak berubah", sehingga formulir yang hanya menyentuh satu bagian
 * tidak pernah menghapus bagian lain. `scheduleMode: null` berarti jadwal belum
 * ditentukan (draft bertahap), bukan "hapus jadwal".
 *
 * `kpiTukTarget`, `dampak`, dan `evaluasi` adalah HTML tersanitasi dari editor
 * bersama. `description` tetap paragraf naratif biasa, bukan HTML.
 */
export type ProgramWritePayload = {
  title?: string;
  description?: string;
  format?: string;
  objectives?: string[];
  kpiTukTarget?: string;
  dampak?: string;
  evaluasi?: string;
  scheduleMode?: CmsProgramScheduleMode;
  startDate?: string | null;
  endDate?: string | null;
  dateLabel?: string | null;
};

/** Respons pratinjau dari server (bentuk publik, belum disimpan). */
export type CmsProgramPreview = {
  title: string;
  description: string;
  objectives: string[];
  format: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  divisi: string;
  scheduleMode: CmsProgramScheduleMode;
  startDate: string | null;
  endDate: string | null;
  dateLabel: string | null;
  isPreview: true;
};

const pickData = <T>(data: T | undefined, message: string): T => {
  if (data === undefined) throw new Error(message);
  return data;
};

/** Buat draft Program Kerja baru (status awal DRAFT, scope dari akun). */
export const createCmsProgram = async (
  payload: ProgramWritePayload,
): Promise<CmsProgramItem> => {
  const response = await api.post<{ data?: CmsProgramItem }>(
    "/v1/programs",
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons buat Program Kerja kosong.");
};

/** Simpan perubahan Program Kerja draft atau hasil penolakan. */
export const updateCmsProgram = async (
  id: string,
  payload: ProgramWritePayload,
): Promise<CmsProgramItem> => {
  const response = await api.patch<{ data?: CmsProgramItem }>(
    `/v1/programs/${id}`,
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons simpan Program Kerja kosong.");
};

/**
 * Pratinjau TANPA menyimpan.
 *
 * Dipakai formulir untuk menampilkan bentuk publik sebelum menyimpan, sehingga
 * operator tidak perlu menerbitkan (atau menekan simpan) hanya untuk melihat
 * hasilnya. `programId` opsional: bila diisi, field yang tidak dikirim
 * mewarisi nilai tersimpan.
 */
export const previewCmsProgram = async (
  payload: ProgramWritePayload,
  programId?: string,
): Promise<CmsProgramPreview> => {
  const path = programId
    ? `/v1/programs/${programId}/preview`
    : "/v1/programs/preview";
  const response = await api.post<{ data?: CmsProgramPreview }>(path, payload, {
    withCredentials: true,
  });
  return pickData(response.data.data, "Respons pratinjau Program Kerja kosong.");
};

/** Jalankan satu langkah transisi status publikasi Program Kerja. */
export const transitionCmsProgram = async (
  id: string,
  status: CmsProgramPublicationStatus,
  rejectionReason?: string,
): Promise<void> => {
  await api.post(
    `/v1/programs/${id}/transition`,
    { status, ...(rejectionReason ? { rejectionReason } : {}) },
    { withCredentials: true },
  );
};

/**
 * Keputusan review "Setujui & terbitkan" dalam satu langkah server.
 *
 * Pengajuan SUBMITTED langsung menjadi PUBLISHED secara atomik, sehingga tidak
 * ada celah status tersangkut di APPROVED bila tahap berikutnya gagal. Server
 * membalas 409 bila pengajuan sudah diproses reviewer lain.
 */
export const publishCmsProgram = async (id: string): Promise<void> => {
  await api.post(`/v1/programs/${id}/publish`, {}, { withCredentials: true });
};

/**
 * Unggah ATAU ganti dokumen Program Kerja (Proposal saat draft, LPJ setelah
 * disetujui).
 *
 * Satu fungsi untuk dua tindakan memang disengaja: MENGGANTI dokumen adalah
 * unggahan biasa, dan SERVER yang memutuskan apakah berkas baru langsung
 * berlaku (`staged: false`) atau menjadi usulan yang menunggu revisi disetujui
 * (`staged: true`). Klien tidak pernah dapat memilih, sehingga tidak ada jalur
 * permintaan yang bisa menimpa dokumen versi terbit.
 *
 * Unggahan TIDAK PERNAH mengajukan atau menerbitkan Program Kerja.
 */
export const uploadCmsProgramArtifact = async (
  id: string,
  kind: "proposal" | "lpj",
  file: File,
): Promise<CmsProgramArtifactUploadResult> => {
  const form = new FormData();
  form.append("kind", kind);
  form.append("file", file);
  const response = await api.post<{ data?: CmsProgramArtifactUploadResult }>(
    `/v1/programs/${id}/artifacts`,
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return pickData(response.data.data, "Respons unggah berkas kosong.");
};

/**
 * Metadata dokumen terkini, tanpa mengubah apa pun.
 *
 * Dipakai panel admin untuk menyegarkan keadaan setelah unggahan gagal atau
 * setelah usulan dibatalkan, sehingga UI tidak perlu menebak apakah berkasnya
 * benar-benar tersimpan.
 */
export const getCmsProgramArtifacts = async (
  id: string,
): Promise<
  CmsProgramArtifactSlots & { programId: string; canManage: boolean }
> => {
  const response = await api.get<{
    data?: CmsProgramArtifactSlots & { programId: string; canManage: boolean };
  }>(`/v1/programs/${id}/artifacts`, { withCredentials: true });
  return pickData(response.data.data, "Respons dokumen Program Kerja kosong.");
};

/**
 * Batalkan usulan pengganti yang belum disetujui.
 *
 * Hanya berlaku untuk dokumen `STAGED`. Dokumen yang sudah berlaku tidak pernah
 * dihapus server, sehingga "batal" tidak dapat menghilangkan dokumen terbit.
 */
export const deleteCmsProgramArtifact = async (
  id: string,
  artifactId: string,
): Promise<CmsProgramArtifactSlots & { deletedId: string }> => {
  const response = await api.delete<{
    data?: CmsProgramArtifactSlots & { deletedId: string };
  }>(`/v1/programs/${id}/artifacts/${artifactId}`, { withCredentials: true });
  return pickData(response.data.data, "Respons pembatalan usulan kosong.");
};

/**
 * URL unduhan berkas.
 *
 * Endpoint-nya WAJIB sesi CMS (`requireCmsSession`) dan selalu menjawab
 * `private, no-store`; tidak ada URL publik atau path statis yang melayani
 * Proposal/LPJ. Tautan ini karena itu hanya bermakna di dalam sesi admin.
 */
export const cmsProgramArtifactUrl = (programId: string, artifactId: string) =>
  `${API_URL}/v1/programs/${programId}/artifacts/${artifactId}`;

export type CmsProgramRole =
  | "ADMIN_GLOBAL"
  | "SEKRETARIS_UMUM"
  | "SEKRETARIS_DIVISI";

/**
 * Cerminan aturan server `canDownloadProgramArtifact`: Admin Global boleh saat
 * review (`SUBMITTED`), sekretaris hanya setelah `APPROVED`/`PUBLISHED`.
 * Dipakai untuk tidak merender tombol unduh yang pasti ditolak server.
 */
export const canDownloadCmsProgramArtifact = (
  role: CmsProgramRole | null | undefined,
  publicationStatus: CmsProgramPublicationStatus | string | null | undefined,
): boolean => {
  /*
   * Himpunan peran tertutup. Sebelumnya cukup `if (!role) return false`,
   * sehingga peran tak dikenal (mis. nilai korup) diperlakukan sebagai
   * sekretaris dan mendapat kelayakan konten terbit. Perilaku itu adalah
   * pelonggaran, bukan aturan; sekarang nilai tak dikenal ditolak seperti
   * server (`canDownloadProgramArtifact` mencocokkan daftar peran yang dikenal).
   */
  if (role !== "ADMIN_GLOBAL" && role !== "SEKRETARIS_UMUM" && role !== "SEKRETARIS_DIVISI")
    return false;
  if (publicationStatus === "APPROVED" || publicationStatus === "PUBLISHED")
    return true;
  return role === "ADMIN_GLOBAL" && publicationStatus === "SUBMITTED";
};

/**
 * Cermin pembatas tambahan server (`canDownloadProgramArtifactRow`).
 *
 * Dokumen yang masih berupa USULAN (`STAGED`) hanya dapat dibuka Admin Global
 * untuk keperluan review; sekretaris tetap memakai kelayakan konten terbit.
 * Pemeriksaan kelayakan dasarnya tetap `canDownloadCmsProgramArtifact`, jadi
 * aturan lama tidak dilonggarkan — hanya dipersempit untuk usulan.
 */
export const canDownloadCmsProgramArtifactRow = (input: {
  role: CmsProgramRole | null | undefined;
  publicationStatus: CmsProgramPublicationStatus | string | null | undefined;
  visibility: CmsProgramArtifactVisibility | null | undefined;
}): boolean => {
  if (!canDownloadCmsProgramArtifact(input.role, input.publicationStatus))
    return false;
  if (input.visibility !== "STAGED") return true;
  return input.role === "ADMIN_GLOBAL";
};

/** Keadaan efektif satu dokumen; tidak menebak, hanya menormalkan. */
export const cmsProgramArtifactState = (
  artifact: Pick<CmsProgramArtifact, "visibility" | "state">,
): CmsProgramArtifactState => {
  if (artifact.state === "ready" || artifact.state === "staged" || artifact.state === "history")
    return artifact.state;
  if (artifact.visibility === "STAGED") return "staged";
  if (artifact.visibility === "SUPERSEDED") return "history";
  /*
   * Baris warisan tidak menyimpan `visibility`; memperlakukannya `ready` sama
   * dengan aturan server (`normalizeArtifactVisibility`), sehingga dokumen lama
   * tidak tampak "hilang" hanya karena field barunya belum ada.
   */
  return "ready";
};

/**
 * Susun slot Proposal/LPJ dari daftar dokumen.
 *
 * Dipakai bila server belum mengirim `artifactSlots` (payload lama atau daftar
 * yang tidak memuat dokumen). Aturannya SAMA dengan server: dokumen berlaku
 * adalah `LIVE` terbaru per jenis, usulan adalah `STAGED` terbaru.
 */
export const cmsProgramArtifactSlots = (
  artifacts: CmsProgramArtifact[] | null | undefined,
): CmsProgramArtifactSlots => {
  const list = Array.isArray(artifacts) ? artifacts : [];
  const slotOf = (kind: "proposal" | "lpj"): CmsProgramArtifactSlot => {
    const ofKind = list.filter((artifact) => artifact.kind === kind);
    const live = ofKind.filter((artifact) => cmsProgramArtifactState(artifact) === "ready");
    const staged = ofKind.filter((artifact) => cmsProgramArtifactState(artifact) === "staged");
    const history = ofKind.filter((artifact) => cmsProgramArtifactState(artifact) === "history");
    return {
      kind,
      live: live.length > 0 ? live[live.length - 1] : null,
      staged: staged.length > 0 ? staged[staged.length - 1] : null,
      /*
       * Hanya RIWAYAT (`SUPERSEDED`) yang dihitung. Usulan sudah ditampilkan
       * sebagai `staged`, jadi menghitungnya di sini akan melaporkan dokumen
       * lama lebih banyak daripada yang sebenarnya ada.
       */
      historyCount: history.length,
    };
  };
  return { proposal: slotOf("proposal"), lpj: slotOf("lpj") };
};

/**
 * Format tanggal kalender `id-ID`.
 *
 * Zona waktu dipaksa UTC dan bulan dipakai SINGKAT, persis seperti proyeksi
 * publik (`programCalendarLabel` di `apps/api/src/domain/public-program.ts`).
 * Sebelumnya berkas ini memakai bulan PANJANG, sehingga pratinjau menampilkan
 * "08 November 2025" sementara halaman publik menampilkan "08 Nov 2025" —
 * perbedaan yang membuat janji "pratinjau = bentuk publik" tidak benar.
 */
const CALENDAR_FORMAT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
};

const formatCalendarDate = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("id-ID", CALENDAR_FORMAT);
};

/** `YYYY-MM-DD` dari nilai ISO apa pun; `null` bila tidak dapat dibaca. */
const toIsoDay = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

/**
 * Mode jadwal efektif.
 *
 * `scheduleMode` yang tersimpan selalu menang. `null` berarti baris WARISAN
 * hasil rekonsiliasi, dan modenya disimpulkan dengan aturan yang sama seperti
 * `inferScheduleMode` di API: rentang lengkap dan berbeda → RANGE; label tanpa
 * tanggal → TEXT; ada tanggal → SINGLE; semuanya kosong → null.
 */
export const cmsProgramScheduleMode = (
  item: Pick<CmsProgramItem, "scheduleMode" | "dateLabel" | "startDate" | "endDate"> & {
    tanggalProker?: string | null;
  },
): CmsProgramScheduleMode => {
  const stored = item.scheduleMode;
  if (stored === "SINGLE" || stored === "RANGE" || stored === "TEXT") return stored;

  const start = toIsoDay(item.startDate);
  const end = toIsoDay(item.endDate);
  const marker = toIsoDay(item.tanggalProker);
  const label = item.dateLabel?.trim() ?? "";

  if (start && end && start !== end) return "RANGE";
  if (label.length > 0 && !marker && !start && !end) return "TEXT";
  if (marker || start || end) return "SINGLE";
  return label.length > 0 ? "TEXT" : null;
};

/**
 * Label jadwal untuk daftar, detail, dan pratinjau CMS.
 *
 * Urutannya SAMA PERSIS dengan proyeksi publik:
 * 1. `dateLabel` teks menang bila ada (jadwal berkala/kondisional dan rentang
 *    hasil rekonsiliasi hidup di sini);
 * 2. rentang `startDate`–`endDate` yang lengkap dan berbeda;
 * 3. tanggal kalender legacy `tanggalProker`;
 * 4. label Periode.
 *
 * Mode TEXT tidak pernah menghasilkan tanggal: hanya label teksnya.
 */
export const cmsProgramScheduleLabel = (
  item: Pick<
    CmsProgramItem,
    "dateLabel" | "startDate" | "endDate" | "periodLabel"
  > & { tanggalProker?: string | null; scheduleMode?: CmsProgramScheduleMode },
): string | null => {
  const label = item.dateLabel?.trim();
  if (label) return label;

  const mode = cmsProgramScheduleMode({
    scheduleMode: item.scheduleMode ?? null,
    dateLabel: item.dateLabel ?? null,
    startDate: item.startDate ?? null,
    endDate: item.endDate ?? null,
    tanggalProker: item.tanggalProker ?? null,
  });
  // Jadwal teks tanpa label tidak punya apa pun untuk ditampilkan.
  if (mode === "TEXT") return item.periodLabel?.trim() || null;

  const start = toIsoDay(item.startDate);
  const end = toIsoDay(item.endDate);
  if (start && end && start !== end) {
    const startLabel = formatCalendarDate(item.startDate);
    const endLabel = formatCalendarDate(item.endDate);
    if (startLabel && endLabel) return `${startLabel} - ${endLabel}`;
  }
  if (start) return formatCalendarDate(item.startDate);

  const legacy = formatCalendarDate(item.tanggalProker);
  if (legacy) return legacy;

  return item.periodLabel?.trim() || null;
};

/** "offline" → "Offline"; nilai yang sudah rapi dibiarkan. */
export const cmsProgramFormatLabel = (
  value: string | null | undefined,
): string | null => {
  const text = (value ?? "").trim();
  if (!text) return null;
  return /^[a-z]+$/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
};

/** Label Indonesia untuk mode jadwal, dipakai ringkasan formulir dan detail. */
export const CMS_PROGRAM_SCHEDULE_MODE_LABEL: Record<
  Exclude<CmsProgramScheduleMode, null>,
  string
> = {
  SINGLE: "Tanggal tunggal",
  RANGE: "Rentang tanggal",
  TEXT: "Jadwal teks",
};

/*
 * ---------------------------------------------------------------------------
 * T10 (#124) — galeri terurut + cover eksplisit.
 * ---------------------------------------------------------------------------
 *
 * Semua fungsi di bawah memakai jalur CMS ber-sesi (`withCredentials`), jadi
 * berkas yang masih ditahan hanya dapat dilihat operator yang berhak. Batas
 * galeri dibaca dari respons server (`limits`) supaya UI dan server tidak
 * pernah menyebut angka yang berbeda; nilai cadangan di bawah hanya dipakai
 * sebelum respons pertama tiba.
 */

/** Cerminan `PROGRAM_GALLERY_LIMITS` di `@repo/types` untuk teks pra-unggah. */
export const CMS_PROGRAM_MEDIA_LIMITS_FALLBACK: CmsProgramMediaLimits = {
  maxImages: 6,
  maxBytes: 5 * 1024 * 1024,
  maxAltLength: 300,
};

/**
 * Kalimat batas yang WAJIB tampil sebelum operator memilih berkas.
 *
 * Dokumentasi batas yang salah lebih buruk daripada tanpa dokumentasi, jadi
 * angkanya dibaca dari respons server bila sudah tersedia.
 */
export const cmsProgramMediaLimitHint = (
  limits: CmsProgramMediaLimits = CMS_PROGRAM_MEDIA_LIMITS_FALLBACK,
): string =>
  `Maksimal ${limits.maxImages} gambar per Program Kerja — salah satunya menjadi cover, bukan gambar tambahan. ` +
  `Format JPEG, PNG, atau WebP, maksimal ${Math.round(limits.maxBytes / (1024 * 1024))} MB per gambar.`;

/** Path cakupan galeri: program itu sendiri, atau galeri yang ditahan revisi. */
const mediaPath = (programId: string, revisionId?: string | null): string =>
  revisionId
    ? `/v1/programs/${programId}/revisions/${revisionId}/media`
    : `/v1/programs/${programId}/media`;

/** Baca galeri satu cakupan (baca tidak memerlukan periode terbuka). */
export const getCmsProgramMedia = async (
  programId: string,
  revisionId?: string | null,
): Promise<CmsProgramMediaState> => {
  const response = await api.get<{ data?: CmsProgramMediaState }>(
    mediaPath(programId, revisionId),
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons galeri Program Kerja kosong.");
};

/**
 * Unggah SATU gambar.
 *
 * Satu berkas per permintaan adalah keputusan yang disengaja: kegagalan satu
 * unggahan tidak memaksa operator mengulang berkas yang sudah berhasil, dan
 * setiap berkas punya status sukses/gagalnya sendiri di UI.
 */
export const uploadCmsProgramMedia = async (
  programId: string,
  file: File,
  revisionId?: string | null,
): Promise<CmsProgramMediaState> => {
  const form = new FormData();
  form.append("file", file);
  const response = await api.post<{ data?: CmsProgramMediaState }>(
    mediaPath(programId, revisionId),
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return pickData(response.data.data, "Respons unggah gambar kosong.");
};

/** Simpan urutan, teks alternatif, dan cover dalam satu permintaan. */
export const updateCmsProgramGallery = async (
  programId: string,
  payload: {
    order?: string[];
    cover?: string | null;
    alt?: Record<string, string>;
    complete?: boolean;
  },
  revisionId?: string | null,
): Promise<CmsProgramMediaState> => {
  const response = await api.patch<{ data?: CmsProgramMediaState }>(
    mediaPath(programId, revisionId),
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons simpan galeri kosong.");
};

/**
 * Hapus satu gambar.
 *
 * `replacementCoverId` WAJIB diisi server bila gambar yang dihapus adalah cover
 * dan masih ada gambar lain; itulah cara "pilih pengganti sebelum menghapus"
 * ditegakkan, bukan sekadar diingatkan di UI.
 */
export const deleteCmsProgramMedia = async (
  programId: string,
  assetId: string,
  options?: { replacementCoverId?: string | null; revisionId?: string | null },
): Promise<CmsProgramMediaState> => {
  const response = await api.delete<{ data?: CmsProgramMediaState }>(
    `${mediaPath(programId, options?.revisionId)}/${assetId}`,
    {
      withCredentials: true,
      ...(options && "replacementCoverId" in options
        ? { data: { cover: options.replacementCoverId ?? null } }
        : {}),
    },
  );
  return pickData(response.data.data, "Respons hapus gambar kosong.");
};

/**
 * Apakah galeri boleh disimpan.
 *
 * Cerminan `planGalleryCover` di API: ada gambar ⇒ tepat satu cover terpilih.
 * Dipakai UI untuk mencegah simpan yang pasti ditolak server, BUKAN sebagai
 * pengganti pemeriksaan server.
 */
export const cmsProgramGalleryCanSave = (
  images: Array<Pick<CmsProgramMediaImage, "id" | "isCover">>,
): boolean => images.length === 0 || images.some((image) => image.isCover);

/*
 * ---------------------------------------------------------------------------
 * T12 (#126) — pengajuan revisi & penerbitan Program Kerja terbit.
 * ---------------------------------------------------------------------------
 *
 * Semua fungsi di bawah memakai jalur CMS ber-sesi. Kontraknya sengaja tipis:
 * SERVER yang memutuskan boleh/tidaknya sebuah revisi dibuat, disimpan,
 * diajukan, dan diterbitkan; berkas ini hanya memindahkan keputusan itu ke UI
 * supaya tombol yang pasti ditolak tidak pernah ditawarkan.
 */

/** Status publikasi satu baris revisi; cermin `PublicationStatus` di API. */
export type CmsProgramRevisionStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED";

/**
 * Keadaan revisi yang masih MENAHAN pembuatan revisi baru.
 *
 * Sama dengan `ACTIVE_PROGRAM_REVISION_STATUSES` di API. `REJECTED` sengaja
 * tidak termasuk: pengaju harus dapat memperbaiki dan mengajukan ulang, dan
 * histori penolakannya tetap tersimpan pada baris yang sama.
 */
export const CMS_ACTIVE_REVISION_STATUSES: CmsProgramRevisionStatus[] = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
];

/** Status revisi yang boleh disunting pengaju (simpan draft / perbaikan). */
export const CMS_EDITABLE_REVISION_STATUSES: CmsProgramRevisionStatus[] = [
  "DRAFT",
  "REJECTED",
];

/** Satu baris perbandingan sebelum/sesudah dari server. */
export type CmsProgramRevisionDiffEntry = {
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

/**
 * Bentuk LENGKAP versi USULAN satu revisi.
 *
 * Server mengirim teks, jadwal, galeri berurutan, cover, dan slot dokumen
 * usulan dalam satu payload. Itu yang membuat pratinjau dan kartu review dapat
 * memakai presentasi publik yang sama TANPA memanggil endpoint tulis - sebuah
 * pratinjau tidak boleh menyimpan apa pun - dan tanpa menyusun komposisi kedua
 * yang bisa menyimpang dari yang akan diterbitkan.
 */
export type CmsProgramRevisionProposal = {
  revisionId: string;
  publicationStatus: CmsProgramRevisionStatus;
  rejectionReason: string | null;
  title: string;
  description: string;
  objectives: string[];
  format: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  divisi: string;
  scheduleMode: CmsProgramScheduleMode;
  startDate: string | null;
  endDate: string | null;
  dateLabel: string | null;
  dateIso?: string | null;
  isProposal: true;
  /** Galeri usulan pada bentuk yang sama dengan galeri program. */
  images: CmsProgramMediaImage[];
  gallery: string[];
  cover: string | null;
  documentation: CmsProgramMediaDocumentation[];
  limits: CmsProgramMediaLimits;
  /** Slot dokumen USULAN (yang akan dipromosikan), bukan dokumen berlaku. */
  artifactSlots: CmsProgramArtifactSlots;
  diff: CmsProgramRevisionDiffEntry[];
};

export type CmsProgramRevisionRow = {
  id: string;
  publicationStatus: CmsProgramRevisionStatus;
  rejectionReason?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Perbandingan terhadap versi terbit; dihitung SERVER, bukan di client. */
  diff?: CmsProgramRevisionDiffEntry[];
  /** Usulan lengkap; ada untuk setiap revisi aktif. */
  proposal?: CmsProgramRevisionProposal;
};

export type CmsProgramRevisionHistoryRow = {
  id: string;
  publicationStatus: CmsProgramRevisionStatus;
  publishedAt?: string | null;
  /** Baris revisi yang menyimpan versi lama setelah promosi ini. */
  archivedRevisionId?: string | null;
  namaProker: string;
  updatedAt?: string;
  diff?: CmsProgramRevisionDiffEntry[];
};

export type CmsProgramRevisionState = {
  programId: string;
  programPublicationStatus: CmsProgramPublicationStatus;
  /**
   * Kewenangan mengelola revisi menurut server: pemilik (atau Admin Global)
   * pada program TERBIT. Periode terbuka tidak diikutkan di sini karena
   * sifatnya sementara; jalur tulis tetap menolaknya dengan pesan yang tepat.
   */
  canManage: boolean;
  live: {
    gallery: string[];
    cover: string | null;
    artifacts: Record<string, string | null>;
  };
  /** Revisi yang masih berjalan (DRAFT/SUBMITTED/APPROVED). */
  active: CmsProgramRevisionRow[];
  /**
   * Revisi yang DITOLAK, terpisah dari `active` (T06 / #136).
   *
   * `active` sengaja tidak memuat `REJECTED`: status itu tidak menahan
   * pembuatan revisi baru. Tetapi baris yang ditolak tetap milik pemilik
   * sebagai pekerjaan yang harus diperbaiki lalu diajukan ulang pada BARIS YANG
   * SAMA, jadi ia dikirim sebagai daftar tersendiri. Mencampurnya ke `active`
   * akan mengunci tombol "Ajukan revisi" justru saat pemilik perlu membuat
   * revisi perbaikan.
   */
  rejected: CmsProgramRevisionRow[];
  /** Versi yang pernah tayang (PUBLISHED) dan versi lama yang diarsipkan. */
  history: CmsProgramRevisionHistoryRow[];
};

/** Bentuk balasan pratinjau revisi (versi USULAN, belum terbit). */
export type CmsProgramRevisionPreview = {
  title: string;
  description: string;
  objectives: string[];
  format: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
  divisi: string;
  scheduleMode: CmsProgramScheduleMode;
  startDate: string | null;
  endDate: string | null;
  dateLabel: string | null;
  isPreview: true;
  /** Menandai bahwa yang dipratinjau adalah USULAN, bukan versi terbit. */
  isProposal: boolean;
  revisionId: string;
  publicationStatus: CmsProgramRevisionStatus;
};

/** Ringkasan yang dikembalikan server saat revisi benar-benar diterbitkan. */
export type CmsProgramRevisionPromotion = {
  archivedRevisionId: string;
  galleryCount: number;
  cover: string | null;
};

/** Keadaan revisi satu program: versi terbit, usulan berjalan, riwayat versi. */
export const getCmsProgramRevisionState = async (
  programId: string,
): Promise<CmsProgramRevisionState> => {
  const response = await api.get<{ data?: CmsProgramRevisionState }>(
    `/v1/programs/${programId}/revision-state`,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons keadaan revisi kosong.");
};

/**
 * Buat revisi baru dari versi terbit.
 *
 * Payload opsional: tanpa field apa pun, revisi dimulai sebagai SALINAN versi
 * terbit. Server menolak dengan 409 bila sudah ada revisi aktif — satu
 * keputusan untuk satu program, bukan dua pengajuan yang saling menimpa.
 */
export const createCmsProgramRevision = async (
  programId: string,
  payload: ProgramWritePayload = {},
): Promise<CmsProgramRevisionRow> => {
  const response = await api.post<{ data?: CmsProgramRevisionRow }>(
    `/v1/programs/${programId}/revisions`,
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons buat revisi kosong.");
};

/** Simpan perubahan isi revisi (hanya DRAFT/REJECTED yang dapat disunting). */
export const updateCmsProgramRevision = async (
  programId: string,
  revisionId: string,
  payload: ProgramWritePayload,
): Promise<CmsProgramRevisionRow> => {
  const response = await api.patch<{ data?: CmsProgramRevisionRow }>(
    `/v1/programs/${programId}/revisions/${revisionId}`,
    payload,
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons simpan revisi kosong.");
};

/**
 * Pratinjau revisi sebagai VERSI USULAN.
 *
 * Bentuknya sama dengan pratinjau program supaya presentasi yang dipakai juga
 * sama; `isProposal` yang membedakannya, dan UI wajib menampilkannya apa adanya
 * sehingga pratinjau tidak pernah tampak seperti halaman yang sudah terbit.
 */
export const previewCmsProgramRevision = async (
  programId: string,
  revisionId: string,
): Promise<CmsProgramRevisionPreview> => {
  const response = await api.post<{ data?: CmsProgramRevisionPreview }>(
    `/v1/programs/${programId}/revisions/${revisionId}/preview`,
    {},
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons pratinjau revisi kosong.");
};

/**
 * Keputusan review revisi.
 *
 * `PUBLISHED` adalah SATU keputusan yang mempromosikan isi, galeri, dan dokumen
 * sekaligus di server; `REJECTED` wajib beralasan dan tidak menyentuh versi
 * terbit. Server membalas 409 bila keputusan ini sudah diambil permintaan lain,
 * sehingga UI dapat memulihkan tanpa menerbitkan ulang.
 */
export const transitionCmsProgramRevision = async (
  programId: string,
  revisionId: string,
  status: CmsProgramRevisionStatus,
  rejectionReason?: string,
): Promise<CmsProgramRevisionRow & { promotion?: CmsProgramRevisionPromotion }> => {
  const response = await api.post<{
    data?: CmsProgramRevisionRow & { promotion?: CmsProgramRevisionPromotion };
  }>(
    `/v1/programs/${programId}/revisions/${revisionId}/transition`,
    { status, ...(rejectionReason ? { rejectionReason } : {}) },
    { withCredentials: true },
  );
  return pickData(response.data.data, "Respons keputusan revisi kosong.");
};

/**
 * Label Indonesia untuk status revisi.
 *
 * Dipakai lencana di panel revisi dan kartu review, sehingga "usulan" dan
 * "terbit" tidak pernah dapat tertukar di satu layar.
 */
export const CMS_REVISION_STATUS_LABEL: Record<CmsProgramRevisionStatus, string> = {
  DRAFT: "Draf revisi",
  SUBMITTED: "Menunggu review",
  APPROVED: "Disetujui, belum terbit",
  PUBLISHED: "Sudah terbit",
  REJECTED: "Ditolak",
  ARCHIVED: "Versi lama (riwayat)",
};

/** Apakah sebuah revisi masih menahan pembuatan revisi berikutnya. */
export const cmsRevisionIsActive = (status: CmsProgramRevisionStatus): boolean =>
  CMS_ACTIVE_REVISION_STATUSES.includes(status);

/** Apakah pengaju masih boleh menyunting isi revisi ini. */
export const cmsRevisionIsEditable = (status: CmsProgramRevisionStatus): boolean =>
  CMS_EDITABLE_REVISION_STATUSES.includes(status);

/**
 * Boleh tidaknya pengaju MEMBUAT revisi baru menurut keadaan yang terbaca.
 *
 * Cermin aturan server (`canCreateProgramRevision`) untuk tidak menawarkan
 * tombol yang pasti ditolak. Server tetap otoritatif: klaim "satu revisi aktif"
 * ditegakkan indeks unik di database, bukan oleh fungsi ini.
 */
export const cmsProgramRevisionCanStart = (input: {
  programPublicationStatus: CmsProgramPublicationStatus | string;
  canManage: boolean;
  activeRevisionCount: number;
}): boolean =>
  input.canManage &&
  input.programPublicationStatus === "PUBLISHED" &&
  input.activeRevisionCount === 0;

/** "3 dari 12 bagian berubah: Judul, Galeri." untuk ringkasan antrean. */
export const cmsRevisionDiffSummary = (
  entries: CmsProgramRevisionDiffEntry[] | null | undefined,
): string => {
  const list = Array.isArray(entries) ? entries : [];
  const changed = list.filter((entry) => entry.changed);
  if (list.length === 0) return "Perbandingan belum tersedia.";
  if (changed.length === 0) return "Tidak ada perubahan isi dibanding versi terbit.";
  return `${changed.length} dari ${list.length} bagian berubah: ${changed
    .map((entry) => entry.label)
    .join(", ")}.`;
};

/**
 * Ubah usulan revisi menjadi bentuk yang dapat dirender presentasi publik.
 *
 * Usulan TIDAK PERNAH menjadi `CmsProgramItem`: ia bukan baris program, dan
 * memperlakukannya sebagai baris program akan membuat pemanggil lupa bahwa yang
 * dilihat adalah versi yang belum terbit. Karena itu konversinya eksplisit di
 * sini, lengkap dengan pembawa status publikasinya.
 */
export const cmsRevisionProposalToItem = (
  program: CmsProgramItem,
  proposal: CmsProgramRevisionProposal,
): CmsProgramItem => ({
  ...program,
  namaProker: proposal.title,
  deskripsiProker: proposal.description,
  divisi: proposal.divisi,
  formatPelaksanaan: proposal.format,
  objectives: proposal.objectives,
  kpiTukTarget: proposal.kpiTukTarget,
  dampak: proposal.dampak,
  evaluasi: proposal.evaluasi,
  scheduleMode: proposal.scheduleMode,
  startDate: proposal.startDate,
  endDate: proposal.endDate,
  dateLabel: proposal.dateLabel,
  gallery: proposal.gallery,
  cover: proposal.cover,
  documentation: proposal.documentation,
  mediaImages: proposal.images,
  artifactSlots: proposal.artifactSlots,
});

/** Satu baris antrean review revisi untuk Admin Global. */
export type CmsProgramRevisionQueueItem = CmsProgramRevisionProposal & {
  /** Waktu revisi diajukan; antrean mengurutkannya paling lama lebih dulu. */
  submittedAt: string;
  /** Versi terbit yang akan digantikan bila revisi ini diterbitkan. */
  live: {
    gallery: string[];
    cover: string | null;
    artifacts: Record<string, string | null>;
  };
  program: {
    id: string;
    namaProker: string;
    divisi: string;
    publicationStatus: CmsProgramPublicationStatus;
    commissariat?: { name: string; slug: string } | null;
    periodLabel: string | null;
  };
};

/**
 * Antrean revisi yang menunggu keputusan Admin Global, paling lama lebih dulu.
 *
 * Endpoint tersendiri (bukan `?status=SUBMITTED` pada daftar program) karena
 * yang dicari reviewer hanyalah revisi yang menunggu, sementara daftar program
 * memuat seluruh Program Kerja di database.
 */
export const getCmsProgramRevisionQueue = async (): Promise<
  CmsProgramRevisionQueueItem[]
> => {
  const response = await api.get<{ data?: CmsProgramRevisionQueueItem[] }>(
    "/v1/programs/revision-queue",
    { withCredentials: true },
  );
  return response.data.data ?? [];
};
