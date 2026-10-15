import { CmsRole, MembershipChangeKind, MembershipChangeSource, Prisma } from '@prisma/client';
import { ApiError, type ApiErrorCode } from '../lib/api-error';
import { prisma } from '../lib/prisma';
import { CmsSession } from '../middlewares/cms-session.middleware';
import {
  ADMIN_CORRECTION_ACTIONS,
  ADMIN_CORRECTION_AUTHORITY,
  ADMIN_CORRECTION_ENTITY,
  ADMIN_CORRECTION_REQUIRED_LIFECYCLE,
  CORRECTION_REQUIRED_PUBLICATION,
  CORRECTION_SUMMARY_TEXT_MAX,
  CORRECTION_TARGET_ENTITY,
  awardeeCorrectionBaseline,
  assertCorrectionMetadataSafe,
  changedCorrectionRows,
  correctionAuditDiff,
  correctionBaselineMatches,
  correctionDiffSummary,
  decideAdminCorrectionMutation,
  decideAdminCorrectionStart,
  normalizeCorrectionReason,
  programCorrectionBaseline,
  reduceAdminCorrectionEvents,
  summarizeCorrectionFields,
  summarizeCorrectionText,
  type AdminCorrectionEventRow,
  type AdminCorrectionKind,
  type AdminCorrectionRecord,
  type CorrectionDiffRow,
} from '../domain/admin-correction';
import {
  approveMembershipChangesTx,
  cancelMembershipChangesTx,
  saveMembershipChangeTx,
  submitMembershipChangesTx,
} from './membership-change.service';
import {
  publishProgramRevision,
  saveProgramRevisionForCorrectionTx,
  submitProgramRevisionForCorrectionTx,
} from '../controllers/program.controller';

/*
 * ============================================================================
 * Koreksi Admin Global pada periode tertutup (T14 / issue #128)
 * ============================================================================
 *
 * Masalah yang dijawab berkas ini: Admin Global memegang SATU akun lintas tahun,
 * dan kadang data periode tertutup perlu diperbaiki. Membuka kembali Periode
 * bukan jawabannya, dan memberi sekretaris hak tulis juga bukan.
 *
 * Pendekatannya: koreksi TIDAK menulis baris live secara langsung. Ia menyusun
 * USULAN lewat jalur yang sudah ada — T07 untuk Awardee, T12 untuk Program
 * Kerja — lalu menerapkannya sebagai satu keputusan eksplisit beralasan. Dengan
 * begitu seluruh pagar yang sudah berlaku (batas publikasi, versi usang,
 * promosi atomik, keamanan unggahan) tetap bekerja; tidak ada jalur kedua yang
 * bisa menyimpang dari jalur biasa.
 *
 * Jejak koreksi hidup sebagai baris `AuditEvent` ber-entity ADMIN_CORRECTION,
 * dikelompokkan oleh `correctionId` (yang menjadi `entityId`). Tidak ada tabel
 * baru: audit sudah menjadi tempat keputusan beralasan dicatat, dan tabel kedua
 * berarti dua sumber kebenaran untuk satu keputusan.
 *
 * KOREKSI TIDAK PERNAH:
 *  - mengubah `lifecycleStatus` CLOSED menjadi OPEN;
 *  - mengganti akun Admin atau menambah akun/penugasan/hak tulis sekretaris;
 *  - menerbitkan record yang belum pernah terbit;
 *  - menyentuh baris live sebelum commit berhasil.
 */

type Database = Prisma.TransactionClient;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const validationError = (message: string, fields?: Record<string, string[]>) =>
  new ApiError('VALIDATION_ERROR', message, 400, fields);

/** Koreksi hanya untuk Admin Global; tidak ada peran lain yang dapat memicunya. */
const assertCorrectionAuthority = (session: CmsSession): void => {
  if (session.cmsAccount.role !== ADMIN_CORRECTION_AUTHORITY)
    throw new ApiError(
      'FORBIDDEN',
      'Hanya Admin Global yang dapat melakukan koreksi data historis pada periode tertutup.',
      403,
    );
};

/**
 * Kode galat yang dikenal `ApiError`.
 *
 * Himpunannya dinyatakan sebagai `Set<string>` supaya pemeriksaan keanggotaan
 * menerima nilai `string` apa pun dari domain. Array `as const` akan
 * menyempitkan parameter `includes` ke union literalnya, sehingga kode dari
 * domain yang bertipe `string` tidak dapat diperiksa tanpa cast yang justru
 * melepas gunanya.
 */
const KNOWN_ERROR_CODES = new Set<string>([
  'VALIDATION_ERROR',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
]);

const refuseWith = (decision: {
  ok: boolean;
  status?: number;
  code?: string;
  message?: string;
}): void => {
  if (decision.ok) return;
  /*
   * Kode dari domain bertipe `string` supaya domain tidak bergantung pada tipe
   * HTTP. Di sini ia dipersempit ke himpunan kode yang memang dikenal
   * `ApiError`, dan kode tak dikenal menjadi CONFLICT — bukan diteruskan apa
   * adanya, yang akan membuat galat 500 dari lapisan respons.
   */
  const code = (
    decision.code && KNOWN_ERROR_CODES.has(decision.code) ? decision.code : 'CONFLICT'
  ) as ApiErrorCode;
  throw new ApiError(code, decision.message ?? 'Koreksi ditolak.', decision.status ?? 409);
};

/**
 * Field Awardee yang boleh dikoreksi.
 *
 * Sengaja SAMA dengan field usulan T07: Divisi boleh dipindah, sedangkan status
 * publikasi TIDAK — itu keputusan penerbitan, bukan koreksi data.
 */
const AWARDEE_CORRECTABLE_FIELDS = ['name', 'position', 'studyProgram', 'divisionId'] as const;

/**
 * Field Program Kerja yang boleh dikoreksi.
 *
 * Sama dengan kontrak tulis T09 supaya sanitizer, batas panjang, dan aturan
 * jadwal yang sudah ada tetap dipakai — bukan aturan kedua yang bisa berbeda.
 */
const PROGRAM_CORRECTABLE_FIELDS = [
  'title',
  'description',
  'objectives',
  'format',
  'scheduleMode',
  'startDate',
  'endDate',
  'dateLabel',
  'kpiTukTarget',
  'dampak',
  'evaluasi',
] as const;

