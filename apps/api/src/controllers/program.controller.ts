/*
 * Program Kerja: berkas terbesar di API, memuat hampir seluruh alur tulis.
 *
 * Tiga hal yang tidak boleh disederhanakan saat menyunting berkas ini:
 *
 *  1. KLAIM BERSYARAT. Perubahan status memakai `updateMany` dengan syarat
 *     status asal lalu memeriksa `count === 1`. Ini yang membuat dua admin
 *     yang menekan terbit bersamaan tidak menghasilkan penerbitan ganda.
 *
 *  2. PROMOSI MEDIA DI DALAM TRANSAKSI, ROLLBACK DI LUARNYA. Rollback database
 *     tidak mengembalikan berkas. Daftar berkas yang sudah dipromosikan
 *     disimpan di luar transaksi supaya dapat dibersihkan ketika transaksi
 *     gagal setelah promosi berhasil; melewatkannya menghasilkan berkas yatim.
 *
 *  3. KEPEMILIKAN TIDAK DITEBAK. Program warisan hasil rekonsiliasi dengan
 *     `authorAccountId` null tidak otomatis menjadi milik siapa pun.
 *
 * Urutan rute untuk berkas ini ada di `routes/program.route.ts` dan wajib
 * dipertahankan (`/preview` dan `/revision-queue` mendahului `/:id`).
 */import { CmsRole, ExecutionStatus, PublicationStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';
import { CmsRequest, CmsSession } from '../middlewares/cms-session.middleware';
import { sendSuccess } from '../middlewares/request-context.middleware';
import { assertPeriodMutationAccess } from '../services/period-lifecycle.service';
import { assertProgramRoleTransition, assertPublicationTransition } from '../domain/status-transitions';
import { cmsPublicationStatus } from '../domain/cms-program-status';
import { canDownloadProgramArtifact, programPeriodLabel } from '../domain/cms-program-detail';
import {
  PROGRAM_ARTIFACT_EXTENSION,
  PROGRAM_ARTIFACT_MIME_TYPE,
  canDownloadProgramArtifactRow,
  canReadProgramArtifacts,
  currentProgramArtifact,
  isProgramArtifactKind,
  normalizeArtifactVisibility,
  planProgramArtifactPromotion,
  planProgramArtifactRollback,
  planProgramArtifactWrite,
  programArtifactSlot,
  validateProgramArtifactFile,
  type ArtifactPromotionPlan,
  type ProgramArtifactRow,
} from '../domain/program-artifact';
import { sanitizeRichText } from '../lib/rich-text';
import { ensureStorageRoots, privateStoragePath } from '../lib/storage';
import {
  ACTIVE_PROGRAM_REVISION_STATUSES,
  canCreateProgramRevision,
  canEditProgramRevisionContent,
  decideProgramRevision,
  isProgramRevisionStatus,
  programRevisionClaimKey,
  programRevisionDiff,
  type RevisionContentColumns,
} from '../domain/program-revision';
import {
  programArtifactSummary,
  programGallerySummary,
  OWNER_VISIBLE_PROGRAM_REVISION_STATUSES,
  programRevisionOwnerReadPartition,
  programRevisionScheduleMerge,
  promoteProgramRevision,
  releaseStaleRevisionClaims,
  type ProgramArtifactPromotionSeam,
  type ProgramRevisionRow,
} from '../services/program-revision.service';
import {
  PROGRAM_SCHEDULE_MODES,
  inferScheduleMode,
  planScheduleWrite,
  toCalendarDate,
  validateSubmission,
  type ProgramScheduleMode,
  type ScheduleWrite,
} from '../domain/program-write';
import {
  PROGRAM_MEDIA_LIMITS,
  legacyPhotoPaths,
  programMediaCoverKey,
  type ProgramMediaRow,
} from '../domain/program-media';
import {
  applyGalleryWrite,
  assertGalleryHasRoom,
  assertProgramMediaUpload,
  cleanupUnreferencedProgramMedia,
  convertProgramMedia,
  deleteGalleryMember,
  loadProgramMediaRows,
  lockProgramForMediaMutation,
  markGalleryAsManaged,
  promoteProgramScopeMedia,
  projectProgramMedia,
  resolveProgramMediaFile,
  revertProgramMediaFilePromotion,
  safeOriginalFilename,
  stagedProgramMediaUrl,
  writeProgramMediaFile,
  type GalleryAltUpdates,
  type ProgramMediaUpload,
  type ProgramScopeMediaPromotion,
} from '../services/program-media.service';

/*
 * Controller Program Kerja (T09 / issue #123).
 *
 * Prinsip yang dipegang di seluruh berkas ini:
 *
 * 1. MANUAL SAJA. Tidak ada endpoint impor/bulk Program Kerja, dan skrip impor
 *    historis yang destruktif tidak diadaptasi menjadi alur operator.
 * 2. SCOPE DARI AKUN. Komisariat/Periode/Divisi tidak pernah dipercaya dari
 *    klien untuk sekretaris; nilainya diambil dari penugasan akun.
 * 3. TULIS = pemilik (authorAccountId) + periode penugasan TERBUKA. Keduanya
 *    diperiksa lewat `assertPeriodMutationAccess` di dalam transaksi yang sama
 *    dengan penguncian baris Periode, sehingga penutupan periode saat formulir
 *    masih terbuka tetap memblokir penulisan.
 * 4. FIELD YANG TIDAK DIKIRIM TIDAK BERUBAH. Menyimpan draft tidak pernah
 *    menghapus konten lama hanya karena payload barunya lebih pendek.
 * 5. DRAFT BOLEH BELUM LENGKAP; hanya SUBMISSION yang diperiksa lengkap.
 *    Dampak/Evalusi/foto/LPJ tidak pernah diwajibkan sebelum kegiatan.
 * 6. STATUS PELAKSANAAN TERPISAH dari status publikasi. Menyimpan draft tidak
 *    mengubah PLANNED menjadi COMPLETED dan tidak melewati persetujuan.
 */

/**
 * Batas panjang teks kaya. Server sanitizer tetap otoritatif untuk keamanan;
 * batas ini hanya mencegah payload raksasa disimpan sebelum disaring.
 */
const RICH_TEXT_MAX = 20000;

/**
 * Pemilik penulisan.
 *
 * Baris warisan hasil rekonsiliasi tidak punya `authorAccountId`, dan
 * kepemilikannya TIDAK PERNAH ditebak dari nama Divisi atau Komisariat:
 * sekretaris tidak boleh mengklaimnya, sedangkan Admin Global tetap boleh
 * mengoreksinya sebagai data historis.
 */
const assertProgramOwner = (req: CmsRequest, program: { authorAccountId: string | null }) => {
  const role = req.cmsSession!.cmsAccount.role;
  if (role === CmsRole.ADMIN_GLOBAL) return;
  if (!program.authorAccountId)
    throw new ApiError('FORBIDDEN', 'Program kerja lama tanpa pemilik akun tidak dapat diubah.', 403);
  if (program.authorAccountId !== req.cmsSession!.cmsAccountId)
    throw new ApiError('FORBIDDEN', 'Program kerja bukan milik akun penugasan ini.', 403);
};

type WriteInput = {
  title?: string;
  description?: string;
  objectives?: string[];
  format?: string;
  kpiTukTarget?: string;
  dampak?: string;
  evaluasi?: string;
  scheduleMode?: ProgramScheduleMode | null;
  startDate?: string | null;
  endDate?: string | null;
  dateLabel?: string | null;
};

const hasOwn = (body: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(body, key);

const asOptionalString = (body: Record<string, unknown>, key: string): string | undefined =>
  hasOwn(body, key) && typeof body[key] === 'string' ? (body[key] as string) : undefined;

const asNullableString = (
  body: Record<string, unknown>,
  key: string,
): string | null | undefined => {
  if (!hasOwn(body, key)) return undefined;
  const value = body[key];
  if (value === null) return null;
  return typeof value === 'string' ? value : undefined;
};

const ALLOWED_KEYS = new Set([
  'title',
  'description',
  'objectives',
  'format',
  'kpiTukTarget',
  'dampak',
  'evaluasi',
  'scheduleMode',
  'startDate',
  'endDate',
  'dateLabel',
  'dateIso',
  'divisi',
  'commissariatId',
  'periodId',
  'divisionId',
]);

/**
 * Baca payload tulis menjadi bentuk yang sudah dipastikan tipenya.
 *
 * Kunci asing DITOLAK, bukan diabaikan diam-diam: salah ketik seperti `titel`
 * akan tampak seperti simpan sukses yang tidak mengubah apa pun.
 */
const readWriteInput = (body: unknown): WriteInput => {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new ApiError('VALIDATION_ERROR', 'Payload Program Kerja harus berupa objek.', 400);
  const record = body as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length > 0)
    throw new ApiError('VALIDATION_ERROR', 'Payload Program Kerja memuat field yang tidak dikenal.', 400, {
      [unknown[0]]: [`Field tidak dikenal: ${unknown[0]}`],
    });

  const input: WriteInput = {};
  const title = asOptionalString(record, 'title');
  if (title !== undefined) input.title = title.trim();
  const description = asOptionalString(record, 'description');
  if (description !== undefined) input.description = description.trim();
  const format = asOptionalString(record, 'format');
  if (format !== undefined) input.format = format.trim();

  if (hasOwn(record, 'objectives')) {
    const raw = record.objectives;
    if (!Array.isArray(raw))
      throw new ApiError('VALIDATION_ERROR', 'Objectives harus berupa daftar teks.', 400, {
        objectives: ['Harus berupa daftar teks.'],
      });
    input.objectives = raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  /*
   * Tiga field teks kaya memakai SATU jalur sanitasi bersama. Sanitizer server
   * tetap otoritatif: apa pun yang dikirim klien disaring ulang di sini, jadi
   * gerbang di sisi klien hanyalah kenyamanan, bukan batas keamanan.
   */
  for (const key of ['kpiTukTarget', 'dampak', 'evaluasi'] as const) {
    const value = asNullableString(record, key);
    if (value === undefined) continue;
    const sanitized = value === null ? '' : sanitizeRichText(value);
    if (sanitized.length > RICH_TEXT_MAX)
      throw new ApiError(
        'VALIDATION_ERROR',
        `Teks ${key} melebihi batas ${RICH_TEXT_MAX} karakter.`,
        400,
        { [key]: ['Teks terlalu panjang.'] },
      );
    input[key] = sanitized;
  }

  if (hasOwn(record, 'scheduleMode')) {
    const raw = record.scheduleMode;
    if (raw === null) input.scheduleMode = null;
    else if (typeof raw === 'string' && (PROGRAM_SCHEDULE_MODES as readonly string[]).includes(raw))
      input.scheduleMode = raw as ProgramScheduleMode;
    else
      throw new ApiError('VALIDATION_ERROR', 'Mode jadwal tidak dikenal.', 400, {
        scheduleMode: [`Mode harus salah satu dari ${PROGRAM_SCHEDULE_MODES.join(', ')}.`],
      });
  }

  for (const key of ['startDate', 'endDate', 'dateLabel'] as const) {
    const value = asNullableString(record, key);
    if (value !== undefined) input[key] = value;
  }

  /*
   * Adapter batas untuk pemanggil lama (`dateIso`, mis. seed/staging tools).
   * Nilainya dipetakan ke `startDate`. Mengirim keduanya dengan nilai berbeda
   * adalah kesalahan pemanggil, bukan sesuatu yang boleh ditebak servernya.
   */
  const dateIso = asNullableString(record, 'dateIso');
  if (dateIso !== undefined) {
    if (input.startDate !== undefined && dateIso !== null && input.startDate !== dateIso)
      throw new ApiError('VALIDATION_ERROR', 'startDate dan dateIso saling bertentangan.', 400, {
        startDate: ['Kirim salah satu saja: startDate atau dateIso.'],
      });
    if (input.startDate === undefined) input.startDate = dateIso;
  }

  return input;
};

/** Hanya field yang BENAR-BENAR dikirim yang masuk ke `data` Prisma. */
const planTextWrite = (input: WriteInput): Record<string, unknown> => {
  const data: Record<string, unknown> = {};
  if (input.title !== undefined) data.namaProker = input.title;
  if (input.description !== undefined) data.deskripsiProker = input.description;
  if (input.objectives !== undefined) data.objectives = input.objectives;
  if (input.format !== undefined) data.formatPelaksanaan = input.format;
  if (input.kpiTukTarget !== undefined) data.kpiTukTarget = input.kpiTukTarget;
  if (input.dampak !== undefined) data.dampak = input.dampak;
  if (input.evaluasi !== undefined) data.evaluasi = input.evaluasi;
  return data;
};

type ScheduleSource = {
  scheduleMode: string | null;
  tanggalProker: Date | null;
  dateLabel: string | null;
  startDate: Date | null;
  endDate: Date | null;
};

const scheduleColumns = (program: ScheduleSource) => ({
  scheduleMode: program.scheduleMode,
  tanggalProker: program.tanggalProker,
  dateLabel: program.dateLabel,
  startDate: program.startDate,
  endDate: program.endDate,
});

/**
 * Susun perubahan jadwal, atau lempar VALIDATION_ERROR dengan `fields` supaya
 * formulir dapat menautkan galat ke kolom yang tepat.
 */
const scheduleWriteOrThrow = (program: ScheduleSource, input: WriteInput): ScheduleWrite => {
  const planned = planScheduleWrite({
    current: scheduleColumns(program),
    mode: input.scheduleMode,
    startDate: input.startDate,
    endDate: input.endDate,
    dateLabel: input.dateLabel,
  });
  if (!planned.ok)
    throw new ApiError('VALIDATION_ERROR', 'Jadwal Program Kerja tidak valid.', 400, planned.fields);
  return planned.data;
};

/** Salin hanya kunci jadwal yang benar-benar direncanakan (undefined = tetap). */
const applySchedule = <T extends Record<string, unknown>>(data: T, schedule: ScheduleWrite): T => {
  for (const [key, value] of Object.entries(schedule)) {
    if (value === undefined) continue;
    (data as Record<string, unknown>)[key] = value;
  }
  return data;
};

/**
 * Scope penulisan.
 *
 * Sekretaris: selalu dari penugasan akun. Admin Global: boleh menyebut scope
 * eksplisit, tetapi tetap harus menunjuk Divisi yang benar-benar ada pada
 * Komisariat–"Periode itu.
 */
const resolveScope = async (req: CmsRequest, tx: Prisma.TransactionClient) => {
  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  const isAdmin = account.role === CmsRole.ADMIN_GLOBAL;
  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<
    string,
    unknown
  >;
  const commissariatId = isAdmin
    ? typeof body.commissariatId === 'string'
      ? body.commissariatId
      : (req.query.commissariatId as string | undefined)
    : assignment?.commissariatId;
  const periodId = isAdmin
    ? typeof body.periodId === 'string'
      ? body.periodId
      : (req.query.periodId as string | undefined)
    : assignment?.periodId;
  const divisionId = isAdmin
    ? typeof body.divisionId === 'string'
      ? body.divisionId
      : (req.query.divisionId as string | undefined)
    : assignment?.divisionId;
  if (!commissariatId || !periodId || !divisionId)
    throw new ApiError('VALIDATION_ERROR', 'Scope Program Kerja tidak lengkap.', 400);
  await assertPeriodMutationAccess(req.cmsSession!, { commissariatId, periodId, divisionId }, tx);
  const division = await tx.division.findFirst({ where: { id: divisionId, commissariatId, periodId } });
  if (!division) throw new ApiError('VALIDATION_ERROR', 'Scope Program Kerja tidak valid.', 400);
  return { commissariatId, periodId, divisionId, divisionName: division.name };
};

const EMPTY_SCHEDULE: ScheduleSource = {
  scheduleMode: null,
  tanggalProker: null,
  dateLabel: null,
  startDate: null,
  endDate: null,
};

/**
 * Buat draft Program Kerja.
 *
 * Semua field perencanaan OPSIONAL: draft bertahap adalah alur normal. Kolom
 * non-nullable diisi string kosong, bukan judul atau tanggal karangan, sehingga
 * "belum diisi" tetap terbaca jujur di seluruh permukaan.
 */
export const createProgram = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const input = readWriteInput(req.body);
      const target = await resolveScope(req, tx);
      const base: Record<string, unknown> = {
        programKe: 1,
        commissariatId: target.commissariatId,
        periodId: target.periodId,
        divisionId: target.divisionId,
        /*
         * `divisi` adalah kolom tampilan warisan. Nilainya diambil dari master
         * Divisi, bukan dari pilihan klien.
         */
        divisi: target.divisionName,
        namaProker: input.title ?? '',
        deskripsiProker: input.description ?? '',
        formatPelaksanaan: input.format ?? '',
        objectives: input.objectives ?? [],
        kpiTukTarget: input.kpiTukTarget ?? null,
        dampak: input.dampak ?? null,
        evaluasi: input.evaluasi ?? null,
        status: 'PLANNED',
        executionStatus: ExecutionStatus.PLANNED,
        publicationStatus: PublicationStatus.DRAFT,
        authorAccountId: req.cmsSession!.cmsAccountId,
      };
      applySchedule(base, scheduleWriteOrThrow(EMPTY_SCHEDULE, input));
      return tx.programKerja.create({
        data: base as unknown as Prisma.ProgramKerjaUncheckedCreateInput,
      });
    })
    .then((result) => sendSuccess(res, result));

/**
 * Simpan perubahan draft/hasil penolakan.
 *
 * PATCH bersifat NON-DESTRUKTIF: field yang tidak dikirim dipertahankan apa
 * adanya, sehingga payload baru yang lebih pendek tidak pernah menghapus konten
 * lama (termasuk teks dan nomor jadwal warisan).
 *
 * `publicationStatus` tidak pernah dinaikkan di sini. Satu-satunya perubahan
 * status adalah REJECTED →' DRAFT, yang memang berarti "kembali disunting".
 */
export const updateProgram = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
      if (!['DRAFT', 'REJECTED'].includes(program.publicationStatus))
        throw new ApiError('CONFLICT', 'Program Kerja terbit memerlukan revisi, bukan sunting langsung.', 409);
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );

      const input = readWriteInput(req.body);
      const data = planTextWrite(input);
      applySchedule(data, scheduleWriteOrThrow(program, input));
      /*
       * Catatan penolakan dibersihkan saat kembali ke DRAFT supaya tidak
       * tampil sebagai catatan yang masih berlaku. Status pelaksanaan TIDAK
       * disentuh: menyimpan draft tidak menandai kegiatan selesai.
       */
      return tx.programKerja.update({
        where: { id: program.id },
        data: {
          ...data,
          ...(program.publicationStatus === 'REJECTED'
            ? { publicationStatus: PublicationStatus.DRAFT, rejectionReason: null }
            : {}),
        },
      });
    })
    .then((result) => sendSuccess(res, result));

/**
 * Pratinjau TANPA menyimpan.
 *
 * Dipakai formulir untuk memeriksa bentuk publik sebelum menyimpan. Hasilnya
 * memakai kontrak jadwal yang sama dengan proyeksi publik dan CMS, sehingga
 * label yang dilihat di sini identik dengan hasil terbit.
 */
export const previewProgram = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const input = readWriteInput(req.body);
      const target = await resolveScope(req, tx);
      /*
       * Pratinjau boleh menyertakan id program yang sedang disunting supaya
       * field yang tidak dikirim mewarisi nilai tersimpan; program baru cukup
       * mengirim field yang sudah diisi.
       */
      const existing =
        typeof req.params.id === 'string' && req.params.id
          ? await tx.programKerja.findUnique({ where: { id: req.params.id } })
          : null;
      if (existing) assertProgramOwner(req, existing);

      const current: ScheduleSource = existing ? scheduleColumns(existing) : EMPTY_SCHEDULE;
      const merged = applySchedule({ ...current } as Record<string, unknown>, scheduleWriteOrThrow(current, input));
      const mode = inferScheduleMode({
        scheduleMode: (merged.scheduleMode as string | null) ?? null,
        tanggalProker: (merged.tanggalProker as Date | null) ?? null,
        dateLabel: (merged.dateLabel as string | null) ?? null,
        startDate: (merged.startDate as Date | null) ?? null,
        endDate: (merged.endDate as Date | null) ?? null,
      });
      return {
        title: input.title ?? existing?.namaProker ?? '',
        description: input.description ?? existing?.deskripsiProker ?? '',
        objectives:
          input.objectives ??
          (Array.isArray(existing?.objectives) ? (existing?.objectives as string[]) : []),
        format: input.format ?? existing?.formatPelaksanaan ?? '',
        kpiTukTarget: input.kpiTukTarget ?? existing?.kpiTukTarget ?? null,
        dampak: input.dampak ?? existing?.dampak ?? null,
        evaluasi: input.evaluasi ?? existing?.evaluasi ?? null,
        divisi: existing?.divisi ?? target.divisionName,
        scheduleMode: mode,
        startDate: toCalendarDate((merged.startDate as Date | null) ?? null),
        endDate: toCalendarDate((merged.endDate as Date | null) ?? null),
        dateLabel: (merged.dateLabel as string | null) ?? null,
        isPreview: true as const,
      };
    })
    .then((result) => sendSuccess(res, result));

/*
 * ---------------------------------------------------------------------------
 * Revisi Program Kerja terbit (T09 menyiapkan kontraknya, T12 / #126 melengkapi
 * siklus pengajuan, perbandingan, keputusan, dan PENERBITAN SATU TRANSAKSI).
 *
 * Aturan yang dipegang di seluruh bagian ini:
 *
 * 1. SATU SISTEM REVISI. Tabel `ProgramKerjaRevision` yang sudah ada dipakai apa
 *    adanya; tidak ada model atau alur persetujuan kedua.
 * 2. VERSI TERBIT TIDAK BERUBAH SELAMA REVIEW. Selama revisi belum diterbitkan,
 *    tidak ada satu pun kolom `ProgramKerja`, baris media cakupan program, atau
 *    baris dokumen `LIVE` yang disentuh. Permukaan publik karena itu tetap
 *    menyajikan versi yang sedang tayang, byte demi byte.
 * 3. PENERBITAN = SATU KEPUTUSAN. Isi, galeri, dan dokumen dipromosikan di dalam
 *    SATU transaksi yang sama dengan gerbang Periode T02; kegagalan di langkah
 *    mana pun membatalkan seluruhnya.
 * 4. VERSI LAMA DIPERTAHANKAN. Versi yang digantikan menjadi baris revisi
 *    `ARCHIVED` tersendiri yang memuat teks, jadwal, galeri, cover, dan rujukan
 *    dokumennya - tetap terbaca sebagai riwayat, tidak pernah ditimpa.
 * 5. SATU REVISI AKTIF. Klaimnya ditegakkan indeks unik `activeClaimKey`, bukan
 *    pemeriksaan awal yang dapat dilewati dua permintaan bersamaan.
 * ---------------------------------------------------------------------------
 */

/**
 * Snapshot teks revisi = isi TERBIT saat ini.
 *
 * Ini yang membuat T12 aman: kolom teks kaya pada baris revisi selalu terisi
 * nilai terbit, bukan null, sehingga "belum disentuh" tidak pernah berarti
 * "kosongkan Dampak/Evaluasi yang sudah tayang".
 */
const revisionTextSnapshot = (program: {
  namaProker: string;
  deskripsiProker: string;
  objectives: Prisma.JsonValue | null;
  formatPelaksanaan: string;
  kpiTukTarget: string | null;
  dampak: string | null;
  evaluasi: string | null;
}) => ({
  title: program.namaProker,
  description: program.deskripsiProker,
  objectives: Array.isArray(program.objectives)
    ? (program.objectives as Prisma.JsonArray).filter(
        (item): item is string => typeof item === 'string',
      )
    : [],
  format: program.formatPelaksanaan,
  kpiTukTarget: program.kpiTukTarget,
  dampak: program.dampak,
  evaluasi: program.evaluasi,
});

/** Cakupan program yang dipakai gerbang Periode T02 pada jalur revisi. */
const programPeriodScope = (program: {
  commissariatId: string;
  periodId: string | null;
  divisionId: string | null;
}) => ({
  commissariatId: program.commissariatId,
  periodId: program.periodId ?? undefined,
  divisionId: program.divisionId ?? undefined,
});

/** Revisi aktif (DRAFT/SUBMITTED/APPROVED, belum dibatalkan) sebuah program. */
export const loadActiveProgramRevisions = async (
  tx: Prisma.TransactionClient,
  programKerjaId: string,
) => {
  const rows = await tx.programKerjaRevision.findMany({
    where: {
      programKerjaId,
      cancelledAt: null,
      publicationStatus: { in: [...ACTIVE_PROGRAM_REVISION_STATUSES] },
    },
    select: {
      id: true,
      publicationStatus: true,
      updatedAt: true,
      rejectionReason: true,
    },
    orderBy: { updatedAt: 'desc' },
  });
  const typed = rows as unknown as Array<{
    id: string;
    publicationStatus: string;
    updatedAt: Date;
    rejectionReason: string | null;
  }>;
  /*
   * "Milik akun ini" TIDAK dibedakan di sini. Pemilik sah sebuah revisi adalah
   * pemilik PROGRAM-nya - aturan yang sudah ditegakkan `assertProgramOwner` -
   * dan tiket ini hanya mengizinkan SATU revisi aktif per program. Membuat
   * kolom penulis tersendiri pada baris revisi karena itu berarti menambah
   * keadaan yang dapat berbeda dari pemilik program, tanpa ada kasus yang
   * membutuhkannya.
   */
  return { rows: typed, count: typed.length };
};

/**
 * Kepemilikan + lifecycle + klaim "satu revisi aktif", di dalam `tx`.
 *
 * Dipakai jalur BUAT dan jalur SUBMIT. Kepemilikan diperiksa lebih dulu supaya
 * sekretaris berikutnya menerima pesan wewenang, bukan pesan tentang pekerjaan
 * orang lain di program yang sama.
 */
const assertRevisionCreationAccess = async (
  req: CmsRequest,
  tx: Prisma.TransactionClient,
  program: {
    id: string;
    publicationStatus: string;
    authorAccountId: string | null;
    commissariatId: string;
    periodId: string | null;
    divisionId: string | null;
  },
  options: { requirePublished?: boolean } = {},
) => {
  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  const isAdmin = account.role === CmsRole.ADMIN_GLOBAL;

  if (!isAdmin && !program.authorAccountId)
    throw new ApiError(
      'FORBIDDEN',
      'Program kerja lama tanpa pemilik akun tidak dapat direvisi.',
      403,
    );

  const period = await assertPeriodMutationAccess(
    req.cmsSession!,
    programPeriodScope(program),
    tx,
  );

  const active = await loadActiveProgramRevisions(tx, program.id);
  const eligibility = canCreateProgramRevision({
    programPublicationStatus: program.publicationStatus,
    authorAccountId: program.authorAccountId,
    actorAccountId: account.id,
    actorRole: account.role,
    actorCommissariatId: assignment?.commissariatId ?? null,
    actorPeriodId: assignment?.periodId ?? null,
    actorDivisionId: assignment?.divisionId ?? null,
    programCommissariatId: program.commissariatId,
    programPeriodId: program.periodId,
    programDivisionId: program.divisionId,
    periodLifecycleStatus: period.lifecycleStatus,
    activeRevisionCount: active.count,
    ownActiveRevisionCount: active.count,
  });
  if (!eligibility.ok)
    throw new ApiError(eligibility.code, eligibility.message, eligibility.status);
  if (options.requirePublished && program.publicationStatus !== 'PUBLISHED')
    throw new ApiError(
      'CONFLICT',
      'Revisi hanya berlaku untuk Program Kerja yang sudah terbit.',
      409,
    );
  /*
   * Scope dikembalikan APA ADANYA dari nilai yang sudah diverifikasi gerbang
   * T02, supaya audit dan tulisan berikutnya tidak pernah memakai salinan
   * scope yang dibaca sebelum lock - yang bisa saja sudah berubah.
   */
  return {
    active,
    isAdmin,
    commissariatId: program.commissariatId,
    periodId: program.periodId,
    divisionId: program.divisionId,
  };
};

/**
 * Buat revisi baru dari versi terbit.
 *
 * Revisi dimulai sebagai SALINAN versi terbit, sehingga pengaju melihat titik
 * awal yang nyata dan dapat menyunting satu bagian tanpa mengetik ulang
 * seluruhnya. Salinan itu juga yang membuat "belum disentuh" tidak pernah
 * berarti "kosongkan".
 */
export const createProgramRevision = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

      assertProgramOwner(req, program);
      /*
       * KEPEMILIKAN DIPERIKSA SEBELUM SEGALA SESUATU. Kalau pemeriksaan ini
       * dipindah ke bawah - mis. setelah baris revisi dibaca - maka
       * pemeriksaannya tidak lagi memakai POIN YANG SAMA dengan yang dijaga:
       * program dapat berubah pemiliknya di antara dua pembacaan, dan revisi
       * akan ditulis untuk program yang bukan lagi milik akun ini.
       */
      const ownership = await assertRevisionCreationAccess(req, tx, program);
      /* Cakupan periode yang SUDAH diverifikasi, dipakai untuk audit di bawah. */
      const verifiedPeriodId = ownership.periodId;
      const verifiedCommissariatId = ownership.commissariatId;
      const verifiedDivisionId = ownership.divisionId;
      /*
       * Kunci baris program diambil SESUDAH gerbang Periode dan SEBELUM klaim
       * ditulis, sehingga dua permintaan pembuatan revisi yang bersamaan
       * berbaris rapi: yang kedua melihat klaim milik yang pertama dan menerima
       * 409, bukan membuat baris kedua. Urutan kunci selalu Periode lalu
       * Program, sama dengan jalur galeri T10, sehingga tidak ada dua mutasi
       * yang saling mengunci terbalik.
       */
      await lockProgramForMediaMutation(tx, program.id);
      await releaseStaleRevisionClaims(tx, program.id);
      const active = await loadActiveProgramRevisions(tx, program.id);
      if (active.count > 0)
        throw new ApiError(
          'CONFLICT',
          'Masih ada revisi aktif untuk Program Kerja ini. Selesaikan revisi itu sebelum membuat yang baru.',
          409,
        );

      const input = readWriteInput(req.body ?? {});
      const snapshot = revisionTextSnapshot(program);
      const data: Record<string, unknown> = {
        programKerjaId: program.id,
        namaProker: input.title ?? snapshot.title,
        // Divisi tetap milik identitas program, bukan pilihan baru.
        divisi: program.divisi,
        deskripsiProker: input.description ?? snapshot.description,
        objectives: input.objectives ?? snapshot.objectives,
        formatPelaksanaan: input.format ?? snapshot.format,
        kpiTukTarget: input.kpiTukTarget ?? snapshot.kpiTukTarget,
        dampak: input.dampak ?? snapshot.dampak,
        evaluasi: input.evaluasi ?? snapshot.evaluasi,
        publicationStatus: PublicationStatus.DRAFT,
        /*
         * Klaim aktif ditulis pada baris BARU. Indeks uniknya yang memutuskan
         * siapa yang menang bila dua permintaan lolos pemeriksaan di atas.
         */
        activeClaimKey: programRevisionClaimKey(program.id),
      };
      // A new revision inherits the published schedule when the caller did
      // not edit it; omitting the schedule must not create an incomplete row.
      applySchedule(data, programRevisionScheduleMerge({
        current: null,
        planned: scheduleWriteOrThrow(program, input),
        inheritFrom: program,
      }));
      const created = await tx.programKerjaRevision.create({
        data: data as unknown as Prisma.ProgramKerjaRevisionUncheckedCreateInput,
        select: {
          id: true,
          programKerjaId: true,
          publicationStatus: true,
          activeClaimKey: true,
        },
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: 'PROGRAM_REVISION_CREATED',
          entity: 'PROGRAM_REVISION',
          entityId: created.id,
          oldStatus: program.publicationStatus,
          newStatus: PublicationStatus.DRAFT,
          commissariatId: verifiedCommissariatId,
          periodId: verifiedPeriodId,
          divisionId: verifiedDivisionId,
          metadata: { programKerjaId: program.id },
        },
      });
      return created;
    })
    .then((result) => sendSuccess(res, result));

/**
 * Buat atau perbarui REVISI di dalam transaksi PEMANGGIL.
 *
 * Diekspor untuk koreksi Admin pada periode tertutup (T14 / #128). Koreksi
 * Program Kerja WAJIB lewat jalur revisi — bukan jalur tulis kedua — supaya
 * isi, galeri/cover, dan dokumen privat tetap dipromosikan oleh satu pipeline
 * yang sama saat koreksi diterapkan. Tanpa seam ini, pemanggil terpaksa meniru
 * logika pembuatan revisi, dan salinan itulah yang cepat atau lambat menyimpang
 * dari jalur aslinya.
 *
 * Perbedaan penting dari handler HTTP di atas: koreksi hanya sah pada Periode
 * TERTUTUP, sehingga gerbang `assertPeriodMutationAccess` (yang menolak periode
 * tertutup) TIDAK dipanggil di sini. Pemanggil bertanggung jawab mengunci baris
 * Periode dan memastikan statusnya masih `CLOSED` — itulah satu-satunya
 * penggantinya, dan pemanggil juga sudah memverifikasi peran Admin Global.
 */