/**
 * Baca payload koreksi secara ketat.
 *
 * Field yang tidak dikenal DITOLAK, bukan diabaikan: koreksi yang diam-diam
 * membuang field berarti operator melihat "berhasil" untuk perubahan yang tidak
 * pernah terjadi.
 */
const readPayload = (raw: unknown, allowed: readonly string[]): Record<string, unknown> => {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw validationError('Isi koreksi harus berupa objek.', { payload: ['INVALID'] });
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowed.includes(key))
      throw validationError(`Field "${key}" tidak dapat dikoreksi pada jalur koreksi ini.`, {
        [key]: ['NOT_CORRECTABLE'],
      });
    out[key] = value;
  }
  return out;
};

/* -------------------------------------------------------------------------- */
/* Jejak: tulis dan baca                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Tulis satu peristiwa koreksi ke audit.
 *
 * `assertCorrectionMetadataSafe` dipanggil DI SINI, bukan di pemanggil: satu
 * tempat berarti tidak ada jalur yang dapat melewatkannya, dan metadata yang
 * membawa kredensial atau kunci storage privat gagal keras alih-alih tersimpan.
 */
const writeCorrectionEvent = async (
  db: Database,
  correctionId: string,
  session: CmsSession,
  input: {
    action: string;
    oldStatus: string | null;
    newStatus: string;
    scope: { commissariatId: string; periodId: string; divisionId?: string | null };
    metadata: Record<string, unknown>;
  },
): Promise<void> => {
  assertCorrectionMetadataSafe(input.metadata);
  await db.auditEvent.create({
    data: {
      cmsAccountId: session.cmsAccount.id,
      action: input.action,
      entity: ADMIN_CORRECTION_ENTITY,
      entityId: correctionId,
      oldStatus: input.oldStatus,
      newStatus: input.newStatus,
      commissariatId: input.scope.commissariatId,
      periodId: input.scope.periodId,
      divisionId: input.scope.divisionId ?? null,
      metadata: {
        correctionId,
        accountName: session.cmsAccount.user?.name ?? null,
        ...input.metadata,
      } as Prisma.InputJsonValue,
    },
  });
};

const CORRECTION_SELECT = {
  id: true,
  action: true,
  entityId: true,
  cmsAccountId: true,
  commissariatId: true,
  periodId: true,
  divisionId: true,
  oldStatus: true,
  newStatus: true,
  createdAt: true,
  metadata: true,
} as const;

const readCorrectionEvents = async (
  db: Database | typeof prisma,
  correctionId: string,
): Promise<AdminCorrectionEventRow[]> =>
  (await db.auditEvent.findMany({
    where: { entity: ADMIN_CORRECTION_ENTITY, entityId: correctionId },
    select: CORRECTION_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })) as unknown as AdminCorrectionEventRow[];

/**
 * Susun satu record koreksi lengkap dari peristiwanya.
 *
 * "Keadaan sekarang" dihitung dari urutan peristiwa oleh fungsi murni
 * `reduceAdminCorrectionEvents`, sehingga pembacaan ini dapat diuji tanpa
 * database dan tidak dapat menyimpang dari bentuk yang dipakai UI.
 */
const buildCorrectionRecord = async (
  db: Database | typeof prisma,
  correctionId: string,
): Promise<AdminCorrectionRecord | null> => {
  const rows = await readCorrectionEvents(db, correctionId);
  const record = reduceAdminCorrectionEvents(rows)[0] ?? null;
  return record && record.correctionId === correctionId ? record : null;
};

/**
 * Riwayat koreksi satu scope.
 *
 * Dibatasi per scope (Komisariat–Periode) supaya halaman koreksi tidak pernah
 * menampilkan riwayat Komisariat lain; `take` menjaga query tetap terbatas pada
 * database yang sudah berjalan lama.
 */
export const listAdminCorrections = async (
  session: CmsSession,
  query: { commissariatId?: string; periodId?: string; limit?: number } = {},
) => {
  assertCorrectionAuthority(session);
  const commissariatId = text(query.commissariatId);
  const periodId = text(query.periodId);
  const take = Math.min(Math.max(Number(query.limit) || 50, 1), 200);

  const where: Prisma.AuditEventWhereInput = {
    entity: ADMIN_CORRECTION_ENTITY,
    action: ADMIN_CORRECTION_ACTIONS.STARTED,
  };
  if (commissariatId) where.commissariatId = commissariatId;
  if (periodId) where.periodId = periodId;

  const starters = await prisma.auditEvent.findMany({
    where,
    select: { entityId: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
  });
  const ids = starters.map((row) => row.entityId).filter((id): id is string => Boolean(id));
  if (!ids.length) return { items: [] as AdminCorrectionRecord[], filters: { commissariatId: commissariatId || null, periodId: periodId || null } };

  const rows = (await prisma.auditEvent.findMany({
    where: { entity: ADMIN_CORRECTION_ENTITY, entityId: { in: ids } },
    select: CORRECTION_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })) as unknown as AdminCorrectionEventRow[];

  const order = new Map(ids.map((id, index) => [id, index]));
  const items = reduceAdminCorrectionEvents(rows).sort(
    (left, right) =>
      (order.get(left.correctionId) ?? 0) - (order.get(right.correctionId) ?? 0),
  );
  return {
    items,
    filters: { commissariatId: commissariatId || null, periodId: periodId || null },
  };
};

export const getAdminCorrection = async (session: CmsSession, correctionId: string) => {
  assertCorrectionAuthority(session);
  const record = await buildCorrectionRecord(prisma, correctionId);
  if (!record) throw new ApiError('NOT_FOUND', 'Koreksi tidak ditemukan.', 404);
  return record;
};

/**
 * Data yang BOLEH dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * Dipakai layar Admin untuk memilih target, dan sengaja hanya menawarkan baris
 * yang SUDAH `PUBLISHED`: koreksi memperbaiki yang sudah tayang, dan daftar ini
 * tidak boleh menawarkan sesuatu yang akan ditolak server. Draft yang tertinggal
 * bukan urusan koreksi — itu urusan inventaris penutupan Periode (T02).
 *
 * Token baseline dihitung SERVER dari keadaan sekarang. Layar hanya meneruskan
 * nilai yang dibacanya; ia tidak pernah mengarang token, dan server tetap
 * membandingkannya sendiri saat koreksi dimulai.
 */
export const listAdminCorrectionTargets = async (
  session: CmsSession,
  input: { periodId: string; kind?: string },
) => {
  assertCorrectionAuthority(session);
  const periodId = text(input.periodId);
  if (!periodId) throw validationError('Periode koreksi wajib disebut.', { periodId: ['REQUIRED'] });

  const period = await prisma.period.findUnique({
    where: { id: periodId },
    select: {
      id: true,
      label: true,
      lifecycleStatus: true,
      closedAt: true,
      commissariatId: true,
      commissariat: { select: { name: true, slug: true } },
    },
  });
  if (!period) throw new ApiError('NOT_FOUND', 'Periode koreksi tidak ditemukan.', 404);

  /*
   * Periode terbuka ditolak di sini juga, dengan pesan yang menyebut alur yang
   * benar: operator yang salah tempat harus tahu ke mana, bukan sekadar ditolak.
   */
  if (period.lifecycleStatus !== ADMIN_CORRECTION_REQUIRED_LIFECYCLE)
    throw new ApiError(
      'CONFLICT',
      'Koreksi Admin hanya berlaku untuk Periode yang sudah ditutup. Periode ini masih terbuka: pakai alur review biasa (persetujuan atau revisi).',
      409,
    );

  const kind = text(input.kind);
  const wantAwardee = kind !== 'PROGRAM';
  const wantProgram = kind !== 'AWARDEE';

  const [memberships, programs] = await Promise.all([
    wantAwardee
      ? prisma.membership.findMany({
          where: {
            periodId,
            commissariatId: period.commissariatId,
            publicationStatus: CORRECTION_REQUIRED_PUBLICATION,
          },
          select: {
            id: true,
            name: true,
            position: true,
            studyProgram: true,
            contentVersion: true,
            publicationStatus: true,
            membershipStatus: true,
            division: { select: { name: true } },
            /*
             * Usulan aktif dilaporkan apa adanya. Koreksi atas baris yang sudah
             * punya usulan aktif akan ditolak 409 oleh klaim unik T07, dan
             * operator harus tahu SEBELUM menekan tombol, bukan sesudah.
             */
            changes: {
              where: { activeMembershipKey: { not: null }, cancelledAt: null },
              select: { id: true, status: true, source: true },
              take: 1,
            },
          },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: 500,
        })
      : Promise.resolve([]),
    wantProgram
      ? prisma.programKerja.findMany({
          where: {
            periodId,
            commissariatId: period.commissariatId,
            publicationStatus: CORRECTION_REQUIRED_PUBLICATION,
          },
          select: {
            id: true,
            namaProker: true,
            divisi: true,
            publicationStatus: true,
            executionStatus: true,
            updatedAt: true,
            revisions: {
              where: { activeClaimKey: { not: null }, cancelledAt: null },
              select: { id: true, publicationStatus: true },
              take: 1,
            },
          },
          orderBy: [{ namaProker: 'asc' }, { id: 'asc' }],
          take: 500,
        })
      : Promise.resolve([]),
  ]);

  return {
    period: {
      id: period.id,
      label: period.label,
      lifecycleStatus: period.lifecycleStatus,
      closedAt: period.closedAt,
      commissariatId: period.commissariatId,
      commissariatName: period.commissariat.name,
      commissariatSlug: period.commissariat.slug,
    },
    awardees: memberships.map((row) => ({
      id: row.id,
      label: row.name,
      subtitle: `${row.position} · ${row.division?.name ?? 'tanpa divisi'}`,
      studyProgram: row.studyProgram,
      membershipStatus: row.membershipStatus,
      publicationStatus: row.publicationStatus,
      contentVersion: row.contentVersion,
      baselineVersion: awardeeCorrectionBaseline(row.contentVersion),
      activeProposal: row.changes[0]
        ? { id: row.changes[0].id, status: row.changes[0].status, source: row.changes[0].source }
        : null,
    })),
    programs: programs.map((row) => ({
      id: row.id,
      label: row.namaProker,
      subtitle: `${row.divisi} · pelaksanaan ${row.executionStatus}`,
      divisi: row.divisi,
      publicationStatus: row.publicationStatus,
      /*
       * Status pelaksanaan DIBACA dan DITAMPILKAN supaya operator melihat bahwa
       * koreksi tidak mengubahnya — koreksi tidak pernah masuk ke kolom ini.
       */
      executionStatus: row.executionStatus,
      baselineVersion: programCorrectionBaseline(row.updatedAt),
      activeRevision: row.revisions[0]
        ? { id: row.revisions[0].id, publicationStatus: row.revisions[0].publicationStatus }
        : null,
    })),
  };
};

/* -------------------------------------------------------------------------- */
/* Target                                                                     */
/* -------------------------------------------------------------------------- */

type TargetFacts = {
  id: string;
  label: string;
  commissariatId: string;
  periodId: string | null;
  publicationStatus: string;
  currentBaselineVersion: string;
  before: Record<string, unknown>;
};

const isoDate = (value: Date | null | undefined): string | null =>
  value ? value.toISOString().slice(0, 10) : null;

const loadAwardeeTarget = async (db: Database, targetId: string): Promise<TargetFacts | null> => {
  const row = await db.membership.findUnique({
    where: { id: targetId },
    select: {
      id: true,
      name: true,
      position: true,
      studyProgram: true,
      divisionId: true,
      publicationStatus: true,
      contentVersion: true,
      commissariatId: true,
      periodId: true,
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    label: row.name,
    commissariatId: row.commissariatId,
    periodId: row.periodId,
    publicationStatus: row.publicationStatus,
    currentBaselineVersion: awardeeCorrectionBaseline(row.contentVersion),
    before: {
      name: row.name,
      position: row.position,
      studyProgram: row.studyProgram,
      divisionId: row.divisionId,
      contentVersion: row.contentVersion,
    },
  };
};

const loadProgramTarget = async (db: Database, targetId: string): Promise<TargetFacts | null> => {
  const row = await db.programKerja.findUnique({
    where: { id: targetId },
    select: {
      id: true,
      namaProker: true,
      deskripsiProker: true,
      objectives: true,
      formatPelaksanaan: true,
      scheduleMode: true,
      startDate: true,
      endDate: true,
      dateLabel: true,
      kpiTukTarget: true,
      dampak: true,
      evaluasi: true,
      publicationStatus: true,
      updatedAt: true,
      commissariatId: true,
      periodId: true,
    },
  });
  if (!row) return null;
  const before = {
    title: row.namaProker,
    description: row.deskripsiProker,
    objectives: Array.isArray(row.objectives) ? (row.objectives as string[]) : [],
    format: row.formatPelaksanaan,
    scheduleMode: row.scheduleMode ?? null,
    startDate: isoDate(row.startDate),
    endDate: isoDate(row.endDate),
    dateLabel: row.dateLabel ?? null,
    kpiTukTarget: row.kpiTukTarget ?? null,
    dampak: row.dampak ?? null,
    evaluasi: row.evaluasi ?? null,
  };
  return {
    id: row.id,
    label: row.namaProker,
    commissariatId: row.commissariatId,
    periodId: row.periodId ?? null,
    publicationStatus: row.publicationStatus,
    currentBaselineVersion: programCorrectionBaseline(row.updatedAt),
    before,
  };
};

const loadTarget = (db: Database, kind: AdminCorrectionKind, targetId: string) =>
  kind === 'AWARDEE' ? loadAwardeeTarget(db, targetId) : loadProgramTarget(db, targetId);

const norm = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value).trim();

/**
 * Susun "sesudah" dari "sebelum" + payload koreksi.
 *
 * Field yang TIDAK dikirim berarti TIDAK berubah (`undefined`), bukan menjadi
 * kosong. Itu yang membuat koreksi sebagian aman: mengoreksi satu field tidak
 * menghapus field lain.
 */
const applyAwardeePayload = (
  before: Record<string, unknown>,
  payload: Record<string, unknown>,
): Record<string, unknown> => {
  const next = { ...before };
  if ('name' in payload) {
    const name = norm(payload.name);
    if (!name || name.length > 160)
      throw validationError('Nama Awardee wajib diisi (maksimal 160 karakter).', {
        name: ['INVALID'],
      });
    next.name = name;
  }
  if ('position' in payload) {
    const position = norm(payload.position);
    if (!position || position.length > 120)
      throw validationError('Jabatan wajib diisi (maksimal 120 karakter).', {
        position: ['INVALID'],
      });
    next.position = position;
  }
  if ('studyProgram' in payload) {
    const studyProgram = norm(payload.studyProgram);
    if (!studyProgram || studyProgram.length > 160)
      throw validationError('Program studi wajib diisi (maksimal 160 karakter).', {
        studyProgram: ['INVALID'],
      });
    next.studyProgram = studyProgram;
  }
  if ('divisionId' in payload) {
    const divisionId = payload.divisionId === null ? null : norm(payload.divisionId);
    next.divisionId = divisionId || null;
  }
  return next;
};

const applyProgramPayload = (
  before: Record<string, unknown>,
  payload: Record<string, unknown>,
): Record<string, unknown> => {
  const next = { ...before };
  const LIMITS: Record<string, [number, string]> = {
    title: [200, 'Judul'],
    description: [8000, 'Deskripsi'],
    format: [60, 'Format pelaksanaan'],
    dateLabel: [200, 'Label jadwal'],
    startDate: [10, 'Tanggal mulai'],
    endDate: [10, 'Tanggal selesai'],
    kpiTukTarget: [4000, 'KPI/Target'],
    dampak: [4000, 'Dampak'],
    evaluasi: [4000, 'Evaluasi'],
  };
  for (const [field, [max, label]] of Object.entries(LIMITS)) {
    if (!(field in payload)) continue;
    const value = norm(payload[field]);
    if (value.length > max)
      throw validationError(`${label} melebihi ${max} karakter.`, { [field]: ['TOO_LONG'] });
    next[field] = value || null;
  }
  if ('scheduleMode' in payload) {
    const mode = norm(payload.scheduleMode);
    if (mode && !['SINGLE', 'RANGE', 'TEXT'].includes(mode))
      throw validationError('Mode jadwal harus SINGLE, RANGE, atau TEXT.', {
        scheduleMode: ['INVALID'],
      });
    next.scheduleMode = mode || null;
  }
  if ('objectives' in payload) {
    const raw = payload.objectives;
    const list = Array.isArray(raw)
      ? raw.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : norm(raw)
          .split('\n')
          .map((item) => item.trim())
          .filter(Boolean);
    if (list.length > 20)
      throw validationError('Tujuan maksimal 20 butir.', { objectives: ['TOO_MANY'] });
    next.objectives = list;
  }
  // Judul dan deskripsi tidak boleh menjadi kosong: koreksi bukan cara
  // mengosongkan data terbit.
  if (!norm(next.title))
    throw validationError('Judul wajib diisi; koreksi tidak mengosongkan judul terbit.', {
      title: ['REQUIRED'],
    });
  if (!norm(next.description))
    throw validationError('Deskripsi wajib diisi; koreksi tidak mengosongkan deskripsi terbit.', {
      description: ['REQUIRED'],
    });
  return next;
};

const buildAwardeeDiff = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  divisionNames: Map<string, string>,
): CorrectionDiffRow[] => {
  const label = (id: unknown) => {
    const value = norm(id);
    return value ? (divisionNames.get(value) ?? value) : '-';
  };
  return (
    [
      ['name', 'Nama', norm(before.name), norm(after.name)],
      ['position', 'Jabatan', norm(before.position), norm(after.position)],
      ['studyProgram', 'Program Studi', norm(before.studyProgram), norm(after.studyProgram)],
      ['divisionId', 'Divisi', label(before.divisionId), label(after.divisionId)],
    ] as const
  ).map(([field, fieldLabel, beforeText, afterText]) => ({
    field,
    label: fieldLabel,
    before: beforeText || '-',
    after: afterText || '-',
    changed: (beforeText || '-') !== (afterText || '-'),
  }));
};

const PROGRAM_FIELD_LABELS: Record<string, string> = {
  title: 'Judul',
  description: 'Deskripsi',
  objectives: 'Tujuan',
  format: 'Format pelaksanaan',
  scheduleMode: 'Mode jadwal',
  startDate: 'Tanggal mulai',
  endDate: 'Tanggal selesai',
  dateLabel: 'Label jadwal',
  kpiTukTarget: 'KPI/Target',
  dampak: 'Dampak',
  evaluasi: 'Evaluasi',
};

const buildProgramDiff = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): CorrectionDiffRow[] =>
  Object.entries(PROGRAM_FIELD_LABELS).map(([field, fieldLabel]) => {
    const beforeText = summarizeCorrectionText(before[field], CORRECTION_SUMMARY_TEXT_MAX) || '-';
    const afterText = summarizeCorrectionText(after[field], CORRECTION_SUMMARY_TEXT_MAX) || '-';
    return { field, label: fieldLabel, before: beforeText, after: afterText, changed: beforeText !== afterText };
  });