export const saveProgramRevisionForCorrectionTx = async (
  tx: Prisma.TransactionClient,
  session: CmsSession,
  input: {
    programKerjaId: string;
    /** Revisi yang sudah dibuat koreksi sebelumnya; `null` = buat baru. */
    existingRevisionId: string | null;
    after: Record<string, unknown>;
  },
): Promise<string> => {
  const program = await tx.programKerja.findUnique({
    where: { id: input.programKerjaId },
  });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

  const asText = (value: unknown, fallback: string): string =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
  const snapshot = revisionTextSnapshot(program);

  const content = {
    namaProker: asText(input.after.title, snapshot.title),
    deskripsiProker: asText(input.after.description, snapshot.description),
    objectives: Array.isArray(input.after.objectives)
      ? (input.after.objectives as string[])
      : (snapshot.objectives as string[]),
    formatPelaksanaan: asText(input.after.format, snapshot.format),
    kpiTukTarget:
      typeof input.after.kpiTukTarget === 'string' ? input.after.kpiTukTarget : snapshot.kpiTukTarget,
    dampak: typeof input.after.dampak === 'string' ? input.after.dampak : snapshot.dampak,
    evaluasi: typeof input.after.evaluasi === 'string' ? input.after.evaluasi : snapshot.evaluasi,
    scheduleMode:
      typeof input.after.scheduleMode === 'string' ? input.after.scheduleMode : program.scheduleMode,
    dateLabel:
      input.after.dateLabel === null
        ? null
        : typeof input.after.dateLabel === 'string'
          ? input.after.dateLabel
          : program.dateLabel,
    startDate:
      typeof input.after.startDate === 'string' && input.after.startDate
        ? new Date(`${input.after.startDate}T00:00:00.000Z`)
        : program.startDate,
    endDate:
      typeof input.after.endDate === 'string' && input.after.endDate
        ? new Date(`${input.after.endDate}T00:00:00.000Z`)
        : program.endDate,
  };

  /*
   * Kunci baris program diambil SEBELUM klaim ditulis, dengan urutan yang sama
   * seperti jalur revisi biasa (Periode sudah dikunci pemanggil, lalu Program).
   */
  await lockProgramForMediaMutation(tx, program.id);

  if (input.existingRevisionId) {
    const existing = await tx.programKerjaRevision.findUnique({
      where: { id: input.existingRevisionId },
    });
    if (existing && existing.programKerjaId === program.id && !existing.cancelledAt) {
      if (!canEditProgramRevisionContent(existing.publicationStatus))
        throw new ApiError(
          'CONFLICT',
          `Revisi koreksi berstatus ${existing.publicationStatus} tidak dapat disunting lagi. Terapkan atau batalkan koreksi ini lebih dulu.`,
          409,
        );
      await tx.programKerjaRevision.update({
        where: { id: existing.id },
        data: {
          ...content,
          ...(existing.publicationStatus === PublicationStatus.REJECTED
            ? { publicationStatus: PublicationStatus.DRAFT, rejectionReason: null }
            : {}),
        } as unknown as Prisma.ProgramKerjaRevisionUpdateInput,
      });
      return existing.id;
    }
  }

  await releaseStaleRevisionClaims(tx, program.id);
  const active = await loadActiveProgramRevisions(tx, program.id);
  if (active.count > 0)
    throw new ApiError(
      'CONFLICT',
      'Masih ada revisi aktif untuk Program Kerja ini. Selesaikan revisi itu sebelum membuat koreksi baru.',
      409,
    );

  const created = await tx.programKerjaRevision.create({
    data: {
      programKerjaId: program.id,
      divisi: program.divisi,
      publicationStatus: PublicationStatus.DRAFT,
      activeClaimKey: programRevisionClaimKey(program.id),
      ...content,
    } as unknown as Prisma.ProgramKerjaRevisionUncheckedCreateInput,
    select: { id: true },
  });

  await tx.auditEvent.create({
    data: {
      cmsAccountId: session.cmsAccount.id,
      action: 'PROGRAM_REVISION_CREATED',
      entity: 'PROGRAM_REVISION',
      entityId: created.id,
      oldStatus: program.publicationStatus,
      newStatus: PublicationStatus.DRAFT,
      commissariatId: program.commissariatId,
      periodId: program.periodId ?? null,
      divisionId: program.divisionId ?? null,
      metadata: { programKerjaId: program.id, via: 'ADMIN_CORRECTION' },
    },
  });

  return created.id;
};

/**
 * Ajukan REVISI (DRAFT -> SUBMITTED) di dalam transaksi PEMANGGIL.
 *
 * Diekspor untuk koreksi Admin pada periode tertutup (T14 / #128).
 *
 * Kenapa langkah ini ADA dan wajib: `saveProgramRevisionForCorrectionTx` membuat
 * revisi koreksi sebagai `DRAFT`, sedangkan promosi menuntut `PUBLISHED`, dan
 * state machine revisi hanya mengizinkan `DRAFT -> SUBMITTED` (lihat
 * `REVISION_TRANSITIONS`). Tanpa langkah antara ini setiap koreksi Program Kerja
 * berakhir `409 "Transisi revisi dari DRAFT ke PUBLISHED tidak diizinkan"` dan
 * TIDAK PERNAH dapat diterapkan — koreksinya tersangkut selamanya di `SAVED`.
 *
 * Jalur T07 (Awardee) melakukan hal yang setara lewat `submitMembershipChangesTx`
 * lalu `approveMembershipChangesTx`; ini padanannya untuk T12, memakai aturan
 * transisi yang sama persis (`decideProgramRevision`), bukan salinan aturan.
 *
 * Sama seperti seam simpan: pemanggil sudah mengunci baris Periode dan
 * memverifikasi peran Admin Global, jadi gerbang Periode T02 tidak dipanggil.
 */
export const submitProgramRevisionForCorrectionTx = async (
  tx: Prisma.TransactionClient,
  session: CmsSession,
  revisionId: string,
): Promise<void> => {
  const revision = await tx.programKerjaRevision.findUnique({
    where: { id: revisionId },
    select: {
      id: true,
      publicationStatus: true,
      cancelledAt: true,
      programKerjaId: true,
      programKerja: {
        select: { id: true, commissariatId: true, periodId: true, divisionId: true },
      },
    },
  });
  if (!revision || revision.cancelledAt)
    throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);

  const decision = decideProgramRevision({
    from: revision.publicationStatus,
    to: PublicationStatus.SUBMITTED,
    role: session.cmsAccount.role,
  });
  if (!decision.ok) throw new ApiError(decision.code, decision.message, decision.status);

  /*
   * CAS pada status yang DIHARAPKAN: dua koreksi bersamaan tidak boleh sama-sama
   * mengajukan revisi yang sama, dan revisi yang sudah berpindah status tidak
   * boleh ditimpa.
   */
  const claimed = await tx.programKerjaRevision.updateMany({
    where: {
      id: revision.id,
      cancelledAt: null,
      publicationStatus: revision.publicationStatus,
    },
    data: { publicationStatus: PublicationStatus.SUBMITTED },
  });
  if (claimed.count !== 1) {
    const current = await tx.programKerjaRevision.findUnique({
      where: { id: revision.id },
      select: { publicationStatus: true },
    });
    throw new ApiError(
      'CONFLICT',
      `Koreksi dibatalkan: revisi sudah diproses permintaan lain (status terbaru ${current?.publicationStatus ?? 'tidak tersedia'}). Muat ulang data.`,
      409,
    );
  }

  /* Audit bentuk T12, dengan penanda jalur koreksi supaya asalnya dapat dilacak. */
  await tx.auditEvent.create({
    data: {
      cmsAccountId: session.cmsAccountId,
      action: PublicationStatus.SUBMITTED,
      entity: 'PROGRAM_REVISION',
      entityId: revision.id,
      oldStatus: revision.publicationStatus,
      newStatus: PublicationStatus.SUBMITTED,
      commissariatId: revision.programKerja.commissariatId,
      periodId: revision.programKerja.periodId ?? null,
      divisionId: revision.programKerja.divisionId ?? null,
      metadata: { programKerjaId: revision.programKerjaId, via: 'ADMIN_CORRECTION' },
    },
  });
};

/**
 * Simpan draft/perbaikan revisi.
 *
 * Hanya `DRAFT` dan `REJECTED` yang dapat disunting. Revisi yang sedang ditinjau
 * (`SUBMITTED`) sengaja TIDAK dapat disunting: reviewer harus menilai isi yang
 * tidak berubah di bawah tangannya. Pengaju menunggu keputusan atau ditolak
 * lebih dulu, dan setelah perbaikan ia mengajukan ulang lewat baris yang SAMA -
 * histori penolakannya tidak pernah dihapus.
 */
export const updateProgramRevision = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const revision = await tx.programKerjaRevision.findUnique({
        where: { id: req.params.revisionId },
        include: { programKerja: true },
      });
      if (!revision || req.params.id !== revision.programKerjaId || revision.cancelledAt)
        throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);
      assertProgramOwner(req, revision.programKerja);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        programPeriodScope(revision.programKerja),
        tx,
      );
      if (!canEditProgramRevisionContent(revision.publicationStatus))
        throw new ApiError(
          'CONFLICT',
          `Revisi berstatus ${revision.publicationStatus} tidak dapat disunting lagi. Tunggu keputusan reviewer, lalu ajukan revisi baru bila masih perlu perubahan.`,
          409,
        );

      const input = readWriteInput(req.body ?? {});
      const data = planTextWrite(input);
      // Repair schedule-less rows from earlier versions without retyping;
      // an existing revision schedule remains authoritative.
      applySchedule(data, programRevisionScheduleMerge({
        current: revision,
        planned: scheduleWriteOrThrow(revision, input),
        inheritFrom: revision.programKerja,
      }));
      const updated = await tx.programKerjaRevision.update({
        where: { id: revision.id },
        data: {
          ...data,
          ...(revision.publicationStatus === 'REJECTED'
            ? { publicationStatus: PublicationStatus.DRAFT, rejectionReason: null }
            : {}),
        } as unknown as Prisma.ProgramKerjaRevisionUpdateInput,
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: 'PROGRAM_REVISION_SAVED',
          entity: 'PROGRAM_REVISION',
          entityId: revision.id,
          oldStatus: revision.publicationStatus,
          newStatus: updated.publicationStatus,
          commissariatId: revision.programKerja.commissariatId,
          periodId: revision.programKerja.periodId ?? null,
          divisionId: revision.programKerja.divisionId ?? null,
          metadata: { programKerjaId: revision.programKerjaId },
        },
      });
      return updated;
    })
    .then((result) => sendSuccess(res, result));

/**
 * Pratinjau revisi sebagai VERSI USULAN.
 *
 * Bentuknya sengaja sama dengan pratinjau program (judul, deskripsi, tujuan,
 * jadwal) supaya permukaan CMS dapat merender usulan memakai presentasi yang
 * sama dengan versi terbit. Yang membedakannya hanya penanda `isPreview` dan
 * `isProposal`, sehingga tidak ada klien yang dapat menyajikannya sebagai
 * "sudah terbit".
 */
export const previewProgramRevision = async (req: CmsRequest, res: Response) => {
  const revision = await prisma.programKerjaRevision.findUnique({
    where: { id: req.params.revisionId },
    include: { programKerja: true },
  });
  if (!revision) throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);
  if (req.params.id !== revision.programKerjaId)
    throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);
  assertProgramOwner(req, revision.programKerja);
  return sendSuccess(res, {
    title: revision.namaProker,
    description: revision.deskripsiProker,
    objectives: Array.isArray(revision.objectives) ? revision.objectives : [],
    format: revision.formatPelaksanaan,
    kpiTukTarget: revision.kpiTukTarget,
    dampak: revision.dampak,
    evaluasi: revision.evaluasi,
    divisi: revision.divisi,
    scheduleMode: inferScheduleMode(revision),
    startDate: toCalendarDate(revision.startDate),
    endDate: toCalendarDate(revision.endDate),
    dateLabel: revision.dateLabel,
    dateIso: toCalendarDate(revision.tanggalProker),
    isPreview: true,
    isProposal: true,
    revisionId: revision.id,
    publicationStatus: revision.publicationStatus,
  });
};

/*
 * ---------------------------------------------------------------------------
 * Keputusan review + PENERBITAN SATU TRANSAKSI.
 * ---------------------------------------------------------------------------
 */

/**
 * Terbitkan revisi: SATU transaksi yang mempromosikan isi, galeri, dan dokumen.
 *
 * Urutannya persis `PROGRAM_REVISION_PROMOTION_STEPS`, dan urutan itu bukan
 * selera:
 *
 *   1. gerbang T02 (peran + scope + Periode terbuka + kunci baris Periode);
 *   2. kunci baris program, lalu CAS pada baris revisi - inilah yang membuat
 *      klik ganda dan dua admin bersamaan menghasilkan SATU penerbitan, bukan
 *      dua; yang kalah menerima 409 berisi keadaan terbaru;
 *   3. isi + jadwal program ditulis dari nilai revisi (tanpa `COALESCE`, karena
 *      kolom revisi sudah memuat snapshot saat pembuatan);
 *   4. galeri: baris media revisi DIPINDAH ke cakupan program, dan berkasnya
 *      dipindahkan privat ke publik;
 *   5. dokumen: pipeline T11, usulan naik `LIVE`, dokumen lama turun
 *      `SUPERSEDED` dan tetap dapat diunduh;
 *   6. versi lama disimpan sebagai baris revisi `ARCHIVED` tersendiri;
 *   7. baris revisi menjadi `PUBLISHED` dan klaim aktifnya dilepas;
 *   8. audit - tanpa isi dokumen dan tanpa kunci storage.
 *
 * SEMUA langkah memakai `tx` yang sama. Kegagalan di langkah mana pun
 * membatalkan seluruhnya, sehingga permukaan publik dan galeri/dokumen yang
 * tayang tetap persis seperti sebelum permintaan.
 */
/**
 * Promosi atomik satu revisi menjadi versi terbit.
 *
 * `periodGuard` menentukan siapa yang sudah memegang urusan Periode:
 *
 *  - `'enforce'` (bawaan, dipakai jalur review biasa): fungsi ini memanggil
 *    `assertPeriodMutationAccess`, yang mengunci baris Periode dan MENOLAK
 *    periode tertutup. Ini yang benar untuk penerbitan revisi biasa.
 *  - `'caller-locked'` (dipakai koreksi Admin T14): pemanggil SUDAH mengunci
 *    baris Periode dan memastikan statusnya `CLOSED`. Koreksi memang hanya sah
 *    pada periode tertutup, jadi memanggil guard T02 di sini akan menolak
 *    setiap koreksi.
 *
 * Mode ini eksplisit dan bukan boolean agar pemanggil baru tidak dapat
 * "melewatkan" gerbang Periode tanpa menyadarinya: melewatkannya menuntut
 * penulisan `'caller-locked'`, yang sekaligus menjadi pernyataan bahwa
 * pemanggil sudah mengunci Periode sendiri.
 */
export const publishProgramRevision = async (
  tx: Prisma.TransactionClient,
  session: CmsSession,
  revisionId: string,
  programId: string,
  options: { periodGuard?: 'enforce' | 'caller-locked' } = {},
) => {
  const program = await tx.programKerja.findUnique({ where: { id: programId } });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

  /* (1) Gerbang Periode T02 - kunci baris Periode diambil di sini. */
  if ((options.periodGuard ?? 'enforce') === 'enforce')
    await assertPeriodMutationAccess(session, programPeriodScope(program), tx);

  /* (2) Kunci baris program: urutannya selalu Periode lalu Program. */
  await lockProgramForMediaMutation(tx, program.id);

  const revision = await tx.programKerjaRevision.findUnique({ where: { id: revisionId } });
  if (!revision || revision.programKerjaId !== program.id || revision.cancelledAt)
    throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);

  /*
   * Hanya Admin Global yang menerbitkan. Diperiksa SEBELUM keadaan apa pun,
   * supaya pengaju yang mencoba menerbitkan menerima pesan wewenang, bukan
   * pesan tentang status.
   */
  if (session.cmsAccount.role !== CmsRole.ADMIN_GLOBAL)
    throw new ApiError(
      'FORBIDDEN',
      'Hanya Admin Global yang dapat menyetujui, menerbitkan, atau menolak revisi.',
      403,
    );

  if (program.publicationStatus !== 'PUBLISHED')
    throw new ApiError(
      'CONFLICT',
      `Program Kerja tidak lagi berstatus terbit (status terbaru ${program.publicationStatus}). Muat ulang data sebelum memutuskan.`,
      409,
    );

  const decision = decideProgramRevision({
    from: revision.publicationStatus,
    to: 'PUBLISHED',
    role: session.cmsAccount.role,
  });
  if (!decision.ok) throw new ApiError(decision.code, decision.message, decision.status);

  const outcome = await promoteProgramRevision(tx, {
    programKerjaId: program.id,
    revisionId: revision.id,
    program,
    revision: revision as unknown as ProgramRevisionRow,
    artifacts: PROGRAM_ARTIFACT_PROMOTION_SEAM,
    now: new Date(),
  });

  /*
   * Audit: METADATA saja. Tidak ada isi teks, tidak ada nama berkas, dan tidak
   * ada kunci storage - audit harus dapat diperiksa tanpa menjadi salinan data.
   */
  await tx.auditEvent.create({
    data: {
      cmsAccountId: session.cmsAccount.id,
      action: 'PROGRAM_REVISION_PUBLISHED',
      entity: 'PROGRAM_REVISION',
      entityId: revision.id,
      oldStatus: revision.publicationStatus,
      newStatus: 'PUBLISHED',
      commissariatId: program.commissariatId,
      periodId: program.periodId ?? null,
      divisionId: program.divisionId ?? null,
      metadata: {
        programKerjaId: program.id,
        archivedRevisionId: outcome.archivedRevisionId,
        promotedMedia: outcome.promotedMediaIds.length,
        retainedMedia: outcome.retainedMediaIds.length,
        promotedArtifacts: outcome.promotedArtifactIds.length,
        supersededArtifacts: outcome.supersededArtifactIds.length,
      },
    },
  });

  return outcome;
};

/**
 * Bentuk kelengkapan dari VERSI USULAN (baris revisi).
 *
 * `assertSubmittable` membaca nama kolom Program Kerja (`namaProker`,
 * `deskripsiProker`, `formatPelaksanaan`). Revisi memakai nama yang SAMA, jadi
 * pemetaannya hanya meneruskan field —" tetapi dilakukan lewat satu fungsi
 * eksplisit supaya perbedaan bentuk di masa depan tidak diam-diam membuat
 * pengajuan revisi selalu ditolak "belum lengkap". Bacaan diambil dari baris
 * revisi, bukan dari Program Kerja terbit, karena yang diajukan adalah isi
 * usulan.
 */
const programRevisionSubmissionContent = (revision: {
  namaProker: string;
  deskripsiProker: string;
  formatPelaksanaan: string;
  kpiTukTarget: string | null;
  scheduleMode: string | null;
  tanggalProker: Date | null;
  dateLabel: string | null;
  startDate: Date | null;
  endDate: Date | null;
}) => ({
  namaProker: revision.namaProker,
  deskripsiProker: revision.deskripsiProker,
  formatPelaksanaan: revision.formatPelaksanaan,
  kpiTukTarget: revision.kpiTukTarget,
  scheduleMode: revision.scheduleMode,
  tanggalProker: revision.tanggalProker,
  dateLabel: revision.dateLabel,
  startDate: revision.startDate,
  endDate: revision.endDate,
});