const readDivisionNames = async (
  db: Database | typeof prisma,
  commissariatId: string,
  periodId: string,
): Promise<Map<string, string>> => {
  const rows = await db.division.findMany({
    where: { commissariatId, periodId },
    select: { id: true, name: true },
  });
  return new Map(rows.map((row) => [row.id, row.name]));
};

/**
 * Kunci baris Periode dan pastikan statusnya MASIH `CLOSED`.
 *
 * Koreksi hanya sah pada Periode tertutup, jadi guard T02
 * (`assertPeriodMutationAccess`) sengaja TIDAK dipakai di jalur ini — guard itu
 * menolak periode tertutup, dan memakainya akan menolak setiap koreksi. Yang
 * dibutuhkan adalah kebalikannya.
 *
 * Yang tetap WAJIB diambil dari T02 adalah disiplin pengunciannya: baca baris
 * Periode dengan `FOR UPDATE` di dalam transaksi yang sama, dan dengan urutan
 * yang sama (Periode lebih dulu, baru baris target) supaya tidak ada dua
 * transaksi yang saling mengunci dengan urutan terbalik. Tanpa kunci ini,
 * Periode yang dibuka kembali di antara "simpan" dan "terapkan" tetap akan
 * menerima koreksi yang disusun untuk keadaan lama.
 */