/**
 * Keputusan review revisi.
 *
 * `APPROVED` hanya menandai persetujuan (langkah antara yang tetap dijaga untuk
 * kompatibilitas), sedangkan `PUBLISHED` menjalankan SELURUH promosi atomik.
 * `REJECTED` wajib beralasan dan TIDAK menyentuh apa pun pada versi terbit:
 * hanya status baris revisi dan klaim aktifnya yang berubah, sehingga media dan
 * dokumen yang sudah ditahan tetap ada dan dapat dipakai revisi berikutnya.
 * Berkasnya tidak pernah dihapus di sini.
 */
export const transitionProgramRevision = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const revision = await tx.programKerjaRevision.findUnique({
        where: { id: req.params.revisionId },
        include: { programKerja: true },
      });
      if (!revision || req.params.id !== revision.programKerjaId || revision.cancelledAt)
        throw new ApiError('NOT_FOUND', 'Program revision not found.', 404);
      assertProgramOwner(req, revision.programKerja);

      /*
       * Gerbang lifecycle WAJIB dipanggil di sini: mengajukan atau memutuskan
       * revisi adalah mutasi period-bound, dan tanpa panggilan ini periode yang
       * sudah ditutup masih dapat menerima revisi baru. Scope diambil dari
       * Program Kerja induknya, bukan dari klien.
       */
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: revision.programKerja.commissariatId,
          periodId: revision.programKerja.periodId ?? undefined,
          divisionId: revision.programKerja.divisionId ?? undefined,
        },
        tx,
      );

      const to = req.body.status as string;
      if (!isProgramRevisionStatus(to))
        throw new ApiError('VALIDATION_ERROR', 'Invalid publication status.', 400);
      const rejectionReason =
        typeof req.body.rejectionReason === 'string' ? req.body.rejectionReason : null;

      const decision = decideProgramRevision({
        from: revision.publicationStatus,
        to,
        role: req.cmsSession!.cmsAccount.role,
        rejectionReason,
      });
      if (!decision.ok) throw new ApiError(decision.code, decision.message, decision.status);

      /*
       * Kelengkapan diperiksa SEBELUM revisi diajukan, dan dibaca dari VERSI
       * USULAN —" bukan dari baris Program Kerja terbit. Memakai baris terbit
       * akan memeriksa konten yang justru sedang digantikan; memakai bentuk
       * revisi apa adanya akan pecah karena nama kolomnya berbeda
       * (`deskripsiProker` vs `description`), sehingga jadwal yang sudah
       * lengkap pun ditolak "belum lengkap".
       */
      if (to === PublicationStatus.SUBMITTED)
        assertSubmittable(programRevisionSubmissionContent(revision));

      if (to === PublicationStatus.PUBLISHED) {
        const outcome = await publishProgramRevision(
          tx,
          req.cmsSession!,
          revision.id,
          revision.programKerjaId,
        );
        const row = await tx.programKerjaRevision.findUnique({ where: { id: revision.id } });
        return {
          ...(row as unknown as Record<string, unknown>),
          promotion: {
            archivedRevisionId: outcome.archivedRevisionId,
            galleryCount: outcome.gallery.length,
            cover: outcome.cover,
          },
        };
      }

      const claim = programRevisionClaimKey(revision.programKerjaId);
      /*
       * CAS pada baris revisi: `where` memuat status yang DIHARAPKAN, sehingga
       * permintaan kedua (klik ganda, dua admin, atau pengajuan bersamaan dengan
       * keputusan) membaca status yang sudah berubah dan tidak menulis apa pun.
       */
      const claimed = await tx.programKerjaRevision.updateMany({
        where: {
          id: revision.id,
          programKerjaId: revision.programKerjaId,
          cancelledAt: null,
          publicationStatus: revision.publicationStatus,
        },
        data: {
          publicationStatus: to as PublicationStatus,
          rejectionReason: to === 'REJECTED' ? rejectionReason : null,
          /*
           * Klaim aktif dilepas saat revisi berhenti menjadi pekerjaan berjalan
           * (REJECTED), sehingga pengaju dapat membuat revisi perbaikan tanpa
           * menyentuh histori penolakannya.
           */
          ...(to === 'REJECTED' ? { activeClaimKey: null } : { activeClaimKey: claim }),
        } as unknown as Prisma.ProgramKerjaRevisionUpdateManyMutationInput,
      });
      if (claimed.count !== 1) {
        const current = await tx.programKerjaRevision.findUnique({
          where: { id: revision.id },
          select: { publicationStatus: true },
        });
        throw new ApiError(
          'CONFLICT',
          `Keputusan revisi dibatalkan: revisi sudah diproses permintaan lain (status terbaru ${current?.publicationStatus ?? 'tidak tersedia'}). Muat ulang antrean.`,
          409,
        );
      }

      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: to,
          entity: 'PROGRAM_REVISION',
          entityId: revision.id,
          oldStatus: revision.publicationStatus,
          newStatus: to,
          commissariatId: revision.programKerja.commissariatId,
          periodId: revision.programKerja.periodId ?? null,
          divisionId: revision.programKerja.divisionId ?? null,
          metadata: {
            programKerjaId: revision.programKerjaId,
            /* Alasan penolakan ikut tercatat; isi konten tidak pernah. */
            ...(to === 'REJECTED' ? { reason: rejectionReason?.trim() ?? '' } : {}),
          },
        },
      });
      return tx.programKerjaRevision.findUnique({ where: { id: revision.id } });
    })
    .then((result) => sendSuccess(res, result));

/**
 * Bentuk USULAN satu revisi untuk CMS dan pratinjau.
 *
 * Dipakai bersama oleh panel revisi dan kartu review, dan sengaja memakai
 * proyeksi galeri yang SAMA dengan galeri program (`projectCmsProgramMedia`)
 * hanya dengan cakupan `revisionId`:
 *
 * - berkas yang masih ditahan diberi URL endpoint privat bersesi, sehingga
 *   operator dapat melihat gambar usulan tanpa membocorkannya ke publik;
 * - urutan dan cover usulan dihitung dari baris cakupan revisi, bukan dari
 *   `foto1..foto6` yang masih milik versi terbit.
 *
 * Bentuk field teksnya juga sama dengan pratinjau program, sehingga komponen
 * presentasi publik dapat merender usulan tanpa jalur kedua.
 */
const revisionProposalPayload = async (
  db: Prisma.TransactionClient,
  program: {
    id: string;
    namaProker: string;
    foto1: string | null;
    foto2: string | null;
    foto3: string | null;
    foto4: string | null;
    foto5: string | null;
    foto6: string | null;
    hasManagedGallery: boolean;
  },
  revision: {
    id: string;
    namaProker: string;
    divisi: string;
    deskripsiProker: string;
    formatPelaksanaan: string;
    kpiTukTarget: string | null;
    dampak: string | null;
    evaluasi: string | null;
    objectives: Prisma.JsonValue | null;
    scheduleMode: string | null;
    tanggalProker: Date | null;
    dateLabel: string | null;
    startDate: Date | null;
    endDate: Date | null;
    publicationStatus: string;
    rejectionReason: string | null;
    activeClaimKey?: string | null;
  },
) => {
  const rows = await loadProgramMediaRows(db, program.id, revision.id);
  const photos = await loadProgramLegacyPhotos(db, program.id);
  const projection = projectCmsProgramMedia({
    program,
    revisionId: revision.id,
    rows,
    photos,
  });
  return {
    revisionId: revision.id,
    publicationStatus: revision.publicationStatus,
    rejectionReason: revision.rejectionReason,
    title: revision.namaProker,
    description: revision.deskripsiProker,
    objectives: Array.isArray(revision.objectives)
      ? (revision.objectives as Prisma.JsonArray).filter(
          (item): item is string => typeof item === 'string',
        )
      : [],
    format: revision.formatPelaksanaan,
    kpiTukTarget: revision.kpiTukTarget,
    dampak: revision.dampak,
    evaluasi: revision.evaluasi,
    divisi: revision.divisi,
    scheduleMode: inferScheduleMode(revision),
    startDate: toCalendarDate(revision.startDate),
    endDate: toCalendarDate(revision.endDate),
    dateLabel: revision.dateLabel,
    dateIso: toCalendarDate(revision.tanggalProker),
    isProposal: true as const,
    ...mediaPayload(projection),
  };
};

/**
 * Keadaan revisi satu program: versi terbit, usulan berjalan, dan riwayat versi.
 *
 * Dipakai panel revisi di CMS, kartu review, dan halaman pratinjau usulan. Baca
 * tidak memerlukan Periode terbuka - histori tetap terbaca (pemisahan hak
 * baca/ubah T02) - tetapi METADATA isi hanya dikirim kepada yang sudah lolos
 * kebijakan baca program.
 *
 * Bentuk `proposal` pada setiap baris aktif sengaja LENGKAP (teks, jadwal,
 * galeri berurutan, cover, dokumen usulan). Dengan begitu pratinjau dan kartu
 * review tidak perlu memanggil endpoint tulis mana pun - pratinjau tidak boleh
 * menyimpan apa pun - dan tidak ada dua komposisi usulan yang dapat menyimpang.
 */
export const getProgramRevisionState = async (req: CmsRequest, res: Response) => {
  const program = await prisma.programKerja.findUnique({
    where: { id: req.params.id },
    include: {
      mediaAssets: {
        where: { revisionId: null },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      },
      artifacts: { select: PROGRAM_ARTIFACT_ROW_SELECT },
    },
  });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  const canReadArtifacts = canReadProgramArtifacts({
    role: account.role,
    publicationStatus: program.publicationStatus,
    programCommissariatId: program.commissariatId,
    authorAccountId: program.authorAccountId,
    actorAccountId: account.id,
    actorCommissariatId: assignment?.commissariatId ?? null,
    actorPeriodId: assignment?.periodId ?? null,
    programPeriodId: program.periodId,
    actorDivisionId: assignment?.divisionId ?? null,
    programDivisionId: program.divisionId,
  });
  /*
   * Kelayakan baca mengikuti kebijakan yang SAMA dengan daftar/detail CMS:
   * konten terbit lintas Komisariat boleh dibaca, sedangkan draft hanya
   * pemiliknya. Tanpa gerbang ini, panel revisi menjadi pintu belakang untuk
   * melihat pekerjaan scope lain.
   */
  if (!canReadArtifacts && !['APPROVED', 'PUBLISHED'].includes(program.publicationStatus))
    assertProgramOwner(req, program);

  const db = prisma as unknown as Prisma.TransactionClient;
  const activeRows = (await db.programKerjaRevision.findMany({
    where: {
      programKerjaId: program.id,
      cancelledAt: null,
      publicationStatus: { in: [...ACTIVE_PROGRAM_REVISION_STATUSES] },
    },
    orderBy: { updatedAt: 'desc' },
  })) as unknown as Array<{
    id: string;
    namaProker: string;
    divisi: string;
    deskripsiProker: string;
    formatPelaksanaan: string;
    kpiTukTarget: string | null;
    dampak: string | null;
    evaluasi: string | null;
    objectives: Prisma.JsonValue | null;
    scheduleMode: string | null;
    tanggalProker: Date | null;
    dateLabel: string | null;
    startDate: Date | null;
    endDate: Date | null;
    publicationStatus: string;
    rejectionReason: string | null;
    createdAt: Date;
    updatedAt: Date;
  }>;
  const ownerRows = (await db.programKerjaRevision.findMany({
    where: {
      programKerjaId: program.id,
      cancelledAt: null,
      publicationStatus: { in: [...OWNER_VISIBLE_PROGRAM_REVISION_STATUSES] as PublicationStatus[] },
    },
    orderBy: { updatedAt: 'desc' },
  })) as unknown as typeof activeRows;
  const historyRows = (await db.programKerjaRevision.findMany({
    where: {
      programKerjaId: program.id,
      publicationStatus: { in: ['PUBLISHED', 'ARCHIVED'] },
    },
    orderBy: [{ publishedAt: 'desc' }, { updatedAt: 'desc' }],
    select: {
      id: true,
      publicationStatus: true,
      publishedAt: true,
      archivedRevisionId: true,
      namaProker: true,
      updatedAt: true,
    },
  })) as unknown as Array<{
    id: string;
    publicationStatus: string;
    publishedAt: Date | null;
    archivedRevisionId: string | null;
    namaProker: string;
    updatedAt: Date;
  }>;

  const liveGallery = programGallerySummary(
    program.id,
    null,
    program.mediaAssets as unknown as ProgramMediaRow[],
  );
  const artifactRows = program.artifacts as unknown as ProgramArtifactRow[];
  const liveArtifactSummary = programArtifactSummary(
    artifactRows as unknown as Array<{
      kind: string;
      originalFilename: string;
      visibility: string | null;
      id: string;
    }>,
  );

  /*
   * Perbandingan DAN usulan dihitung di SERVER untuk setiap revisi aktif dan
   * untuk versi terbit terakhir, supaya panel CMS, pratinjau, dan kartu review
   * tidak pernah memakai aturan yang berbeda satu sama lain.
   */
  const proposalFor = async (revision: (typeof activeRows)[number]) => {
    const payload = await revisionProposalPayload(db, program, revision);
    const revisionGallery = {
      gallery: payload.gallery,
      cover: payload.cover,
    };
    const stagedArtifacts = artifactRows
      .filter((row) => row.revisionId === revision.id)
      .reduce<Record<string, string | null>>((accumulator, row) => {
        accumulator[row.kind] = row.originalFilename;
        return accumulator;
      }, {});
    const diff = programRevisionDiff({
      program,
      revision: revision as unknown as RevisionContentColumns,
      liveGallery: liveGallery.gallery,
      revisionGallery: revisionGallery.gallery,
      liveCover: liveGallery.cover,
      revisionCover: revisionGallery.cover,
      liveArtifacts: liveArtifactSummary,
      revisionArtifacts: { ...liveArtifactSummary, ...stagedArtifacts },
    });
    /*
     * Dokumen USULAN diproyeksikan dari baris ber-`revisionId` yang sama, jadi
     * reviewer membaca metadata dokumen yang benar-benar akan dipromosikan -
     * bukan dokumen yang sedang berlaku.
     */
    const stagedRows = artifactRows.filter((row) => row.revisionId === revision.id);
    return {
      ...payload,
      diff,
      artifactSlots: {
        proposal: projectProgramArtifactSlot(stagedRows, 'proposal'),
        lpj: projectProgramArtifactSlot(stagedRows, 'lpj'),
      },
    };
  };

  const active = [];
  for (const row of activeRows) {
    const proposal = await proposalFor(row);
    active.push({
      id: row.id,
      publicationStatus: row.publicationStatus,
      rejectionReason: row.rejectionReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      diff: proposal.diff,
      proposal,
    });
  }

  const rejected = [];
  for (const row of programRevisionOwnerReadPartition(ownerRows).rejected) {
    const proposal = await proposalFor(row);
    rejected.push({
      id: row.id,
      publicationStatus: row.publicationStatus,
      rejectionReason: row.rejectionReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      diff: proposal.diff,
      proposal,
    });
  }

  const history = [];
  for (const row of historyRows) {
    /*
     * Riwayat yang PERNAH terbit mendapat perbandingan yang sama dengan versi
     * terbit sekarang; baris `ARCHIVED` (versi lama yang disimpan) tidak
     * dihitung ulang karena isinya memang bukan usulan.
     */
    const diff =
      row.publicationStatus === 'PUBLISHED'
        ? (await proposalFor(row as unknown as (typeof activeRows)[number])).diff
        : [];
    history.push({
      id: row.id,
      publicationStatus: row.publicationStatus,
      publishedAt: row.publishedAt,
      archivedRevisionId: row.archivedRevisionId,
      namaProker: row.namaProker,
      updatedAt: row.updatedAt,
      diff,
    });
  }

  /*
   * `canManage` mengikuti aturan server yang sama dengan jalur tulis: hanya
   * pemilik (atau Admin Global) pada program TERBIT. Periode terbuka TIDAK
   * diikutkan di sini karena sifatnya sementara; jalur tulis tetap menolaknya
   * dengan pesan yang tepat.
   */
  const canManage =
    program.publicationStatus === 'PUBLISHED' &&
    (account.role === CmsRole.ADMIN_GLOBAL || program.authorAccountId === account.id);

  return sendSuccess(res, {
    programId: program.id,
    programPublicationStatus: program.publicationStatus,
    canManage,
    rejected,
    live: {
      gallery: liveGallery.gallery,
      cover: liveGallery.cover,
      artifacts: liveArtifactSummary,
    },
    active,
    history,
  });
};

/*
 * Penanda integrasi tiket hilir.
 *
 * T10 (#124) memiliki unggah/cover/galeri dan T11 (#125) dokumen privat.
 * T11 menyambung ke kontrak ProgramArtifact di atas.
 */
export const PROGRAM_MEDIA_INTEGRATION_SEAM = 'T10' as const;
export const PROGRAM_DOCUMENT_INTEGRATION_SEAM = 'T11' as const;
export type ProgramWriteIntegrationSeam =
  | typeof PROGRAM_MEDIA_INTEGRATION_SEAM
  | typeof PROGRAM_DOCUMENT_INTEGRATION_SEAM;

/*
 * ---------------------------------------------------------------------------
 * Baca & keputusan review.
 * ---------------------------------------------------------------------------
 */

/**
 * Daftar/detail CMS Program Kerja.
 *
 * Kebijakan akses (keputusan koordinator #9): lintas Komisariat hanya
 * `APPROVED`/`PUBLISHED`, sedangkan PEMILIK tetap dapat membuka draft-nya
 * sendiri. Sebelumnya detail selalu memakai `scope=all` sehingga draft milik
 * sendiri tidak ditemukan —" padahal penulisnya justru harus dapat
 * melanjutkannya; sementara daftar bersama tidak boleh diperlebar.
 */