const lockClosedPeriodTx = async (db: Database, periodId: string): Promise<void> => {
  if (!periodId)
    throw new ApiError('CONFLICT', 'Scope koreksi tidak lengkap; mulai koreksi baru.', 409);
  const rows = (await db.$queryRawUnsafe(
    'SELECT id, lifecycleStatus FROM Period WHERE id = ? FOR UPDATE',
    periodId,
  )) as Array<{ id: string; lifecycleStatus: string }>;
  const period = rows[0];
  if (!period) throw new ApiError('NOT_FOUND', 'Periode koreksi tidak ditemukan.', 404);
  if (period.lifecycleStatus !== ADMIN_CORRECTION_REQUIRED_LIFECYCLE)
    throw new ApiError(
      'CONFLICT',
      'Periode ini sudah dibuka kembali, jadi koreksi historis tidak lagi berlaku. Perubahan data pada periode terbuka memakai alur review biasa.',
      409,
    );
};

/* -------------------------------------------------------------------------- */
/* 1. Mulai koreksi                                                           */
/* -------------------------------------------------------------------------- */

export type StartAdminCorrectionInput = {
  kind?: unknown;
  commissariatId?: unknown;
  periodId?: unknown;
  targetId?: unknown;
  baselineVersion?: unknown;
  reason?: unknown;
};

/**
 * Mulai satu koreksi.
 *
 * Yang ditulis hanyalah PEMBUKAAN jejak: identitas koreksi, wewenang, scope,
 * target, baseline, dan alasan. Belum ada satu pun baris data yang berubah —
 * justru itu intinya, supaya "koreksi dimulai" tidak pernah berarti "data sudah
 * berubah".
 *
 * Catatan penting: guard "periode harus terbuka" milik T02 SENGAJA tidak
 * dipanggil di sini, karena justru akan menolak setiap koreksi. Yang
 * menggantikannya adalah `decideAdminCorrectionStart`, yang menuntut periode
 * berstatus CLOSED dan peran Admin Global. Tidak ada jalur lain yang dapat
 * memulai koreksi.
 */
export const startAdminCorrection = async (
  session: CmsSession,
  input: StartAdminCorrectionInput,
): Promise<AdminCorrectionRecord> => {
  assertCorrectionAuthority(session);

  const kind = text(input.kind) as AdminCorrectionKind;
  if (kind !== 'AWARDEE' && kind !== 'PROGRAM')
    throw validationError('Jenis koreksi harus AWARDEE atau PROGRAM.', { kind: ['INVALID_KIND'] });

  const targetId = text(input.targetId);
  if (!targetId) throw validationError('Data yang dikoreksi wajib disebut.', { targetId: ['REQUIRED'] });

  const reason = normalizeCorrectionReason(input.reason);
  const periodId = text(input.periodId);
  if (!periodId) throw validationError('Periode koreksi wajib disebut.', { periodId: ['REQUIRED'] });

  return prisma.$transaction(async (tx) => {
    const period = await tx.period.findUnique({
      where: { id: periodId },
      select: { id: true, label: true, commissariatId: true, lifecycleStatus: true },
    });
    const target = await loadTarget(tx, kind, targetId);

    refuseWith(
      decideAdminCorrectionStart({
        actorRole: session.cmsAccount.role,
        kind,
        period,
        requestedCommissariatId: text(input.commissariatId) || null,
        target,
        requestedBaselineVersion: text(input.baselineVersion),
      }),
    );

    const correctionId = `KLPC-${kind}-${targetId}-${Date.now().toString(36)}`;
    const divisionNames = await readDivisionNames(tx, period!.commissariatId, period!.id);

    await writeCorrectionEvent(tx, correctionId, session, {
      action: ADMIN_CORRECTION_ACTIONS.STARTED,
      oldStatus: null,
      newStatus: 'STARTED',
      scope: { commissariatId: period!.commissariatId, periodId: period!.id },
      metadata: {
        kind,
        authority: ADMIN_CORRECTION_AUTHORITY,
        reason,
        baselineVersion: target!.currentBaselineVersion,
        scope: {
          commissariatId: period!.commissariatId,
          periodId: period!.id,
          periodLabel: period!.label,
          lifecycleStatus: period!.lifecycleStatus,
        },
        target: {
          entity: CORRECTION_TARGET_ENTITY[kind],
          id: target!.id,
          label: target!.label,
        },
        staged: { proposalId: null, revisionId: null, editVersion: null, stagedVersion: '', publicationStatus: null },
        before: summarizeCorrectionFields(target!.before),
        after: summarizeCorrectionFields(target!.before),
        diff: [],
        divisionNames: Object.fromEntries(divisionNames),
      },
    });

    const record = await buildCorrectionRecord(tx, correctionId);
    if (!record) throw new ApiError('CONFLICT', 'Koreksi gagal dibuka; coba lagi.', 409);
    return record;
  });
};