export const listCmsPrograms = async (req: CmsRequest, res: Response) => {
  const where: Prisma.ProgramKerjaWhereInput = {};
  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  const requestedStatus = cmsPublicationStatus(req.query.status);
  if (requestedStatus) where.publicationStatus = requestedStatus;
  if (typeof req.query.periodId === 'string' && req.query.periodId)
    where.periodId = req.query.periodId;
  if (account.role !== CmsRole.ADMIN_GLOBAL) {
    if (!assignment?.commissariatId || !assignment.periodId)
      throw new ApiError('FORBIDDEN', 'No active CMS assignment.', 403);
    // `scope=all` adalah konteks BACA, bukan izin melihat draft scope lain.
    if (req.query.scope !== 'all') where.commissariatId = assignment.commissariatId;
    where.OR = [
      { publicationStatus: { in: ['APPROVED', 'PUBLISHED'] } },
      /*
       * Draft/penolakan hanya untuk PENULISNYA pada scope penugasannya:
       * kecocokan author + Komisariat + Periode + Divisi sekaligus. Ini yang
       * membuat rute detail beralih ke `scope=all` tetap aman.
       */
      {
        commissariatId: assignment.commissariatId,
        periodId: assignment.periodId,
        authorAccountId: account.id,
        ...(account.role === CmsRole.SEKRETARIS_DIVISI ? { divisionId: assignment.divisionId } : {}),
      },
    ];
  }
  /*
   * Detail CMS butuh kelengkapan setara detail publik: periode, jadwal teks,
   * galeri (foto1..foto6 + ProgramKerjaPhoto), KPI, dampak, dan evaluasi. Semua
   * field itu sudah ada di model ProgramKerja; `scope=all` karena itu mengirim
   * model penuh. `period`/`photos` diturunkan ke `periodLabel`/`gallery` supaya
   * bentuk persistence tidak bocor ke kontrak client. `storageKey` artifact
   * tetap tidak pernah dipilih.
   */
  const programs = await prisma.programKerja.findMany({
    where,
    include: {
      artifacts: {
        /*
         * T11 (#125): metadata dokumen untuk panel Proposal/LPJ. `storageKey`
         * SENGAJA tidak dipilih —" kunci storage privat tidak pernah masuk
         * daftar/detail/pratinjau. Baris `STAGED` ikut terbaca supaya operator
         * melihat usulan penggantinya, dan `visibility` dikirim apa adanya agar
         * UI tidak perlu menebak keadaannya.
         */
        select: {
          id: true,
          kind: true,
          originalFilename: true,
          mimeType: true,
          byteSize: true,
          createdAt: true,
          visibility: true,
          revisionId: true,
        },
        orderBy: { createdAt: 'asc' },
      },
      commissariat: { select: { name: true, slug: true } },
      period: { select: { id: true, label: true, lifecycleStatus: true } },
      photos: { select: { filePath: true }, orderBy: { createdAt: 'asc' } },
      /*
       * T10 (#124): galeri KELOLAAN baris program (bukan galeri revisi yang
       * ditahan). Daftar CMS memakainya untuk memproyeksikan galeri+cover yang
       * sama dengan yang akan dilihat publik, sehingga detail dan pratinjau
       * tidak pernah menampilkan urutan atau cover yang berbeda.
       */
      mediaAssets: { where: { revisionId: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return sendSuccess(
    res,
    programs.map(({ period, photos, mediaAssets, ...program }) => {
      /*
       * Galeri+cover diproyeksikan sekali di sini dan dipakai oleh kartu
       * pratinjau maupun panel pengelola; berkas yang masih ditahan diberi URL
       * endpoint bersesi supaya operator dapat melihatnya tanpa membocorkannya
       * ke publik.
       */
      const media = projectProgramMedia({
        programKerjaId: program.id,
        revisionId: null,
        hasManagedGallery: program.hasManagedGallery,
        legacyPhotos: legacyPhotoPaths(program),
        photos,
        mediaAssets: mediaAssets as unknown as ProgramMediaRow[],
        title: program.namaProker,
        resolveSrc: (member) =>
          member.staged
            ? member.id
              ? stagedProgramMediaUrl(program.id, member.id)
              : null
            : member.storageKey,
      });
      const canWrite =
        period?.lifecycleStatus === 'OPEN' &&
        (account.role === CmsRole.ADMIN_GLOBAL ||
          (program.authorAccountId === account.id &&
            assignment?.commissariatId === program.commissariatId &&
            assignment?.periodId === program.periodId &&
            assignment?.divisionId === program.divisionId));
      /*
       * Dokumen privat T11 (#125).
       *
       * Metadata dokumen TIDAK dikirim ke pembaca yang tidak berhak, mengikuti
       * kebijakan baca yang sama dengan baris programnya. Tanpa gerbang ini,
       * daftar lintas Komisariat menjadi pintu belakang untuk melihat nama
       * dokumen draft scope lain. Dibaca untuk semua peran yang sudah lolos
       * `where`, jadi hanya `canReadProgramArtifacts` yang memutuskan.
       */
      const artifactRows = program.artifacts as unknown as ProgramArtifactRow[];
      const canReadArtifacts = canReadProgramArtifacts({
        role: account.role,
        publicationStatus: program.publicationStatus,
        programCommissariatId: program.commissariatId,
        authorAccountId: program.authorAccountId,
        actorAccountId: account.id,
        actorCommissariatId: assignment?.commissariatId ?? null,
        actorPeriodId: assignment?.periodId ?? null,
        programPeriodId: program.periodId,
        actorDivisionId: assignment?.divisionId ?? null,
        programDivisionId: program.divisionId,
      });
      return {
        ...program,
        mediaAssets: undefined,
        artifacts: canReadArtifacts ? artifactRows.map(projectProgramArtifact) : [],
        /*
         * Bentuk SLOT dipakai panel admin: dokumen berlaku (`live`) dan usulan
         * pengganti (`staged`) ditampilkan terpisah, sehingga UI tidak pernah
         * menyamar-nyamarkan usulan sebagai dokumen yang sudah berlaku.
         */
        artifactSlots: canReadArtifacts
          ? programArtifactPayload(artifactRows)
          : { proposal: projectProgramArtifactSlot([], 'proposal'), lpj: projectProgramArtifactSlot([], 'lpj') },
        periodLifecycleStatus: period?.lifecycleStatus ?? null,
        /*
         * `canWrite` mengikuti aturan server yang sama: pemilik akun DAN periode
         * penugasan terbuka. UI memakainya supaya tidak merender formulir yang
         * pasti ditolak server.
         */
        canWrite,
        /*
         * Galeri media hanya dapat diubah pada draft/penolakan; program terbit
         * memerlukan revisi. UI memakai nilai ini untuk tidak menawarkan aksi
         * yang pasti ditolak server.
         */
        canManageMedia: canWrite && ['DRAFT', 'REJECTED'].includes(program.publicationStatus),
        periodId: period?.id ?? null,
        periodLabel: programPeriodLabel(period),
        /*
         * `gallery` tetap daftar path (tipe lama, dipakai kartu daftar), dan
         * `cover` adalah anggota galeri yang dipilih —" bukan berkas ketujuh.
         */
        gallery: media.gallery,
        cover: media.cover,
        documentation: media.documentation,
        mediaImages: media.members,
        hasManagedGallery: program.hasManagedGallery,
      };
    }),
  );
};

/*
 * Klaim transisi Program Kerja.
 *
 * `where` memuat status yang diharapkan, sehingga dua admin yang menyetujui
 * bersamaan atau satu klik ganda tidak bisa sama-sama menang: klaim kedua
 * membaca status yang sudah berubah dan menghasilkan count 0. Diekspor agar
 * kontraknya bisa diuji tanpa database (program-approval-concurrency).
 */
export const buildProgramStatusClaim = (input: {
  programId: string;
  expectedStatus: PublicationStatus;
  nextStatus: PublicationStatus;
  rejectionReason?: string | null;
}) => ({
  where: { id: input.programId, publicationStatus: input.expectedStatus },
  data: {
    publicationStatus: input.nextStatus,
    rejectionReason: input.nextStatus === 'REJECTED' ? input.rejectionReason ?? null : null,
  },
});

/*
 * Konflik reviewer: status sudah bukan lagi yang dibaca controller. Dibaca
 * ulang lewat `tx` yang sama supaya pesannya menyebut keadaan terbaru, bukan
 * mengklaim sukses.
 */
const programTransitionConflict = async (
  programId: string,
  to: PublicationStatus,
  tx: Prisma.TransactionClient,
) => {
  const current = await tx.programKerja.findUnique({
    where: { id: programId },
    select: { publicationStatus: true },
  });
  const state = current ? `status terbaru ${current.publicationStatus}` : 'record sudah tidak tersedia';
  return new ApiError(
    'CONFLICT',
    `Transisi ke ${to} dibatalkan: Program Kerja sudah diproses reviewer lain (${state}). Muat ulang antrean persetujuan.`,
    409,
  );
};

/*
 * Klaim penerbitan Program Kerja dalam SATU tulisan.
 *
 * Dipakai keputusan review "Setujui & terbitkan": pengajuan SUBMITTED langsung
 * menjadi PUBLISHED, sehingga tidak ada celah di mana pengajuan tersangkut di
 * APPROVED bila tahap kedua gagal. `where` memuat status yang diharapkan, jadi
 * klik ganda / dua admin bersamaan menghasilkan count 0 (bukan penerbitan
 * ganda). APPROVED tetap diterima agar pengajuan lama yang sudah tersetujui
 * dapat diterbitkan. Diekspor agar kontraknya bisa diuji tanpa database.
 */
export const PROGRAM_PUBLISHABLE_STATUSES: PublicationStatus[] = [
  PublicationStatus.SUBMITTED,
  PublicationStatus.APPROVED,
];

export const buildProgramPublishClaim = (input: { programId: string }) => ({
  where: { id: input.programId, publicationStatus: { in: PROGRAM_PUBLISHABLE_STATUSES } },
  data: { publicationStatus: PublicationStatus.PUBLISHED, rejectionReason: null },
});

export const publishProgram = async (req: CmsRequest, res: Response) => {
  /*
   * Berkas publik ditulis DI DALAM transaksi, sedangkan rollback database tidak
   * mengembalikan berkas. Hasil promosi karena itu disimpan di LUAR transaksi
   * supaya berkas yang sudah ditulis tetap dapat dibersihkan ketika transaksi
   * gagal setelah promosi berhasil (mis. audit gagal) — kalau tidak, storage
   * publik menyimpan berkas yatim (#135).
   */
  let promotedFiles: ProgramScopeMediaPromotion['files'] = [];
  const result = await prisma
    .$transaction(async (tx) => {
      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );
      /*
       * Penerbitan tetap milik admin global; Program Kerja lama hasil
       * rekonsiliasi tidak punya jalur keputusan sama sekali (sudah PUBLISHED
       * sejak awal).
       */
      assertProgramRoleTransition(req.cmsSession!.cmsAccount.role, PublicationStatus.PUBLISHED);
      const claim = buildProgramPublishClaim({ programId: program.id });
      const result = await tx.programKerja.updateMany(claim);
      if (result.count !== 1)
        throw await programTransitionConflict(program.id, PublicationStatus.PUBLISHED, tx);
      /*
       * PROMOSI MEDIA (T05 / #135).
       *
       * Draft menyimpan dokumentasinya sebagai baris `STAGED` di storage privat.
       * Tanpa langkah ini penerbitan hanya mengubah status: baris tetap staging,
       * proyeksi publik (yang hanya memakai baris `PUBLIC`) jatuh ke galeri
       * warisan kosong, dan dokumentasi yang sudah diunggah tidak pernah tayang
       * (D13). Primitif promosi yang sama juga dipakai jalur penerbitan revisi,
       * sehingga cermin `foto1..foto6` selalu berisi kunci PUBLIK.
       */
      const mediaPromotion = await promoteProgramScopeMedia({
        tx,
        program,
        rows: await loadProgramMediaRows(tx, program.id, null),
      });
      promotedFiles = mediaPromotion.files;
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: PublicationStatus.PUBLISHED,
          entity: 'PROGRAM',
          entityId: program.id,
          oldStatus: program.publicationStatus,
          newStatus: PublicationStatus.PUBLISHED,
          metadata: { promotedMedia: mediaPromotion.promotedIds.length },
        },
      });
      return tx.programKerja.findUnique({ where: { id: program.id } });
    })
    .catch(async (error: unknown) => {
      // `tx` sudah mati di sini: pembersihan memakai klien Prisma biasa.
      await revertProgramMediaFilePromotion({ db: prisma, files: promotedFiles });
      throw error;
    });
  return sendSuccess(res, result);
};

/** Teks terlihat dari HTML tersanitasi; `<p><br></p>` berarti "belum diisi". */
export const visibleRichText = (value: string | null): string =>
  (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Kelengkapan yang diperiksa HANYA saat pengajuan (DRAFT/REJECTED →' SUBMITTED).
 *
 * Dipisahkan dari penyimpanan draft supaya draft boleh belum lengkap, dan
 * dipisahkan dari `assertProgramRoleTransition` supaya aturan kelengkapan tidak
 * pernah bergantung pada peran.
 *
 * Dampak, Evaluasi, foto, dan LPJ SENGAJA tidak diperiksa: kegiatannya mungkin
 * belum berlangsung, sehingga menuntut hasil akan mendorong pengguna mengarang
 * outcome.
 */
export const assertSubmittable = (program: {
  namaProker: string;
  deskripsiProker: string;
  formatPelaksanaan: string;
  kpiTukTarget: string | null;
  scheduleMode: string | null;
  tanggalProker: Date | null;
  dateLabel: string | null;
  startDate: Date | null;
  endDate: Date | null;
}) => {
  const fields = validateSubmission({
    title: program.namaProker,
    description: program.deskripsiProker,
    format: program.formatPelaksanaan,
    kpiPlainText: visibleRichText(program.kpiTukTarget),
    scheduleMode: inferScheduleMode(program),
    startDate: toCalendarDate(program.startDate) ?? toCalendarDate(program.tanggalProker),
    endDate: toCalendarDate(program.endDate),
    dateLabel: program.dateLabel,
  });
  if (Object.keys(fields).length > 0)
    throw new ApiError('VALIDATION_ERROR', 'Program Kerja belum lengkap untuk diajukan.', 400, fields);
};

export const transitionProgram = async (req: CmsRequest, res: Response) => {
  // Jalur penerbitan KEDUA: berkas publik yang sudah ditulis harus tetap dapat
  // dibersihkan bila transaksi gagal setelah promosi (lihat publishProgram).
  let promotedFiles: ProgramScopeMediaPromotion['files'] = [];
  const result = await prisma
    .$transaction(async (tx) => {
      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
      const to = req.body.status as PublicationStatus;
      if (!Object.values(PublicationStatus).includes(to))
        throw new ApiError('VALIDATION_ERROR', 'Invalid publication status.', 400);
      /*
       * Peran diperiksa LEBIH DULU: sekretaris yang mencoba menyetujui tidak
       * boleh menerima pesan tentang kelengkapan konten, karena persetujuan
       * memang bukan kewenangannya.
       */
      assertProgramRoleTransition(req.cmsSession!.cmsAccount.role, to);
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );
      assertPublicationTransition(program.publicationStatus, to, req.body.rejectionReason);
      // Pengajuan wajib lengkap; penerbitan/penolakan tidak memeriksa konten.
      if (to === PublicationStatus.SUBMITTED) assertSubmittable(program);
      const claim = buildProgramStatusClaim({
        programId: program.id,
        expectedStatus: program.publicationStatus,
        nextStatus: to,
        rejectionReason: req.body.rejectionReason,
      });
      const result = await tx.programKerja.updateMany(claim);
      if (result.count !== 1) throw await programTransitionConflict(program.id, to, tx);
      /*
       * PROMOSI MEDIA (T05 / #135). Penerbitan lewat transisi `APPROVED →
       * PUBLISHED` adalah jalur kedua yang juga mengubah status menjadi terbit,
       * jadi ia memakai primitif promosi yang SAMA dengan `/publish`; tanpa itu
       * dokumentasi draft tetap staging dan tidak pernah tayang (D13).
       */
      const mediaPromotion =
        to === PublicationStatus.PUBLISHED
          ? await promoteProgramScopeMedia({
              tx,
              program,
              rows: await loadProgramMediaRows(tx, program.id, null),
            })
          : null;
      if (mediaPromotion) promotedFiles = mediaPromotion.files;
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: to,
          entity: 'PROGRAM',
          entityId: program.id,
          oldStatus: program.publicationStatus,
          newStatus: to,
          ...(mediaPromotion
            ? { metadata: { promotedMedia: mediaPromotion.promotedIds.length } }
            : {}),
        },
      });
      return tx.programKerja.findUnique({ where: { id: program.id } });
    })
    .catch(async (error: unknown) => {
      // `tx` sudah mati di sini: pembersihan memakai klien Prisma biasa.
      await revertProgramMediaFilePromotion({ db: prisma, files: promotedFiles });
      throw error;
    });
  return sendSuccess(res, result);
};

/**
 * Status pelaksanaan.
 *
 * Terpisah total dari publikasi: transisi ini tidak pernah menyentuh
 * `publicationStatus`, dan sebaliknya menyimpan/mengajukan draft tidak pernah
 * menandai kegiatan selesai.
 */
export const transitionProgramExecution = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );
      const target = req.body.executionStatus as ExecutionStatus;
      const allowed: Record<ExecutionStatus, ExecutionStatus[]> = {
        PLANNED: ['ONGOING', 'CANCELLED'],
        ONGOING: ['COMPLETED', 'CANCELLED'],
        COMPLETED: [],
        CANCELLED: [],
      };
      if (
        !Object.values(ExecutionStatus).includes(target) ||
        !allowed[program.executionStatus].includes(target)
      )
        throw new ApiError('CONFLICT', 'Invalid execution status transition.', 409);
      return tx.programKerja.update({ where: { id: program.id }, data: { executionStatus: target } });
    })
    .then((result) => sendSuccess(res, result));

/*
 * ---------------------------------------------------------------------------
 * T11 (#125) —" dokumen privat (Proposal/LPJ) beserta PENAHAPANNYA.
 *
 * Kemampuan baseline dipertahankan apa adanya, lalu ditambah tepat satu hal:
 * PENGGANTIAN dokumen yang sudah terbit tidak pernah menimpa berkas yang sedang
 * dilayani. Penggantinya disimpan sebagai USULAN (`STAGED`) yang dirujuk sebuah
 * revisi, dan baru dipromosikan saat revisinya disetujui (T12 memakai seam di
 * bawah). Karena itu:
 *
 * 1. `planProgramArtifactWrite` (domain murni) memutuskan LIVE vs STAGED vs
 *    tolak, sehingga matriksnya dapat diuji tanpa database.
 * 2. `revisionId` pada baris artifact menandai usulan; kolom `visibility`
 *    menandai keadaan. Baris lama tetap `LIVE` lewat DEFAULT migrasi.
 * 3. JANGAN hapus berkas. `reclaimableProgramArtifacts` hanya MELAPORKAN rencana
 *    reklamasi; tidak ada `unlink` dan tidak ada penyapuan direktori di sini.
 * 4. `storageKey` tidak pernah masuk proyeksi ke client (list/detail/pratinjau).
 * ---------------------------------------------------------------------------
 */

/**
 * Nama berkas yang disimpan.
 *
 * Nama asli hanya dipakai untuk LABEL unduhan, tidak pernah untuk path. Tetap
 * dibersihkan dari pemisah path dan karakter kontrol supaya header
 * `Content-Disposition` tidak dapat disalahgunakan; panjangnya dibatasi agar
 * muat kolom `VARCHAR(191)`.
 */
export const safeArtifactFilename = (value: string | undefined): string => {
  const cleaned = (value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]+/g, '-')
    .replace(/^\.+/, '')
    .trim();
  if (!cleaned) return `dokumen${PROGRAM_ARTIFACT_EXTENSION}`;
  const withoutExtension = cleaned.toLowerCase().endsWith(PROGRAM_ARTIFACT_EXTENSION)
    ? cleaned
    : `${cleaned}${PROGRAM_ARTIFACT_EXTENSION}`;
  return withoutExtension.slice(0, 191);
};

/**
 * Bentuk baris artifact yang dibaca untuk PENYAJIAN.
 *
 * `storageKey` SENGAJA TIDAK dipilih. Jalur unduh mengambil kolomnya lewat
 * kueri terpisah yang sudah dijaga `canDownloadProgramArtifact` +
 * `canDownloadProgramArtifactRow`, sehingga kunci storage privat tidak pernah
 * ikut terbawa ke struktur data yang diproyeksikan ke client (daftar, detail,
 * pratinjau, maupun balasan unggah).
 */
export const PROGRAM_ARTIFACT_ROW_SELECT = {
  id: true,
  programKerjaId: true,
  kind: true,
  originalFilename: true,
  mimeType: true,
  byteSize: true,
  createdAt: true,
  visibility: true,
  revisionId: true,
} as const;

/**
 * Cakupan dokumen yang diminta klien.
 *
 * Program-nya selalu dari path (`:id`). `revisionId` hanya diterima pada jalur
 * BACA dan diverifikasi terhadap database sebelum dipakai; klien tidak pernah
 * dapat memilih scope program lain. Unggahan/ganti TIDAK menerima `revisionId`
 * dari klien sama sekali: revisi yang dirujuk ditentukan server dari revisi
 * aktif program, sehingga permintaan tidak dapat menahan usulan pada revisi
 * milik program lain.
 */
const readArtifactScope = (req: CmsRequest) => ({
  programKerjaId: String(req.params.id ?? ''),
});

/** Revisi aktif program: belum dibatalkan dan belum selesai dipromosikan. */
const ACTIVE_REVISION_STATUSES: PublicationStatus[] = ['DRAFT', 'SUBMITTED', 'APPROVED'];

const findActiveProgramRevisionId = async (
  tx: Prisma.TransactionClient,
  programKerjaId: string,
): Promise<string | null> => {
  const revision = await tx.programKerjaRevision.findFirst({
    where: { programKerjaId, cancelledAt: null, publicationStatus: { in: ACTIVE_REVISION_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  return revision?.id ?? null;
};

/**
 * Baca seluruh baris dokumen sebuah program.
 *
 * Parameternya `Prisma.TransactionClient`, mengikuti pola T10
 * (`loadProgramMediaRows`) dan karena `PrismaClient` memenuhi tipe itu secara
 * struktural —" sehingga jalur baca (`prisma`) dan jalur tulis (`tx`) memakai
 * pemuat yang SAMA. Daftar barisnya tidak boleh berbeda antara apa yang
 * ditampilkan dan apa yang diputuskan.
 */
const loadProgramArtifactRows = async (
  db: Prisma.TransactionClient,
  programKerjaId: string,
): Promise<ProgramArtifactRow[]> => {
  const rows = await db.programArtifact.findMany({
    where: { programKerjaId },
    select: PROGRAM_ARTIFACT_ROW_SELECT,
  });
  return rows as unknown as ProgramArtifactRow[];
};

/**
 * Proyeksi metadata dokumen untuk client.
 *
 * `storageKey` SENGAJA tidak diproyeksikan: kunci storage privat tidak pernah
 * bocor ke daftar, detail, maupun pratinjau. `state` adalah keadaan yang jujur
 * untuk UI (`not_uploaded` | `ready` | `staged` | `history`), sedangkan
 * `visibility` mentah tetap dikirim supaya UI tidak perlu menebak.
 */
export const projectProgramArtifact = (row: ProgramArtifactRow) => {
  const visibility = normalizeArtifactVisibility(row.visibility);
  return {
    id: row.id,
    kind: row.kind,
    originalFilename: row.originalFilename,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    createdAt: row.createdAt,
    visibility,
    revisionId: row.revisionId,
    state: visibility === 'LIVE' ? 'ready' : visibility === 'STAGED' ? 'staged' : 'history',
  };
};

/** Bentuk satu SLOT dokumen (Proposal atau LPJ) untuk panel admin. */
export const projectProgramArtifactSlot = (rows: ProgramArtifactRow[], kind: string) => {
  const slot = programArtifactSlot(rows, kind);
  return {
    kind,
    live: slot.live ? projectProgramArtifact(slot.live) : null,
    staged: slot.staged ? projectProgramArtifact(slot.staged) : null,
    historyCount: slot.historyCount,
  };
};

const programArtifactPayload = (rows: ProgramArtifactRow[]) => ({
  proposal: projectProgramArtifactSlot(rows, 'proposal'),
  lpj: projectProgramArtifactSlot(rows, 'lpj'),
});

/** Unggahan: validasi berkas, kebijakan, penulisan berkas, penahapan. */
export const uploadProgramArtifact = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      /*
       * 1. Validasi BERKAS yang sebenarnya (ukuran, tipe, magic bytes) sebelum
       *    menyentuh database atau disk. Nama/`Content-Type` dari klien hanya
       *    sinyal tambahan; isi berkas yang menentukan.
       */
      const acceptance = validateProgramArtifactFile(req.file);
      if (!acceptance.ok)
        throw new ApiError(acceptance.code, acceptance.message, acceptance.status, acceptance.fields);
      const kind = String((req.body as Record<string, unknown>).kind ?? '');
      if (!isProgramArtifactKind(kind))
        throw new ApiError('VALIDATION_ERROR', 'Jenis berkas harus "proposal" atau "lpj".', 400, {
          kind: ['Jenis berkas harus "proposal" atau "lpj".'],
        });

      const program = await tx.programKerja.findUnique({ where: { id: req.params.id } });
      if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

      /*
       * 2. Kepemilikan + lifecycle. Baris warisan tanpa `authorAccountId` tidak
       *    pernah ditebak menjadi milik sekretaris mana pun. Periode diperiksa
       *    lewat kunci baris yang sama dengan penulisan lain, sehingga periode
       *    yang ditutup saat unggahan berjalan tetap memblokir.
       */
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );
      if (!program.authorAccountId)
        throw new ApiError('FORBIDDEN', 'Program Kerja lama tanpa pemilik akun tidak dapat diubah.', 403);

      /*
       * 3. LIVE atau STAGED? Status publikasi dibaca ULANG di dalam transaksi,
       *    jadi formulir basi tidak dapat mengganti dokumen yang sudah terbit.
       */
      const rows = await loadProgramArtifactRows(tx, program.id);
      const activeRevisionId = await findActiveProgramRevisionId(tx, program.id);
      const plan = planProgramArtifactWrite({
        kind,
        publicationStatus: program.publicationStatus,
        hasLiveArtifact: currentProgramArtifact(rows, kind) !== null,
        activeRevisionId,
        stagedCount: rows.filter(
          (row) => row.kind === kind && normalizeArtifactVisibility(row.visibility) === 'STAGED',
        ).length,
      });
      if (!plan.ok) throw new ApiError(plan.code, plan.message, plan.status, plan.fields);

      /*
       * 4. Tulis berkas ke storage PRIVAT dengan kunci acak. Nama asli tidak
       *    pernah menjadi path, sehingga tebakan path tidak mungkin berhasil.
       */
      await ensureStorageRoots();
      const storageKey = `private/program/${program.id}/${crypto.randomUUID()}.pdf`;
      await fs.mkdir(path.dirname(privateStoragePath(storageKey)), { recursive: true });
      await fs.writeFile(privateStoragePath(storageKey), Buffer.from(req.file!.buffer));

      /*
       * 5. Persist baris artifact + pensiunkan dokumen lama bila ini
       *    PELENGKAPAN pada program yang belum terbit. Pada jalur STAGED tidak
       *    ada satu pun baris LIVE yang disentuh —" itulah jaminan bahwa dokumen
       *    terbit tetap utuh selama review.
       */
      const created = await tx.programArtifact.create({
        data: {
          programKerjaId: program.id,
          kind,
          storageKey,
          originalFilename: safeArtifactFilename(req.file!.originalname),
          mimeType: req.file!.mimetype,
          byteSize: acceptance.byteSize,
          visibility: plan.visibility,
          revisionId: plan.revisionId,
        },
        select: PROGRAM_ARTIFACT_ROW_SELECT,
      });

      if (plan.supersedeLive) {
        const previous = currentProgramArtifact(rows, kind);
        if (previous)
          await tx.programArtifact.updateMany({
            where: { id: previous.id, programKerjaId: program.id },
            data: { visibility: 'SUPERSEDED' },
          });
      }

      /*
       * 6. Audit METADATA tindakan saja: jenis berkas, keadaan, revisi yang
       *    dirujuk, ukuran. Tidak ada isi dokumen, tidak ada `storageKey`.
       */
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: plan.visibility === 'STAGED' ? 'ARTIFACT_STAGED' : 'ARTIFACT_UPLOADED',
          entity: 'PROGRAM_ARTIFACT',
          entityId: created.id,
          newStatus: plan.visibility,
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? null,
          divisionId: program.divisionId ?? null,
          metadata: {
            programKerjaId: program.id,
            kind,
            revisionId: plan.revisionId,
            byteSize: acceptance.byteSize,
            mimeType: PROGRAM_ARTIFACT_MIME_TYPE,
          },
        },
      });

      const refreshed = await loadProgramArtifactRows(tx, program.id);
      return {
        artifact: projectProgramArtifact(created as unknown as ProgramArtifactRow),
        /** Apakah unggahan ini langsung berlaku atau menunggu revisi. */
        staged: plan.visibility === 'STAGED',
        ...programArtifactPayload(refreshed),
      };
    })
    .then((result) => sendSuccess(res, result));

/**
 * Metadata dokumen tanpa mengubah apa pun.
 *
 * Dipakai panel admin untuk menyegarkan keadaan setelah unggah/ganti gagal,
 * sehingga UI tidak perlu menebak apakah berkasnya benar-benar tersimpan.
 */
export const getProgramArtifacts = async (req: CmsRequest, res: Response) => {
  const scope = readArtifactScope(req);
  const program = await prisma.programKerja.findUnique({
    where: { id: scope.programKerjaId },
    select: {
      id: true,
      publicationStatus: true,
      commissariatId: true,
      periodId: true,
      divisionId: true,
      authorAccountId: true,
    },
  });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);

  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  /*
   * Metadata dokumen mengikuti kebijakan BACA yang sama dengan daftar CMS
   * (keputusan koordinator #9). Tanpa ini, panel dokumen menjadi pintu belakang
   * untuk melihat nama dokumen draft scope lain.
   */
  if (
    !canReadProgramArtifacts({
      role: account.role,
      publicationStatus: program.publicationStatus,
      programCommissariatId: program.commissariatId,
      authorAccountId: program.authorAccountId,
      actorAccountId: account.id,
      actorCommissariatId: assignment?.commissariatId ?? null,
      actorPeriodId: assignment?.periodId ?? null,
      programPeriodId: program.periodId,
      actorDivisionId: assignment?.divisionId ?? null,
      programDivisionId: program.divisionId,
    })
  )
    throw new ApiError('FORBIDDEN', 'Dokumen Program Kerja ini di luar cakupan akun Anda.', 403);

  const rows = await loadProgramArtifactRows(prisma, program.id);
  return sendSuccess(res, {
    programId: program.id,
    publicationStatus: program.publicationStatus,
    /** Dokumen hanya dapat diubah pemilik pada periode penugasan terbuka. */
    canManage:
      ['DRAFT', 'REJECTED', 'APPROVED', 'PUBLISHED'].includes(program.publicationStatus) &&
      (account.role === CmsRole.ADMIN_GLOBAL || program.authorAccountId === account.id),
    ...programArtifactPayload(rows),
  });
};

/**
 * Unduh dokumen privat.
 *
 * Dua gerbang, keduanya server-side:
 *  1. `canDownloadProgramArtifact` —" aturan yang sudah berlaku: Admin Global
 *     boleh saat review (`SUBMITTED`); sekretaris lintas komisariat hanya
 *     `APPROVED`/`PUBLISHED`. Perilaku lamanya tidak diubah.
 *  2. `canDownloadProgramArtifactRow` —" usulan `STAGED` hanya untuk Admin Global.
 *
 * Respons selalu `private, no-store` (dipasang `requireCmsSession`), sehingga
 * dokumen privat tidak pernah masuk cache bersama.
 */
export const downloadProgramArtifact = async (req: CmsRequest, res: Response) => {
  const artifact = await prisma.programArtifact.findFirst({
    where: { id: req.params.artifactId, programKerjaId: req.params.id },
    include: { programKerja: true },
  });
  if (!artifact) throw new ApiError('NOT_FOUND', 'Artifact not found.', 404);
  const role = req.cmsSession!.cmsAccount.role;
  const eligible = canDownloadProgramArtifact(role, artifact.programKerja.publicationStatus);
  if (!canDownloadProgramArtifactRow({ eligible, visibility: artifact.visibility, role }))
    throw new ApiError('FORBIDDEN', 'Artifact is not available.', 403);
  res.setHeader('Content-Type', PROGRAM_ARTIFACT_MIME_TYPE);
  return res.download(privateStoragePath(artifact.storageKey), artifact.originalFilename);
};

/**
 * Batalkan usulan pengganti yang belum dipromosikan.
 *
 * Ini satu-satunya tindakan "ganti" yang menghapus BARIS, dan hanya untuk
 * `STAGED`: dokumen LIVE/SUPERSEDED tidak pernah dihapus, dan berkasnya tetap
 * ada di storage (tidak ada `unlink`). Dengan begitu "ganti proposal" yang salah
 * unggah dapat dibatalkan tanpa menyentuh dokumen yang sedang dilayani.
 */
export const deleteProgramArtifact = async (req: CmsRequest, res: Response) =>
  prisma
    .$transaction(async (tx) => {
      const artifact = await tx.programArtifact.findFirst({
        where: { id: req.params.artifactId, programKerjaId: req.params.id },
        include: { programKerja: true },
      });
      if (!artifact) throw new ApiError('NOT_FOUND', 'Artifact not found.', 404);
      const program = artifact.programKerja;
      assertProgramOwner(req, program);
      await assertPeriodMutationAccess(
        req.cmsSession!,
        {
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? undefined,
          divisionId: program.divisionId ?? undefined,
        },
        tx,
      );
      if (!program.authorAccountId)
        throw new ApiError('FORBIDDEN', 'Program Kerja lama tanpa pemilik akun tidak dapat diubah.', 403);
      if (normalizeArtifactVisibility(artifact.visibility) !== 'STAGED')
        throw new ApiError(
          'CONFLICT',
          'Hanya usulan pengganti yang belum disetujui dapat dibatalkan. Dokumen yang sudah berlaku dipertahankan sebagai riwayat.',
          409,
        );

      /*
       * Hapus BARIS usulan saja. Berkas fisiknya sengaja dibiarkan: penghapusan
       * berkas bukan bagian slice ini, dan berkas yatim lebih aman daripada
       * berkas yang masih dirujuk sesuatu yang terhapus.
       */
      const removed = await tx.programArtifact.deleteMany({
        where: { id: artifact.id, programKerjaId: program.id, visibility: 'STAGED' },
      });
      if (removed.count !== 1)
        throw new ApiError('CONFLICT', 'Usulan sudah berubah. Muat ulang panel dokumen.', 409);
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccountId,
          action: 'ARTIFACT_STAGED_CANCELLED',
          entity: 'PROGRAM_ARTIFACT',
          entityId: artifact.id,
          oldStatus: 'STAGED',
          commissariatId: program.commissariatId,
          periodId: program.periodId ?? null,
          divisionId: program.divisionId ?? null,
          metadata: { programKerjaId: program.id, kind: artifact.kind },
        },
      });
      const refreshed = await loadProgramArtifactRows(tx, program.id);
      return { deletedId: artifact.id, ...programArtifactPayload(refreshed) };
    })
    .then((result) => sendSuccess(res, result));