/* -------------------------------------------------------------------------- */
/* 2. Simpan (menyusun usulan, belum menerapkan)                              */
/* -------------------------------------------------------------------------- */

export type SaveAdminCorrectionInput = {
  reason?: unknown;
  payload?: unknown;
  baselineVersion?: unknown;
};

/**
 * Susun isi koreksi sebagai USULAN.
 *
 * Untuk Awardee, usulan dibuat lewat `saveMembershipChangeTx` (T07); untuk
 * Program, koreksi disimpan sebagai perubahan yang akan diterapkan oleh T12 saat
 * commit. Yang penting: pada langkah ini BELUM ada perubahan pada data terbit.
 */
export const saveAdminCorrection = async (
  session: CmsSession,
  correctionId: string,
  input: SaveAdminCorrectionInput,
): Promise<AdminCorrectionRecord> => {
  assertCorrectionAuthority(session);

  return prisma.$transaction(async (tx) => {
    const existing = await buildCorrectionRecord(tx, correctionId);
    if (!existing) throw new ApiError('NOT_FOUND', 'Koreksi tidak ditemukan.', 404);

    refuseWith(
      decideAdminCorrectionMutation({
        actorRole: session.cmsAccount.role,
        outcome: existing.outcome,
        action: 'save',
      }),
    );

    const scope = {
      commissariatId: existing.scope.commissariatId ?? '',
      periodId: existing.scope.periodId ?? '',
    };
    if (!scope.commissariatId || !scope.periodId)
      throw new ApiError('CONFLICT', 'Scope koreksi tidak lengkap; mulai koreksi baru.', 409);

    /*
     * Kunci baris Periode dan pastikan statusnya MASIH `CLOSED` — sama seperti
     * saat menerapkan. Periode yang dibuka kembali di antara "mulai" dan
     * "simpan" harus menghentikan koreksi di sini, bukan menunggu sampai
     * commit, karena perubahan pada periode terbuka adalah urusan alur review
     * biasa.
     */
    await lockClosedPeriodTx(tx, scope.periodId);

    const reason = input.reason === undefined ? existing.reason : normalizeCorrectionReason(input.reason);
    const target = await loadTarget(tx, existing.kind, existing.target.id);
    if (!target) throw new ApiError('NOT_FOUND', 'Data yang dikoreksi tidak ditemukan lagi.', 404);

    /*
     * Baseline diperiksa ULANG di sini: antara "mulai" dan "simpan" orang lain
     * bisa saja sudah mengubah data, dan menyimpan di atas baseline lama akan
     * menimpa perubahan yang lebih baru. Membandingkan token membuat keadaan itu
     * menjadi konflik yang dapat dipulihkan, bukan penimpaan diam-diam.
     */
    const requested = text(input.baselineVersion) || existing.baselineVersion;
    if (
      !correctionBaselineMatches(requested, target.currentBaselineVersion) &&
      requested !== existing.baselineVersion
    )
      throw new ApiError(
        'CONFLICT',
        'Data ini sudah berubah sejak dimuat. Muat ulang data terbaru lalu ulangi koreksi.',
        409,
      );

    const allowed = existing.kind === 'AWARDEE' ? AWARDEE_CORRECTABLE_FIELDS : PROGRAM_CORRECTABLE_FIELDS;
    const payload = readPayload(input.payload, allowed);
    const before = target.before;
    const after =
      existing.kind === 'AWARDEE'
        ? applyAwardeePayload(before, payload)
        : applyProgramPayload(before, payload);

    const divisionNames = await readDivisionNames(tx, scope.commissariatId, scope.periodId);
    const diff =
      existing.kind === 'AWARDEE'
        ? buildAwardeeDiff(before, after, divisionNames)
        : buildProgramDiff(before, after);

    if (changedCorrectionRows(diff).length === 0)
      throw validationError('Tidak ada perubahan: koreksi ini tidak mengubah apa pun.', {
        payload: ['NO_CHANGE'],
      });

    /*
     * Awadee memakai jalur usulan T07 APA ADANYA; Program Kerja memakai jalur
     * revisi T12 APA ADANYA. Keduanya menyimpan sebagai USULAN, dan baris live
     * tetap tidak tersentuh sampai commit — itu yang membuat "koreksi tersimpan"
     * tidak pernah berarti "data sudah berubah".
     */
    let proposalId: string | null = null;
    let revisionId: string | null = null;
    if (existing.kind === 'AWARDEE') {
      const saved = await saveMembershipChangeTx(tx, session, {
        // Koreksi Admin adalah mutasi manual yang terotorisasi; sumbernya
        // tetap MANUAL karena tidak berasal dari berkas impor.
        source: MembershipChangeSource.MANUAL,
        kind: MembershipChangeKind.UPDATE,
        membershipId: target.id,
        fields: {
          name: norm(after.name),
          position: norm(after.position),
          studyProgram: norm(after.studyProgram),
          divisionId: (norm(after.divisionId) || null) as string | null,
        },
      });
      proposalId = saved.id;
    } else {
      /*
       * Revisi T12 dibuat/diperbarui lewat seam yang sudah diekspor controller.
       * Revisi inilah yang nanti dipromosikan secara atomik (isi + galeri/cover
       * + Proposal/LPJ) saat koreksi diterapkan; berkas ini tidak menulis baris
       * Program Kerja sendiri.
       */
      revisionId = await saveProgramRevisionForCorrectionTx(tx, session, {
        programKerjaId: target.id,
        existingRevisionId: existing.staged.revisionId,
        after,
      });
    }

    await writeCorrectionEvent(tx, correctionId, session, {
      action: ADMIN_CORRECTION_ACTIONS.SAVED,
      oldStatus: 'STARTED',
      newStatus: 'SAVED',
      scope: {
        ...scope,
        divisionId:
          existing.kind === 'AWARDEE'
            ? ((norm(after.divisionId) || null) as string | null)
            : null,
      },
      metadata: {
        kind: existing.kind,
        reason,
        // Diff yang masuk audit MEMBUANG baris galeri/cover/dokumen dan
        // digantikan hitungan: audit tidak menjadi salinan kedua data, dan
        // tidak pernah menyajikan path dokumen privat.
        diff: correctionAuditDiff(diff),
        changedFields: changedCorrectionRows(diff).map((row) => row.field),
        summary: correctionDiffSummary(diff),
        before: summarizeCorrectionFields(before),
        after: summarizeCorrectionFields(after),
        staged: {
          proposalId,
          revisionId,
          editVersion: null,
          stagedVersion: target.currentBaselineVersion,
          publicationStatus: CORRECTION_REQUIRED_PUBLICATION,
        },
      },
    });

    const record = await buildCorrectionRecord(tx, correctionId);
    if (!record) throw new ApiError('CONFLICT', 'Koreksi gagal disimpan; coba lagi.', 409);
    return record;
  });
};