/*
 * ---------------------------------------------------------------------------
 * SEAM PROMOSI UNTUK T12 (#126).
 *
 * T12 memanggil `promoteProgramArtifactsForRevision` di dalam transaksi
 * penerbitan revisinya, sehingga SATU keputusan mempromosikan konten + galeri +
 * dokumen sekaligus —" bukan pipeline kedua yang bisa menyimpang.
 *
 * Kontraknya:
 *  - `promote`   : usulan STAGED milik revisi itu dinaikkan menjadi LIVE.
 *  - `supersede` : baris LIVE lama untuk kind yang sama turun menjadi
 *    SUPERSEDED. Barisnya TIDAK dihapus, dan unduhannya tetap mengikuti aturan
 *    `canDownloadProgramArtifact` seperti sebelumnya.
 *  - `rollback`  : kebalikannya, dipakai bila promosi harus digulung.
 *
 * Dijalankan lewat `tx` milik pemanggil supaya kegagalan menggulung seluruh
 * keputusan penerbitan; tidak ada berkas yang dihapus pada jalur mana pun.
 * ---------------------------------------------------------------------------
 */
export const promoteProgramArtifactsForRevision = async (
  tx: Prisma.TransactionClient,
  input: { programKerjaId: string; revisionId: string },
): Promise<ArtifactPromotionPlan> => {
  const rows = await loadProgramArtifactRows(tx, input.programKerjaId);
  const plan = planProgramArtifactPromotion(rows, input.revisionId);
  if (plan.promote.length > 0)
    await tx.programArtifact.updateMany({
      where: { programKerjaId: input.programKerjaId, id: { in: plan.promote } },
      data: { visibility: 'LIVE', revisionId: null },
    });
  if (plan.supersede.length > 0)
    await tx.programArtifact.updateMany({
      where: { programKerjaId: input.programKerjaId, id: { in: plan.supersede } },
      data: { visibility: 'SUPERSEDED' },
    });
  return plan;
};

/**
 * Kebalikan promosi, untuk kegagalan yang harus menggulung promosi parsial.
 * T12 memakainya bila penerbitan revisi gagal setelah dokumen dipromosikan.
 */
export const rollbackProgramArtifactsForRevision = async (
  tx: Prisma.TransactionClient,
  input: { programKerjaId: string; revisionId: string; plan: ArtifactPromotionPlan },
) => {
  const rollback = planProgramArtifactRollback(input.plan);
  if (rollback.demote.length > 0)
    await tx.programArtifact.updateMany({
      where: { programKerjaId: input.programKerjaId, id: { in: rollback.demote } },
      data: { visibility: 'STAGED', revisionId: input.revisionId },
    });
  if (rollback.restore.length > 0)
    await tx.programArtifact.updateMany({
      where: { programKerjaId: input.programKerjaId, id: { in: rollback.restore } },
      data: { visibility: 'LIVE' },
    });
};

/**
 * Seam dokumen yang dipakai jalur penerbitan revisi T12.
 *
 * Disusun sebagai NILAI, bukan pemanggilan langsung, supaya mekanika promosi di
 * `program-revision.service.ts` tidak perlu mengimpor controller ini —" dan
 * supaya hanya ada SATU pipeline promosi dokumen di seluruh repo.
 */
const PROGRAM_ARTIFACT_PROMOTION_SEAM: ProgramArtifactPromotionSeam = {
  promote: promoteProgramArtifactsForRevision,
  rollback: rollbackProgramArtifactsForRevision,
};

/*
 * Penanda integrasi tiket hilir.
 *
 * T10 (#124) memiliki unggah/cover/galeri dan T11 (#125) dokumen privat.
 * T11 menyambung ke kontrak ProgramArtifact di atas.
 *
 * Deklarasinya hidup di blok revisi (di atas), karena T12-lah yang memakainya
 * untuk mempromosikan dokumen bersama isi dan galeri dalam satu transaksi.
 */

/**
 * Antrean review REVISI untuk Admin Global.
 *
 * Kenapa endpoint tersendiri, bukan menambah field ke `listCmsPrograms`: daftar
 * CMS dipakai oleh banyak permukaan dan `scope=all` memuat SELURUH program
 * (ratusan baris), sedangkan yang dicari reviewer hanyalah revisi yang menunggu
 * keputusan - biasanya nol sampai dua baris. Memuat ratusan program lalu
 * memanggil keadaan revisinya satu per satu akan membuat antrean persetujuan
 * bergantung pada jumlah seluruh Program Kerja di database.
 *
 * Isinya sengaja LENGKAP (usulan + perbandingan + slot dokumen usulan), supaya
 * kartu review tidak perlu memanggil endpoint lain dan tidak ada komposisi
 * usulan kedua yang dapat menyimpang dari yang akan diterbitkan.
 *
 * Urutannya paling lama menunggu lebih dulu, sama dengan antrean pengajuan baru.
 */
export const listProgramRevisionQueue = async (_req: CmsRequest, res: Response) => {
  const revisions = (await prisma.programKerjaRevision.findMany({
    where: {
      cancelledAt: null,
      publicationStatus: { in: ['SUBMITTED', 'APPROVED'] },
    },
    orderBy: { updatedAt: 'asc' },
    include: {
      programKerja: {
        select: {
          id: true,
          namaProker: true,
          divisi: true,
          publicationStatus: true,
          commissariat: { select: { name: true, slug: true } },
          period: { select: { label: true } },
        },
      },
    },
  })) as unknown as Array<{
    id: string;
    programKerjaId: string;
    namaProker: string;
    divisi: string;
    deskripsiProker: string;
    formatPelaksanaan: string;
    kpiTukTarget: string | null;
    dampak: string | null;
    evaluasi: string | null;
    objectives: Prisma.JsonValue | null;
    scheduleMode: string | null;
    tanggalProker: Date | null;
    dateLabel: string | null;
    startDate: Date | null;
    endDate: Date | null;
    publicationStatus: string;
    rejectionReason: string | null;
    updatedAt: Date;
    programKerja: {      id: string;
      namaProker: string;
      divisi: string;
      publicationStatus: string;
      commissariat: { name: string; slug: string } | null;
      period: { label: string | null } | null;
    };
  }>;

  const items = [];
  for (const revision of revisions) {
    /*
     * Hanya program yang MASIH terbit yang dapat menerima penerbitan revisi.
     * Revisi yang programnya sudah tidak terbit (mis. diarsipkan) tetap
     * dilaporkan dengan penandanya, sehingga reviewer memutuskan dengan sadar
     * alih-alih menemukan antrean yang tampak menunggu padahal tidak dapat
     * diterbitkan.
     */
    const program = await prisma.programKerja.findUnique({
      where: { id: revision.programKerjaId },
      include: {
        mediaAssets: {
          where: { revisionId: null },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        },
        artifacts: { select: PROGRAM_ARTIFACT_ROW_SELECT },
      },
    });
    if (!program) continue;
    const db = prisma as unknown as Prisma.TransactionClient;
    const artifactRows = program.artifacts as unknown as ProgramArtifactRow[];
    const liveGallery = programGallerySummary(
      program.id,
      null,
      program.mediaAssets as unknown as ProgramMediaRow[],
    );
    const proposal = await revisionProposalPayload(db, program, revision);
    const liveArtifactSummary = programArtifactSummary(
      artifactRows as unknown as Array<{
        kind: string;
        originalFilename: string;
        visibility: string | null;
        id: string;
      }>,
    );
    const stagedArtifacts = artifactRows
      .filter((row) => row.revisionId === revision.id)
      .reduce<Record<string, string | null>>((accumulator, row) => {
        accumulator[row.kind] = row.originalFilename;
        return accumulator;
      }, {});
    const stagedRows = artifactRows.filter((row) => row.revisionId === revision.id);
    items.push({
      ...proposal,
      /*
       * `submittedAt` = waktu terakhir revisi disentuh, dan itulah yang dipakai
       * antrean untuk "paling lama menunggu lebih dulu". Memakai waktu
       * SUBMIT yang sebenarnya akan memerlukan kolom tersendiri; `updatedAt`
       * cukup karena revisi yang sedang menunggu tidak dapat disunting lagi
       * (aturan `canEditProgramRevisionContent`), sehingga nilainya berhenti
       * berubah tepat saat pengajuan.
       */
      submittedAt: revision.updatedAt,
      diff: programRevisionDiff({
        program,
        revision: revision as unknown as RevisionContentColumns,
        liveGallery: liveGallery.gallery,
        revisionGallery: proposal.gallery,
        liveCover: liveGallery.cover,
        revisionCover: proposal.cover,
        liveArtifacts: liveArtifactSummary,
        revisionArtifacts: { ...liveArtifactSummary, ...stagedArtifacts },
      }),
      artifactSlots: {
        proposal: projectProgramArtifactSlot(stagedRows, 'proposal'),
        lpj: projectProgramArtifactSlot(stagedRows, 'lpj'),
      },
      program: {
        id: revision.programKerja.id,
        namaProker: revision.programKerja.namaProker,
        divisi: revision.programKerja.divisi,
        publicationStatus: revision.programKerja.publicationStatus,
        commissariat: revision.programKerja.commissariat,
        periodLabel: revision.programKerja.period?.label ?? null,
      },
      live: {
        gallery: liveGallery.gallery,
        cover: liveGallery.cover,
        artifacts: liveArtifactSummary,
      },
    });
  }

  return sendSuccess(res, items);
};

/*
 * ---------------------------------------------------------------------------
 * T10 (#124) —" galeri terurut + cover eksplisit.
 *
 * Bagian ini SENGAJA ditambahkan di bawah jalur tulis T09 dan tidak
 * merestrukturinya: teks, jadwal, transisi status, keputusan review, dan
 * artefak tetap milik kode di atas apa adanya.
 *
 * Aturan yang dipegang di seluruh bagian ini:
 *
 * 1. SATU CAKUPAN PER PERMINTAAAN. Galeri program (draft/terbit) dan galeri
 *    yang ditahan untuk satu revisi adalah dua himpunan terpisah. Menyunting
 *    revisi karena itu tidak dapat menyentuh berkas versi terbit.
 * 2. TULIS = PEMILIK + PERIODE TERBUKA, diperiksa `assertPeriodMutationAccess`
 *    di dalam transaksi yang sama dengan mutasinya (aturan T02), sehingga
 *    penutupan Periode di tengah unggahan tetap membatalkan perubahan.
 * 3. BATAS ENAM dihitung terhadap himpunan AKHIR di dalam transaksi, bukan
 *    terhadap payload.
 * 4. COVER ADALAH ANGGOTA GALERI. Tidak ada unggahan ketujuh dan tidak ada
 *    berkas duplikat; memilih cover tidak mengubah urutan.
 * 5. BERKAS STAGING ditulis ke storage privat dan hanya dapat dibaca lewat
 *    endpoint bersesi; permukaan publik tidak pernah menerima `src`-nya.
 */

/** Batas teks alternatif; cerminan `PROGRAM_MEDIA_LIMITS.maxAltLength`. */
const MEDIA_ALT_MAX = 300;

/**
 * Cakupan galeri yang diminta.
 *
 * `revisionId` diambil dari `req.params.revisionId` bila ada. Pemeriksaan
 * kepemilikan revisi dilakukan pemanggil; di sini hanya bentuknya.
 */
type MediaScopeInput = { programKerjaId: string; revisionId: string | null };

const readMediaScope = (req: CmsRequest): MediaScopeInput => {
  const programKerjaId = String(req.params.id ?? '');
  if (!programKerjaId) throw new ApiError('VALIDATION_ERROR', 'Program Kerja tidak disebut.', 400);
  const revisionId = typeof req.params.revisionId === 'string' && req.params.revisionId ? req.params.revisionId : null;
  return { programKerjaId, revisionId };
};

/**
 * Program + cakupan yang boleh ditulis akun ini.
 *
 * Revisi harus benar-benar milik program yang disebut dan belum dibatalkan;
 * tanpa itu, id revisi dari klien akan menjadi jalan menulis galeri program
 * lain.
 */
const loadProgramForMedia = async (
  req: CmsRequest,
  tx: Prisma.TransactionClient,
  scope: MediaScopeInput,
) => {
  const program = await tx.programKerja.findUnique({ where: { id: scope.programKerjaId } });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
  assertProgramOwner(req, program);

  if (scope.revisionId) {
    const revision = await tx.programKerjaRevision.findFirst({
      where: { id: scope.revisionId, programKerjaId: program.id, cancelledAt: null },
      select: { id: true },
    });
    if (!revision)
      throw new ApiError('NOT_FOUND', 'Revisi Program Kerja tidak ditemukan pada program ini.', 404);
  }

  /*
   * Gerbang T02: peran + scope penugasan + Periode TERBUKA, di transaksi yang
   * sama dengan mutasi. Periode tertutup memblokir SELURUH mutasi media.
   */
  await assertPeriodMutationAccess(
    req.cmsSession!,
    {
      commissariatId: program.commissariatId,
      periodId: program.periodId ?? undefined,
      divisionId: program.divisionId ?? undefined,
    },
    tx,
  );

  /*
   * Kunci baris program SESUDAH gerbang Periode dan SEBELUM hitungan apa pun.
   *
   * Ini yang membuat batas enam gambar benar-benar berlaku: dua unggahan
   * bersamaan tidak dapat sama-sama melihat lima gambar lalu sama-sama
   * menyisipkan yang keenam. Urutan kunci selalu Periode lalu Program, sama di
   * seluruh jalur, sehingga tidak ada dua mutasi yang saling mengunci terbalik.
   */
  await lockProgramForMediaMutation(tx, program.id);
  return program;
};

/**
 * Status publikasi yang boleh disunting medianya pada cakupan ini.
 *
 * Draft dan hasil penolakan bebas disunting. Program yang sudah terbit TIDAK
 * dapat disunting langsung: perubahannya harus lewat revisi (`revisionId`),
 * yang berarti berkas versi terbit tidak pernah berubah selama review. Inilah
 * yang membuat "media versi terbit tidak berubah sampai promosi revisi" menjadi
 * fakta server, bukan sekadar janji UI.
 */
const assertMediaWritable = (
  program: { publicationStatus: string },
  revisionId: string | null,
) => {
  if (revisionId) return;
  if (!['DRAFT', 'REJECTED'].includes(program.publicationStatus))
    throw new ApiError(
      'CONFLICT',
      'Program Kerja terbit memerlukan revisi sebelum medianya diubah.',
      409,
    );
};

/** Kolom foto warisan program, untuk cermin `foto1..foto6` non-destruktif. */
const programLegacyPaths = (program: {
  foto1: string | null;
  foto2: string | null;
  foto3: string | null;
  foto4: string | null;
  foto5: string | null;
  foto6: string | null;
}) => legacyPhotoPaths(program);

/**
 * Proyeksi galeri untuk respons CMS.
 *
 * Berkas yang masih ditahan diberi URL endpoint privat bersesi, sehingga
 * pratinjau admin menampilkan gambar yang belum terbit. Proyeksi publik memakai
 * jalur yang sama TANPA penerjemah itu, jadi berkas staging tidak dapat muncul
 * di permukaan publik. Satu proyeksi, dua permukaan —" itulah yang menjaga
 * pratinjau tidak menyimpang dari hasil terbit.
 */
const projectCmsProgramMedia = (input: {
  program: {
    id: string;
    namaProker: string;
    foto1: string | null;
    foto2: string | null;
    foto3: string | null;
    foto4: string | null;
    foto5: string | null;
    foto6: string | null;
    hasManagedGallery: boolean;
  };
  revisionId: string | null;
  rows: ProgramMediaRow[];
  /**
   * Baris `ProgramKerjaPhoto` program.
   *
   * WAJIB diisi pada cakupan warisan: tanpa baris ini, panel galeri CMS
   * kehilangan foto anak yang justru ditampilkan halaman publik, sehingga
   * operator melihat galeri yang lebih pendek daripada kenyataan.
   */
  photos: Array<{ filePath: string; id?: string | null; createdAt?: Date | string | null }>;
}) => {
  const legacyPaths = programLegacyPaths(input.program);
  const projection = projectProgramMedia({
    programKerjaId: input.program.id,
    revisionId: input.revisionId,
    /*
     * Saat menyunting revisi, galeri KELOLAAN otoritatif hanya bila revisi itu
     * sudah punya aset sendiri. Tanpa itu, galeri versi terbit ditampilkan
     * sebagai titik awal —" salinan visual, bukan rujukan berkas, karena
     * menyimpan perubahan akan menulis baris BARU di cakupan revisi.
     */
    hasManagedGallery: input.revisionId
      ? input.rows.length > 0
      : input.program.hasManagedGallery,
    legacyPhotos: legacyPaths,
    photos: input.photos,
    mediaAssets: input.rows,
    title: input.program.namaProker,
    resolveSrc: (member) =>
      member.staged
        ? member.id
          ? stagedProgramMediaUrl(input.program.id, member.id)
          : null
        : member.storageKey,
  });
  return projection;
};

/**
 * Baris foto warisan sebuah program, dibaca lewat `tx` yang sama.
 *
 * Urutannya `createdAt ASC, id ASC` —" sama dengan seluruh controller yang
 * membaca tabel ini —" supaya derivasi galeri deterministik dan sama di CMS,
 * pratinjau, dan publik.
 */
const loadProgramLegacyPhotos = async (
  tx: Prisma.TransactionClient | typeof prisma,
  programKerjaId: string,
) =>
  tx.programKerjaPhoto.findMany({
    where: { programKerjaId },
    select: { id: true, filePath: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

const mediaPayload = (projection: ReturnType<typeof projectCmsProgramMedia>) => ({
  images: projection.members.map((member) => ({
    id: member.id,
    src: member.src,
    alt: member.alt,
    filename: member.filename,
    position: member.position,
    isCover: member.isCover,
    staged: member.staged,
    derived: member.derived,
  })),
  gallery: projection.gallery,
  cover: projection.cover,
  documentation: projection.documentation,
  limit: PROGRAM_MEDIA_LIMITS.maxImages,
  remaining: Math.max(0, PROGRAM_MEDIA_LIMITS.maxImages - projection.members.length),
  limits: {
    maxImages: PROGRAM_MEDIA_LIMITS.maxImages,
    maxBytes: PROGRAM_MEDIA_LIMITS.maxBytes,
    maxAltLength: PROGRAM_MEDIA_LIMITS.maxAltLength,
  },
});

/**
 * Baca galeri satu cakupan.
 *
 * Baca tidak memerlukan periode terbuka: histori tetap dapat dibaca, sesuai
 * pemisahan hak baca dan hak ubah (T02). Hanya penulisan yang dijaga.
 */
export const getProgramMedia = async (req: CmsRequest, res: Response) => {
  const scope = readMediaScope(req);
  const program = await prisma.programKerja.findUnique({ where: { id: scope.programKerjaId } });
  if (!program) throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
  assertProgramOwnerRead(req, program, scope.revisionId);

  const rows = await loadProgramMediaRows(
    prisma as unknown as Prisma.TransactionClient,
    program.id,
    scope.revisionId,
  );
  const photos = await loadProgramLegacyPhotos(prisma, program.id);
  return sendSuccess(
    res,
    mediaPayload(
      projectCmsProgramMedia({ program, revisionId: scope.revisionId, rows, photos }),
    ),
  );
};

/**
 * Baca boleh lintas Komisariat untuk program yang sudah disetujui/terbit —"
 * sama seperti kebijakan daftar CMS —" sedangkan draft hanya untuk pemiliknya.
 * `revisionId` yang disebut harus milik program itu.
 */
function assertProgramOwnerRead(
  req: CmsRequest,
  program: { authorAccountId: string | null; publicationStatus: string },
  revisionId: string | null,
) {
  if (revisionId && !['APPROVED', 'PUBLISHED'].includes(program.publicationStatus)) {
    assertProgramOwner(req, program);
    return;
  }
  if (['APPROVED', 'PUBLISHED'].includes(program.publicationStatus)) return;
  assertProgramOwner(req, program);
}

/**
 * Unggah SATU gambar ke galeri.
 *
 * Satu berkas per permintaan supaya kegagalan satu unggahan tidak memaksa
 * operator mengulang yang sudah berhasil. Berkas ditulis ke storage PRIVAT
 * selama cakupannya belum tersaji publik.
 */
export const uploadProgramMedia = async (req: CmsRequest, res: Response) => {
  if (!req.file) throw new ApiError('VALIDATION_ERROR', 'Berkas gambar wajib disertakan.', 400);
  const detectedMime = assertProgramMediaUpload(req.file as unknown as ProgramMediaUpload);
  const scope = readMediaScope(req);

  const converted = await convertProgramMedia(req.file.buffer);

  return prisma
    .$transaction(async (tx) => {
      const program = await loadProgramForMedia(req, tx, scope);
      assertMediaWritable(program, scope.revisionId);

      /*
       * Batas enam diperiksa DI DALAM transaksi terhadap himpunan akhir, jadi
       * dua unggahan bersamaan tidak dapat melampaui batas.
       */
      await assertGalleryHasRoom(tx, program.id, scope.revisionId, 1);

      const existing = await loadProgramMediaRows(tx, program.id, scope.revisionId);
      const staged = scope.revisionId !== null || !isMediaPublished(program.publicationStatus);
      const storageKey = await writeProgramMediaFile({
        buffer: converted.data,
        programKerjaId: program.id,
        staged,
      });

      /*
       * Berkas sudah ditulis SEBELUM barisnya ada. Bila apa pun setelah ini
       * menggagalkan transaksi, berkas itu menjadi yatim di disk.
       *
       * Pembersihannya memakai jalur yang sama dengan penghapusan biasa
       * (`cleanupUnreferencedProgramMedia`), jadi ia tetap menghormati dua
       * aturan penting: hanya berkas di storage kelolaan yang boleh dihapus, dan
       * berkas yang ternyata sudah dirujuk baris lain TIDAK dihapus.
       *
       * Sisa kasus yang tidak tertangkap di sini adalah kegagalan `commit`
       * setelah callback selesai: berkasnya sudah dirujuk baris yang tidak jadi
       * tersimpan, sehingga menjadi yatim tanpa rujukan. Itu dibersihkan oleh
       * audit penyimpanan berkala, bukan oleh jalur permintaan —" penghapusan
       * berkas di luar transaksi yang gagal berisiko menghapus berkas yang
       * sebenarnya sudah commit.
       */
      const discardOrphan = async () => {
        try {
          await cleanupUnreferencedProgramMedia({ tx, storageKey });
        } catch {
          // Pembersihan yatim bersifat best-effort: kegagalannya tidak boleh
          // menutupi galat asli yang membuat transaksi dibatalkan.
        }
      };

      let asset;
      try {
        asset = await tx.programMediaAsset.create({
          data: {
            programKerjaId: program.id,
            revisionId: scope.revisionId,
            status: staged ? 'STAGED' : 'PUBLIC',
            storageKey,
            originalFilename: safeOriginalFilename(req.file!.originalname, 'gambar.webp'),
            // Tipe yang DISIMPAN adalah hasil deteksi isi, bukan klaim klien.
            mimeType: detectedMime,
            byteSize: converted.byteSize,
            width: converted.width,
            height: converted.height,
            alt: '',
            sortOrder: existing.length,
          },
        });

        /*
         * Unggahan PERTAMA sudah menjadikan galeri ini galeri KELOLAAN, dan itu
         * harus tercatat pada baris program di transaksi yang sama.
         *
         * Proyeksi CMS memutuskan lewat `program.hasManagedGallery` apakah baris
         * kelolaan otoritatif atau galeri warisan yang dipakai. Tanpa penulisan
         * ini, operator mengunggah enam gambar, setiap berkas dilaporkan
         * "Berhasil", tetapi panel tetap memproyeksikan galeri warisan dan
         * menampilkan `0 dari 6` (D10) — dan penerbitan tidak pernah
         * mempromosikan dokumentasi itu ke permukaan publik (D13).
         *
         * Hanya untuk cakupan program: flag ini milik baris terbit, dan unggahan
         * pada revisi yang belum disetujui tidak boleh mengubahnya.
         */
        if (scope.revisionId === null && !program.hasManagedGallery) {
          await markGalleryAsManaged(tx, program.id);
          // Project the same state just persisted, not the pre-upload flag.
          program.hasManagedGallery = true;
        }

        const rows = await loadProgramMediaRows(tx, program.id, scope.revisionId);
        const photos = await loadProgramLegacyPhotos(tx, program.id);
        const projection = projectCmsProgramMedia({
          program,
          revisionId: scope.revisionId,
          rows,
          photos,
        });
        return {
          ...mediaPayload(projection),
          uploadedId: asset.id,
          /* Cakupan tersimpan; UI memakainya untuk menjelaskan status berkas. */
          storedPublicly: !staged,
        };
      } catch (error) {
        await discardOrphan();
        throw error;
      }
    })
    .then((result) => sendSuccess(res, result));
};

/** Apakah program sudah tersaji publik (berkas baru boleh langsung publik). */
const isMediaPublished = (publicationStatus: string) =>
  ['APPROVED', 'PUBLISHED'].includes(publicationStatus);

/**
 * Simpan perubahan galeri LENGKAP: urutan, alt, dan cover sekaligus.
 *
 * Inilah titik penegakan invariant "ada gambar ⇒' tepat satu cover". Klien yang
 * mengirim `complete: true` menyatakan himpunan yang dikirim adalah galeri
 * final; server menolak menyimpan bila cover belum ditentukan, sehingga tidak
 * pernah ada keadaan tersimpan dengan gambar tetapi tanpa cover.
 */
export const updateProgramGallery = async (req: CmsRequest, res: Response) => {
  const scope = readMediaScope(req);
  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
  const unknown = Object.keys(body).filter(
    (key) => !['order', 'cover', 'alt', 'complete'].includes(key),
  );
  if (unknown.length > 0)
    throw new ApiError('VALIDATION_ERROR', 'Payload galeri memuat field yang tidak dikenal.', 400, {
      [unknown[0]]: [`Field tidak dikenal: ${unknown[0]}`],
    });

  const requestedOrder =
    body.order === undefined
      ? undefined
      : Array.isArray(body.order) && body.order.every((item) => typeof item === 'string')
        ? (body.order as string[])
        : null;
  if (requestedOrder === null)
    throw new ApiError('VALIDATION_ERROR', 'Urutan galeri harus berupa daftar id gambar.', 400, {
      order: ['Harus berupa daftar id gambar.'],
    });

  let requestedCover: string | null | undefined;
  if (body.cover !== undefined) {
    if (body.cover === null) requestedCover = null;
    else if (typeof body.cover === 'string' && body.cover.length > 0) requestedCover = body.cover;
    else
      throw new ApiError('VALIDATION_ERROR', 'Cover harus berupa id gambar atau null.', 400, {
        cover: ['Cover harus berupa id gambar atau null.'],
      });
  }

  const altUpdates: GalleryAltUpdates = {};
  if (body.alt !== undefined) {
    if (typeof body.alt !== 'object' || body.alt === null || Array.isArray(body.alt))
      throw new ApiError('VALIDATION_ERROR', 'Teks alternatif harus berupa objek per gambar.', 400, {
        alt: ['Harus berupa objek id → teks.'],
      });
    for (const [key, value] of Object.entries(body.alt as Record<string, unknown>)) {
      if (typeof value !== 'string')
        throw new ApiError('VALIDATION_ERROR', 'Teks alternatif harus berupa teks.', 400, {
          alt: ['Setiap teks alternatif harus berupa teks.'],
        });
      if (value.length > MEDIA_ALT_MAX)
        throw new ApiError('VALIDATION_ERROR', `Teks alternatif maksimal ${MEDIA_ALT_MAX} karakter.`, 400, {
          alt: [`Teks alternatif maksimal ${MEDIA_ALT_MAX} karakter.`],
        });
      altUpdates[key] = value;
    }
  }

  return prisma
    .$transaction(async (tx) => {
      const program = await loadProgramForMedia(req, tx, scope);
      assertMediaWritable(program, scope.revisionId);
      const rows = await loadProgramMediaRows(tx, program.id, scope.revisionId);
      const applied = await applyGalleryWrite({
        tx,
        programKerjaId: program.id,
        revisionId: scope.revisionId,
        rows,
        ...(requestedOrder === undefined ? {} : { requestedOrder }),
        ...(requestedCover === undefined ? {} : { requestedCover }),
        altUpdates,
        /*
         * Perubahan dianggap LENGKAP bila klien menyatakannya, atau bila
         * urutan/cover benar-benar disentuh —" di kedua keadaan itu invariant
         * cover wajib dipenuhi. Suntingan alt saja tidak memaksanya.
         */
        complete: body.complete === true || requestedOrder !== undefined || requestedCover !== undefined,
        legacyPaths: programLegacyPaths(program),
      });
      const projection = projectCmsProgramMedia({
        program,
        revisionId: scope.revisionId,
        rows: applied.rows,
        photos: await loadProgramLegacyPhotos(tx, program.id),
      });
      return { ...mediaPayload(projection), coverAssetId: applied.coverAssetId };
    })
    .then((result) => sendSuccess(res, result));
};

/**
 * Hapus satu anggota galeri.
 *
 * Aturan cover: menghapus cover yang masih punya gambar lain MEMINTA pengganti.
 * Permintaannya membawa `cover` pengganti; tanpa itu permintaan ditolak, dan
 * cover tersimpan tidak pernah menunjuk berkas yang sudah hilang. Menghapus
 * gambar TERAKHIR mengosongkan cover sekaligus.
 */
export const deleteProgramMedia = async (req: CmsRequest, res: Response) => {
  const scope = readMediaScope(req);
  const assetId = String(req.params.assetId ?? '');
  if (!assetId) throw new ApiError('VALIDATION_ERROR', 'Gambar yang dihapus tidak disebut.', 400);
  const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
  const replacement =
    body.cover === undefined ? undefined : body.cover === null ? null : typeof body.cover === 'string' ? body.cover : undefined;

  return prisma
    .$transaction(async (tx) => {
      const program = await loadProgramForMedia(req, tx, scope);
      assertMediaWritable(program, scope.revisionId);
      const rows = await loadProgramMediaRows(tx, program.id, scope.revisionId);
      const target = rows.find((row) => row.id === assetId);
      if (!target)
        throw new ApiError('NOT_FOUND', 'Gambar galeri tidak ditemukan pada Program Kerja ini.', 404);

      const coverKey = programMediaCoverKey(program.id, scope.revisionId);
      const isCover = target.coverKey === coverKey;
      const others = rows.filter((row) => row.id !== assetId);

      /*
       * Menghapus cover sementara gambar lain tersisa WAJIB menyebut pengganti.
       * Ini permintaan eksplisit spec §10 dan alasan kartu daftar tidak pernah
       * menunjuk berkas terhapus.
       */
      if (isCover && others.length > 0 && replacement === undefined)
        throw new ApiError(
          'VALIDATION_ERROR',
          'Gambar ini adalah cover. Pilih cover pengganti sebelum menghapusnya.',
          400,
          { cover: ['Pilih salah satu gambar lain sebagai cover pengganti.'] },
        );

      await deleteGalleryMember({
        tx,
        programKerjaId: program.id,
        revisionId: scope.revisionId,
        assetId,
        legacyPaths: programLegacyPaths(program),
      });

      /*
       * Cover pengganti diterapkan SETELAH penghapusan, sehingga kunci cover
       * yang lama sudah bebas dan penulisan tidak pernah melanggar indeks unik.
       */
      if (isCover && replacement !== undefined && replacement !== null && others.length > 0) {
        await applyGalleryWrite({
          tx,
          programKerjaId: program.id,
          revisionId: scope.revisionId,
          rows: await loadProgramMediaRows(tx, program.id, scope.revisionId),
          requestedCover: replacement,
          complete: true,
          legacyPaths: programLegacyPaths(program),
        });
      }

      const refreshed = await loadProgramMediaRows(tx, program.id, scope.revisionId);
      const projection = projectCmsProgramMedia({
        program,
        revisionId: scope.revisionId,
        rows: refreshed,
        photos: await loadProgramLegacyPhotos(tx, program.id),
      });
      return { ...mediaPayload(projection), deletedId: assetId };
    })
    .then((result) => sendSuccess(res, result));
};

/**
 * Sajikan berkas media satu anggota galeri.
 *
 * Berkas staging HANYA dapat dibaca lewat jalur ini (sesi + kepemilikan +
 * cakupan); berkas yang sudah publik juga dilayani di sini supaya CMS dan
 * pratinjau memakai satu URL yang sama. Respons selalu privat/no-store.
 */
export const serveProgramMediaFile = async (req: CmsRequest, res: Response) => {
  const scope = readMediaScope(req);
  const assetId = String(req.params.assetId ?? '');
  const asset = await prisma.programMediaAsset.findFirst({
    where: {
      id: assetId,
      programKerjaId: scope.programKerjaId,
      ...(scope.revisionId ? { revisionId: scope.revisionId } : {}),
    },
    include: { programKerja: true },
  });
  if (!asset) throw new ApiError('NOT_FOUND', 'Gambar galeri tidak ditemukan.', 404);

  /*
   * Berkas DITAHAN hanya untuk akun yang berhak: program yang sudah disetujui
   * boleh dibaca lintas Komisariat (aturan yang sama dengan daftar CMS),
   * sedangkan draft/revisi hanya untuk pemiliknya.
   */
  const published = isMediaPublished(asset.programKerja.publicationStatus);
  if (!published || asset.status !== 'PUBLIC') assertProgramOwner(req, asset.programKerja);

  const absolute = resolveProgramMediaFile(asset.storageKey);
  if (!absolute) throw new ApiError('NOT_FOUND', 'Berkas gambar tidak tersedia.', 404);
  res.setHeader('Cache-Control', 'private, no-store');
  /*
   * Permukaan web hidup di origin BERBEDA dari API, jadi CORP `same-origin`
   * bawaan helmet MEMBLOKIR gambar ini di peramban
   * (`ERR_BLOCKED_BY_RESPONSE.NotSameOrigin`) walaupun responsnya 200 — tepat
   * gejala thumbnail 0x0 di panel galeri admin. Respons ini tetap bergerbang
   * sesi, kepemilikan, dan cakupan, serta `private, no-store`; membukanya untuk
   * disematkan TIDAK membocorkan apa pun ke pihak ketiga karena cookie sesi
   * `SameSite=lax` tidak ikut pada permintaan lintas-situs.
   */
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  return res.sendFile(absolute, (error) => {
    if (error && !res.headersSent)
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Berkas gambar tidak tersedia.' } });
  });
};