/* -------------------------------------------------------------------------- */
/* 3. Terapkan (satu keputusan eksplisit)                                     */
/* -------------------------------------------------------------------------- */

/**
 * Terapkan koreksi.
 *
 * Inilah satu-satunya langkah yang mengubah data. Untuk Awardee, usulan DRAFT
 * diajukan lalu langsung dipromosikan lewat `approveMembershipChangesTx` — jalur
 * T07 yang sama dengan alur biasa, termasuk kenaikan `contentVersion` dan audit
 * T07. Untuk Program, koreksi diterapkan lewat jalur revisi T12.
 *
 * Admin yang sama boleh memutuskan koreksinya sendiri: tidak ada syarat
 * "empat mata", sesuai keputusan pengguna. Yang menggantikan pengamanan itu
 * adalah alasan wajib dan jejak audit yang tidak dapat ditimpa.
 */
export const commitAdminCorrection = async (
  session: CmsSession,
  correctionId: string,
): Promise<AdminCorrectionRecord> => {
  assertCorrectionAuthority(session);

  return prisma.$transaction(async (tx) => {
    const existing = await buildCorrectionRecord(tx, correctionId);
    if (!existing) throw new ApiError('NOT_FOUND', 'Koreksi tidak ditemukan.', 404);

    refuseWith(
      decideAdminCorrectionMutation({
        actorRole: session.cmsAccount.role,
        outcome: existing.outcome,
        action: 'commit',
      }),
    );

    /*
     * "Sudah disimpan" dikenali dari OUTCOME yang dihitung reducer domain:
     * `SAVED` berarti ada perubahan tersimpan yang belum diterapkan. Memakai
     * penanda lain (mis. `stagedVersion` terisi) akan menyimpang dari record
     * yang dilihat UI, dan UI-lah yang memutuskan tombol "Terapkan" muncul.
     */
    if (existing.outcome !== 'SAVED')
      throw new ApiError(
        'CONFLICT',
        'Koreksi ini belum punya perubahan tersimpan. Simpan perubahannya lebih dulu, lalu terapkan.',
        409,
      );

    const scope = {
      commissariatId: existing.scope.commissariatId ?? '',
      periodId: existing.scope.periodId ?? '',
    };

    /*
     * Kunci baris Periode dan periksa ULANG statusnya.
     *
     * Koreksi memang hanya sah pada Periode TERTUTUP, jadi guard T02
     * (`assertPeriodMutationAccess`, yang menolak periode tertutup) SENGAJA
     * tidak dipakai — memakainya akan menolak setiap koreksi. Yang dibutuhkan
     * di sini justru kebalikannya: kunci baris Periode lalu pastikan statusnya
     * MASIH `CLOSED`. Tanpa ini, Periode yang dibuka kembali di antara "simpan"
     * dan "terapkan" akan tetap menerima koreksi yang ditulis untuk keadaan
     * lama, dan urutan penguncian menyimpang dari T02/T10 (Periode lebih dulu).
     */
    await lockClosedPeriodTx(tx, scope.periodId);

    const target = await loadTarget(tx, existing.kind, existing.target.id);
    if (!target) throw new ApiError('NOT_FOUND', 'Data yang dikoreksi tidak ditemukan lagi.', 404);

    // Baseline diperiksa sekali lagi tepat sebelum menulis: inilah titik tempat
    // dua koreksi bersamaan harus beradu, dan yang kalah harus menerima konflik.
    if (!correctionBaselineMatches(existing.staged.stagedVersion, target.currentBaselineVersion))
      throw new ApiError(
        'CONFLICT',
        'Data ini sudah berubah sejak koreksi disimpan. Muat ulang data terbaru lalu ulangi koreksi.',
        409,
      );

    let applied: Record<string, unknown> = {};
    let divisionId: string | null = null;

    if (existing.kind === 'AWARDEE') {
      const proposalId = existing.staged.proposalId;
      if (!proposalId)
        throw new ApiError('CONFLICT', 'Koreksi ini tidak punya usulan tersimpan.', 409);
      /*
       * Jalur T07 APA ADANYA: usulan diajukan lalu dipromosikan. Promosi inilah
       * yang menaikkan `contentVersion`, menulis status publikasi, dan mencatat
       * audit T07 — berkas ini tidak menulis baris Membership sendiri, sehingga
       * tidak ada jalur update mentah yang melewati pagar T07.
       */
      const submitted = await submitMembershipChangesTx(tx, session, { changeIds: [proposalId] });
      const approved = await approveMembershipChangesTx(tx, session, { changeIds: [proposalId] });
      applied = { proposalId, submitted, approved };
      divisionId = (norm(existing.after.divisionId) || null) as string | null;
    } else {
      /*
       * Koreksi Program Kerja WAJIB lewat jalur revisi T12, dan itu menuntut
       * revisi yang benar-benar ada beserta komponen promosinya (baris program
       * terkunci, baris revisi, seam dokumen T11). Berkas ini tidak menulis
       * baris Program Kerja sendiri: menuliskannya di sini akan menjadi jalur
       * kedua yang melewati promosi atomik dan keamanan unggahan.
       *
       * Karena itu, bila revisinya belum disiapkan, koreksi DITOLAK dengan
       * petunjuk yang dapat dijalankan — bukan diterima lalu tidak melakukan
       * apa-apa. Koreksi yang mengaku berhasil tanpa mengubah data adalah
       * kegagalan yang paling mahal di sini.
       */
      const revisionId = existing.staged.revisionId;
      if (!revisionId)
        throw new ApiError(
          'CONFLICT',
          'Koreksi Program Kerja ini belum punya revisi tersimpan. Simpan perubahannya lebih dulu (langkah Simpan membuat revisi lewat jalur T12), lalu terapkan.',
          409,
        );
      /*
       * LANGKAH ANTARA WAJIB: ajukan revisi (`DRAFT -> SUBMITTED`) sebelum
       * mempromosikannya.
       *
       * Revisi koreksi dibuat sebagai `DRAFT`, sedangkan promosi meminta
       * `PUBLISHED`, dan state machine revisi hanya mengizinkan
       * `DRAFT -> SUBMITTED`. Tanpa langkah ini SETIAP koreksi Program Kerja
       * berakhir 409 "Transisi revisi dari DRAFT ke PUBLISHED tidak diizinkan"
       * dan tidak pernah dapat diterapkan, untuk peran mana pun. Jalur T07
       * (Awardee) di atas melakukan hal setara: ajukan, lalu setujui.
       */
      await submitProgramRevisionForCorrectionTx(tx, session, revisionId);
      /*
       * PROMOSI ATOMIK T12. Inilah yang benar-benar menulis data: isi Program
       * Kerja, galeri/cover, dan dokumen privat naik bersamaan di dalam
       * transaksi ini, dan versi lama diarsipkan. Berkas ini tidak menulis baris
       * Program Kerja sendiri — itulah yang menjaga "perubahan hanya
       * dipromosikan setelah commit berhasil" dan mencegah jalur kedua yang
       * melewati keamanan unggahan.
       */
      const outcome = await publishProgramRevision(
        tx,
        session,
        revisionId,
        target.id,
        // Koreksi sudah mengunci baris Periode dan memastikan statusnya CLOSED;
        // gerbang T02 tidak dipanggil karena ia justru menolak periode tertutup.
        { periodGuard: 'caller-locked' },
      );
      applied = {
        revisionId,
        archivedRevisionId: outcome.archivedRevisionId,
        promotedMedia: outcome.promotedMediaIds.length,
        retainedMedia: outcome.retainedMediaIds.length,
        promotedArtifacts: outcome.promotedArtifactIds.length,
        supersededArtifacts: outcome.supersededArtifactIds.length,
      };
    }

    await writeCorrectionEvent(tx, correctionId, session, {
      action: ADMIN_CORRECTION_ACTIONS.APPLIED,
      oldStatus: 'PREVIEW_READY',
      newStatus: 'APPLIED',
      scope: { ...scope, divisionId },
      metadata: {
        kind: existing.kind,
        reason: existing.reason,
        applied,
        outcome: 'APPLIED',
        // Ringkasan saja; isi lengkap tetap hidup di baris T07/T12.
        before: existing.before,
        after: existing.after,
        diff: correctionAuditDiff(existing.diff),
        // Fakta eksplisit yang membuktikan koreksi tidak menyentuh hal-hal ini.
        periodReopened: false,
        accountsCreated: 0,
        assignmentsCreated: 0,
        secretaryWriteAccessGranted: false,
      },
    });

    const record = await buildCorrectionRecord(tx, correctionId);
    if (!record) throw new ApiError('CONFLICT', 'Koreksi gagal diterapkan; coba lagi.', 409);
    return record;
  });
};

/* -------------------------------------------------------------------------- */
/* 4. Batalkan                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Batalkan koreksi yang belum diterapkan.
 *
 * Pembatalan tidak pernah menyentuh data. Bila usulan T07 sudah tersimpan,
 * usulan itu dibatalkan pada transaksi yang sama supaya klaim aktifnya dilepas
 * dan memperbaiki data yang sama kembali mungkin dilakukan.
 */
export const cancelAdminCorrection = async (
  session: CmsSession,
  correctionId: string,
  input: { reason?: unknown },
): Promise<AdminCorrectionRecord> => {
  assertCorrectionAuthority(session);

  return prisma.$transaction(async (tx) => {
    const existing = await buildCorrectionRecord(tx, correctionId);
    if (!existing) throw new ApiError('NOT_FOUND', 'Koreksi tidak ditemukan.', 404);

    refuseWith(
      decideAdminCorrectionMutation({
        actorRole: session.cmsAccount.role,
        outcome: existing.outcome,
        action: 'cancel',
      }),
    );

    const reason = normalizeCorrectionReason(
      input.reason ?? `Dibatalkan sebelum diterapkan oleh ${session.cmsAccount.user?.name ?? 'Admin Global'}.`,
    );

    const scope = {
      commissariatId: existing.scope.commissariatId ?? '',
      periodId: existing.scope.periodId ?? '',
    };

    let releasedProposalId: string | null = null;
    if (existing.kind === 'AWARDEE' && existing.staged.proposalId) {
      await cancelMembershipChangesTx(tx, session, {
        changeIds: [existing.staged.proposalId],
        reason,
      });
      releasedProposalId = existing.staged.proposalId;
    }

    await writeCorrectionEvent(tx, correctionId, session, {
      action: ADMIN_CORRECTION_ACTIONS.CANCELLED,
      oldStatus: existing.outcome,
      newStatus: 'CANCELLED',
      scope,
      metadata: {
        kind: existing.kind,
        reason,
        releasedProposalId,
        dataUntouched: true,
      },
    });

    const record = await buildCorrectionRecord(tx, correctionId);
    if (!record) throw new ApiError('CONFLICT', 'Koreksi gagal dibatalkan; coba lagi.', 409);
    return record;
  });
};

/** Ekspor untuk pengujian kontrak: peran yang berwenang. */
export const ADMIN_CORRECTION_AUTHORITY_ROLE = CmsRole.ADMIN_GLOBAL;
