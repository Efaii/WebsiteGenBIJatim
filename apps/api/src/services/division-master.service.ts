import { CmsRole, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';
import { CmsSession } from '../middlewares/cms-session.middleware';
import {
  DIVISION_DUPLICATE_MESSAGE,
  DIVISION_NAME_PROBLEM_MESSAGES,
  DIVISION_RELOCATION_MESSAGE,
  DIVISION_RENAME_CONFLICT_MESSAGE,
  DIVISION_STALE_WRITE_MESSAGE,
  describeDivisionUsage,
  DivisionNameOwner,
  findDivisionNameConflict,
  inspectDivisionName,
  PERIOD_COPY_REJECTION_MESSAGES,
  planDivisionCopy,
  summarizeAccountReadiness,
  validatePeriodCopy,
} from '../domain/master-data';
import { assertScopeAccess } from './cms-scope.service';
import { assertPeriodOpen } from './period-lifecycle.service';

/** Klien baca maupun transaksi sama-sama memenuhi bentuk ini. */
type Database = Prisma.TransactionClient;

/**
 * Kebutuhan baca minimum untuk panel kesiapan.
 *
 * Sengaja sempit supaya fungsi baca dapat memakai klien Prisma biasa tanpa
 * dipaksa berada di dalam transaksi, sementara penulisan tetap wajib memakai
 * `Database` (transaksi pemegang row lock Periode).
 */
type ReadDatabase = Pick<
  Prisma.TransactionClient,
  | 'division'
  | 'membership'
  | 'programKerja'
  | 'cmsAssignment'
  | 'membershipImportAlias'
  | 'membershipImportRow'
  | 'membershipChange'
  | 'profileContent'
>;

/*
 * Orkestrasi master Divisi ber-scope (tiket #117 / T03).
 *
 * Aturan yang berlaku di seluruh berkas ini:
 * - setiap penulisan berada di dalam satu transaksi yang juga memegang row lock
 *   Periode (`assertPeriodOpen`), dan seluruh persistensi memakai `tx` itu;
 * - scope tidak pernah dipercaya dari client: ia diambil dari assignment akun,
 *   kecuali ADMIN_GLOBAL yang memang lintas scope;
 * - Divisi tidak pernah berpindah Komisariat/Periode dan tidak pernah
 *   digabungkan; duplikat ditolak oleh unique index `[commissariatId, periodId, nameKey]`.
 */

export type DivisionScope = { commissariatId: string; periodId: string };

export type DivisionUsageSummary = {
  memberships: number;
  programs: number;
  assignments: number;
  importAliases: number;
  importRows: number;
  membershipChanges: number;
  /** Ringkasan pemakai yang menghalangi penghapusan; `null` bila tidak dipakai. */
  description: string | null;
};

export type DivisionView = {
  id: string;
  name: string;
  /** Kunci normalisasi tersimpan; `null` untuk baris warisan yang belum di-backfill. */
  nameKey: string | null;
  /** Kunci efektif yang dipakai validasi (tersimpan atau turunan dari nama). */
  effectiveNameKey: string;
  commissariatId: string;
  periodId: string;
  usage: DivisionUsageSummary;
  account: { activeAccounts: number };
  /** Jumlah relasi yang menunjuk Divisi ini; `0` berarti aman dihapus. */
  referenceCount: number;
};

const EMPTY_USAGE: DivisionUsageSummary = {
  memberships: 0,
  programs: 0,
  assignments: 0,
  importAliases: 0,
  importRows: 0,
  membershipChanges: 0,
  description: null,
};

export const countDivisionUsage = async (
  db: ReadDatabase,
  divisionId: string,
): Promise<DivisionUsageSummary> => {
  const [memberships, programs, assignments, importAliases, importRows, membershipChanges] =
    await Promise.all([
      db.membership.count({ where: { divisionId } }),
      db.programKerja.count({ where: { divisionId } }),
      // Penugasan yang sudah nonaktif tetap dihitung: histori akun tidak boleh
      // kehilangan rujukan Divisi-nya.
      db.cmsAssignment.count({ where: { divisionId } }),
      db.membershipImportAlias.count({ where: { divisionId } }),
      // `MembershipImportRow.mappedDivisionId` bukan foreign key, jadi baris
      // pratinjau harus dihitung eksplisit agar pemetaan lama tidak menggantung.
      db.membershipImportRow.count({ where: { mappedDivisionId: divisionId } }),
      db.membershipChange.count({ where: { divisionId } }),
    ]);
  return {
    memberships,
    programs,
    assignments,
    importAliases,
    importRows,
    membershipChanges,
    description: describeDivisionUsage({
      memberships,
      programs,
      assignments,
      importAliases,
      importRows,
      membershipChanges,
    }),
  };
};

export const divisionReferenceCount = (usage: DivisionUsageSummary): number =>
  usage.memberships +
  usage.programs +
  usage.assignments +
  usage.importAliases +
  usage.importRows +
  usage.membershipChanges;

const IN_USE_MESSAGE = (name: string, usage: string) =>
  `Divisi "${name}" masih dipakai (${usage}). Pindahkan atau ganti data tersebut lebih dulu; penghapusan Divisi tidak pernah menghapus akun, Awardee, program, pratinjau, pemetaan, atau histori keputusannya.`;

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validasi bentuk ID di transport; nilai bukan UUID tidak pernah sampai ke query. */
export const requireResourceId = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value))
    throw new ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
      [field]: [`${field} harus berupa UUID.`],
    });
  return value;
};

/** Validasi nama Divisi dan kembalikan nama tampilan + kunci normalisasinya. */
export const requireDivisionName = (rawName: unknown, field = 'name') => {
  const inspection = inspectDivisionName(typeof rawName === 'string' ? rawName : '');
  if (inspection.problem) {
    const message = DIVISION_NAME_PROBLEM_MESSAGES[inspection.problem];
    throw new ApiError('VALIDATION_ERROR', message, 400, { [field]: [message] });
  }
  return inspection;
};

/** Akun yang boleh mengelola master Divisi: Admin Global dan Sekretaris umum. */
export const canManageDivisions = (session: CmsSession): boolean =>
  session.cmsAccount.role === CmsRole.ADMIN_GLOBAL ||
  session.cmsAccount.role === CmsRole.SEKRETARIS_UMUM;

export const requireDivisionMasterRole = (session: CmsSession): void => {
  if (!canManageDivisions(session))
    throw new ApiError(
      'FORBIDDEN',
      'Hanya Admin Global dan Sekretaris umum yang boleh mengelola master Divisi. Akun Sekretaris divisi tidak memiliki wewenang master.',
      403,
    );
};

/**
 * Tentukan scope tulis yang sah.
 *
 * Sekretaris umum SELALU memakai periode penugasannya; ID apa pun yang dikirim
 * client diabaikan dan scope yang menyimpang ditolak. Admin Global wajib
 * menyebut scope nyata secara eksplisit karena ia memang lintas komisariat.
 */
export const resolveManageScope = (
  session: CmsSession,
  requested: Partial<DivisionScope>,
): DivisionScope => {
  requireDivisionMasterRole(session);
  const periodId = typeof requested.periodId === 'string' ? requested.periodId : undefined;
  const commissariatId =
    typeof requested.commissariatId === 'string' ? requested.commissariatId : undefined;

  if (session.cmsAccount.role === CmsRole.ADMIN_GLOBAL) {
    if (!periodId || !commissariatId)
      throw new ApiError(
        'VALIDATION_ERROR',
        'Admin Global wajib memilih Komisariat dan Periode secara eksplisit.',
        400,
        {
          periodId: ['Pilih Periode yang akan dikelola.'],
          commissariatId: ['Pilih Komisariat yang akan dikelola.'],
        },
      );
    return { commissariatId, periodId };
  }

  const assignment = session.cmsAccount.assignments[0];
  if (!assignment?.commissariatId || !assignment.periodId)
    throw new ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);
  const assigned: DivisionScope = {
    commissariatId: assignment.commissariatId,
    periodId: assignment.periodId,
  };
  if (
    (periodId && periodId !== assigned.periodId) ||
    (commissariatId && commissariatId !== assigned.commissariatId)
  )
    throw new ApiError(
      'FORBIDDEN',
      'Scope yang diminta berada di luar penugasan akun ini. Master Divisi hanya dapat diubah pada Komisariat–Periode penugasan.',
      403,
    );
  return assigned;
};

/**
 * Scope baca: Admin Global bebas memilih, sekretaris tetap terikat penugasan.
 *
 * Sengaja tidak memakai `assertScopeAccess` untuk Admin Global, tetapi tetap
 * memvalidasi bahwa Periode benar-benar ada supaya tidak ada pembacaan scope
 * yang tidak nyata.
 */
export const resolveReadScope = async (
  session: CmsSession,
  requested: Partial<DivisionScope>,
): Promise<DivisionScope> => {
  requireDivisionMasterRole(session);
  if (session.cmsAccount.role !== CmsRole.ADMIN_GLOBAL) return resolveManageScope(session, requested);

  const periodId = typeof requested.periodId === 'string' ? requested.periodId : undefined;
  if (!periodId)
    throw new ApiError('VALIDATION_ERROR', 'Pilih Periode yang akan diperiksa.', 400, {
      periodId: ['periodId wajib diisi.'],
    });
  const period = await prisma.period.findUnique({
    where: { id: periodId },
    select: { id: true, commissariatId: true },
  });
  if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
  if (
    typeof requested.commissariatId === 'string' &&
    requested.commissariatId !== period.commissariatId
  )
    throw new ApiError(
      'VALIDATION_ERROR',
      'Periode tersebut bukan milik Komisariat yang dipilih.',
      400,
      { periodId: ['Periode milik komisariat lain.'] },
    );
  return { commissariatId: period.commissariatId, periodId: period.id };
};

/**
 * Batasi pencarian ke scope yang boleh dilihat aktor ini.
 *
 * Sekretaris tidak boleh dapat membedakan "Divisi ada di scope lain" (403) dari
 * "Divisi tidak ada" (404); keduanya harus tampak sama. Karena itu pencariannya
 * langsung dibatasi ke penugasan akun, bukan disaring setelah baris terbaca.
 * Admin Global memang lintas scope dan tidak dibatasi.
 */
const scopeFilterFor = (session: CmsSession) => {
  if (session.cmsAccount.role === CmsRole.ADMIN_GLOBAL) return {};
  const assignment = session.cmsAccount.assignments[0];
  // Tanpa penugasan, filter sengaja tidak cocok dengan apa pun sehingga hasilnya
  // 404, bukan pembacaan lintas scope.
  return {
    commissariatId: assignment?.commissariatId ?? '__none__',
    periodId: assignment?.periodId ?? '__none__',
  };
};

/**
 * Batasi pencarian PERIODE ke jangkauan aktor.
 *
 * `scopeFilterFor` sengaja tidak dipakai di sini. Ia menyaring dengan kolom
 * `periodId`, yang dimiliki Divisi/Program/Membership tetapi TIDAK dimiliki
 * Periode: memakainya pada kueri Periode membuat Prisma menolak kueri
 * (`Unknown argument periodId`) sehingga permintaan yang sah gagal sebagai 400.
 *
 * Identitas scope sebuah Periode adalah barisnya sendiri, jadi target hanya
 * cocok bila ia memang periode penugasan aktor. Kunci `id` hanya dikembalikan
 * saat target TIDAK cocok — supaya `id` target yang diminta tetap menang saat
 * cocok, dan hasilnya tetap 404 (bukan 403) saat tidak cocok.
 */
const periodScopeFilterFor = (session: CmsSession, targetPeriodId: string) => {
  if (session.cmsAccount.role === CmsRole.ADMIN_GLOBAL) return {};
  const assignment = session.cmsAccount.assignments[0];
  if (
    !assignment?.periodId ||
    !assignment.commissariatId ||
    assignment.periodId !== targetPeriodId
  )
    return { id: '__none__' };
  return { commissariatId: assignment.commissariatId };
};

/** Scope canonical sebuah Divisi, sudah dibatasi ke jangkauan aktor. */
export const divisionScopeById = async (
  divisionId: string,
  session: CmsSession,
): Promise<DivisionScope> => {
  const division = await prisma.division.findFirst({
    where: { id: divisionId, ...scopeFilterFor(session) },
    select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
  });
  if (!division) throw new ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
  return { commissariatId: division.commissariatId, periodId: division.periodId };
};

/**
 * Jalankan penulisan master Divisi di dalam SATU transaksi yang juga memegang
 * row lock Periode. Scope diperiksa lebih dulu supaya permintaan di luar
 * penugasan ditolak tanpa menahan lock Periode milik scope lain.
 */
export const withScopeMutation = async <T>(
  session: CmsSession,
  scope: DivisionScope,
  operation: (tx: Database, period: { id: string; label: string }) => Promise<T>,
): Promise<T> => {
  assertScopeAccess(session, scope, 'write');
  return prisma.$transaction(async (tx) => {
    // Row lock Periode dan seluruh penulisan callback berada di transaksi ini.
    const period = await assertPeriodOpen(scope.periodId, tx);
    if (period.commissariatId !== scope.commissariatId)
      throw new ApiError(
        'VALIDATION_ERROR',
        'Periode tersebut bukan milik Komisariat yang dipilih.',
        400,
        { periodId: ['Periode milik komisariat lain.'] },
      );
    return operation(tx, { id: period.id, label: period.label });
  });
};

const toDivisionView = (
  division: { id: string; name: string; nameKey: string | null },
  scope: DivisionScope,
  usage: DivisionUsageSummary,
  activeAccounts = 0,
): DivisionView => ({
  id: division.id,
  name: division.name,
  nameKey: division.nameKey,
  effectiveNameKey: division.nameKey ?? inspectDivisionName(division.name).nameKey,
  commissariatId: scope.commissariatId,
  periodId: scope.periodId,
  usage,
  account: { activeAccounts },
  referenceCount: divisionReferenceCount(usage),
});

const nameOwnersInScope = async (
  db: ReadDatabase,
  scope: DivisionScope,
): Promise<DivisionNameOwner[]> =>
  db.division.findMany({
    where: { commissariatId: scope.commissariatId, periodId: scope.periodId },
    select: { id: true, name: true, nameKey: true },
  });

/**
 * Tolak permintaan yang menyebut Komisariat/Periode lain saat rename.
 *
 * Divisi tidak pernah berpindah scope — bahkan ketika belum dipakai — karena
 * tidak ada alur pemindahan dalam scope tiket ini. Permintaan seperti itu
 * ditolak eksplisit alih-alih diabaikan diam-diam.
 */
const rejectRelocation = (
  body: { commissariatId?: unknown; periodId?: unknown },
  division: { commissariatId: string; periodId: string },
): void => {
  if (
    (typeof body.commissariatId === 'string' && body.commissariatId !== division.commissariatId) ||
    (typeof body.periodId === 'string' && body.periodId !== division.periodId)
  )
    throw new ApiError('VALIDATION_ERROR', DIVISION_RELOCATION_MESSAGE, 400, {
      periodId: [DIVISION_RELOCATION_MESSAGE],
    });
};

/** Buat Divisi baru pada scope penugasan; tidak ada identitas yang disalin. */
export const createScopedDivision = async (
  session: CmsSession,
  requested: Partial<DivisionScope> & { name?: unknown },
): Promise<DivisionView> => {
  const scope = resolveManageScope(session, requested);
  const inspection = requireDivisionName(requested.name);

  return withScopeMutation(session, scope, async (tx, period) => {
    const owners = await nameOwnersInScope(tx, scope);
    if (
      findDivisionNameConflict({
        name: inspection.name,
        nameKey: inspection.nameKey,
        candidates: owners,
      })
    ) {
      const message = DIVISION_DUPLICATE_MESSAGE(inspection.name, period.label);
      throw new ApiError('CONFLICT', message, 409, { name: [message] });
    }

    let created: { id: string; name: string; nameKey: string | null };
    try {
      created = await tx.division.create({
        data: {
          name: inspection.name,
          nameKey: inspection.nameKey,
          commissariatId: scope.commissariatId,
          periodId: scope.periodId,
        },
        select: { id: true, name: true, nameKey: true },
      });
    } catch (error) {
      // Unique index adalah penjaga sebenarnya terhadap dua permintaan bersamaan.
      const message = DIVISION_DUPLICATE_MESSAGE(inspection.name, period.label);
      if (isUniqueViolation(error)) throw new ApiError('CONFLICT', message, 409, { name: [message] });
      throw error;
    }

    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: 'DIVISION_CREATED',
        entity: 'DIVISION',
        entityId: created.id,
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        divisionId: created.id,
        metadata: {
          source: 'SCRATCH',
          after: { name: created.name, nameKey: created.nameKey },
        },
      },
    });

    return toDivisionView(created, scope, EMPTY_USAGE);
  });
};

/**
 * Ganti nama Divisi tanpa mengubah identitasnya.
 *
 * Nama adalah satu-satunya hal yang berubah: `id`, `commissariatId`, dan
 * `periodId` tidak pernah ditulis, sehingga akun, Membership, program, alias,
 * dan histori keputusan tetap menunjuk Divisi yang sama. Tidak ada
 * kesinambungan lintas periode yang disimpulkan dari kemiripan nama.
 */
export const renameScopedDivision = async (
  session: CmsSession,
  divisionId: string,
  body: {
    name?: unknown;
    commissariatId?: unknown;
    periodId?: unknown;
    expectedNameKey?: unknown;
  },
): Promise<DivisionView> => {
  requireDivisionMasterRole(session);
  // Pencarian sudah dibatasi ke jangkauan aktor: Divisi di scope lain tampak
  // "tidak ditemukan", bukan "terlarang", sehingga tidak ada kebocoran scope.
  const existing = await prisma.division.findFirst({
    where: { id: divisionId, ...scopeFilterFor(session) },
    select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
  });
  if (!existing) throw new ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);

  const scope: DivisionScope = {
    commissariatId: existing.commissariatId,
    periodId: existing.periodId,
  };
  // Pemindahan scope ditolak di luar transaksi supaya permintaan seperti itu
  // tidak pernah menahan lock Periode. Pemeriksaan yang sama diulang di dalam
  // transaksi di bawah.
  rejectRelocation(body, existing);

  return withScopeMutation(session, scope, async (tx, period) => {
    const current = await tx.division.findUnique({
      where: { id: divisionId },
      select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
    });
    if (!current) throw new ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
    rejectRelocation(body, current);

    const inspection = requireDivisionName(body.name);
    const currentKey = current.nameKey ?? inspectDivisionName(current.name).nameKey;

    // Simpan tanpa perubahan bukan kegagalan, tetapi juga tidak diaudit.
    if (inspection.name === current.name && current.nameKey === inspection.nameKey) {
      const usage = await countDivisionUsage(tx, current.id);
      return toDivisionView(current, scope, usage);
    }

    const conflict = findDivisionNameConflict({
      name: inspection.name,
      nameKey: inspection.nameKey,
      candidates: await nameOwnersInScope(tx, scope),
      ignoreId: current.id,
    });
    // Kandidat `LEGACY_KEY` sengaja dibiarkan lewat: baris itu memakai nama
    // tampilan yang persis sama dan justru dirapikan oleh penulisan ini, jadi
    // unique index-lah yang memutuskan. `MISMATCH` adalah nama lain yang sudah
    // dipakai dan ditolak ramah sebelum menyentuh database.
    if (conflict?.kind === 'MISMATCH') {
      const message = DIVISION_RENAME_CONFLICT_MESSAGE(inspection.name, period.label);
      throw new ApiError('CONFLICT', message, 409, { name: [message] });
    }

    // Optimistic guard: nama yang sudah diubah orang lain tidak ditimpa.
    if (typeof body.expectedNameKey === 'string' && body.expectedNameKey !== currentKey)
      throw new ApiError('CONFLICT', DIVISION_STALE_WRITE_MESSAGE, 409);

    let updated: { id: string; name: string; nameKey: string | null };
    try {
      updated = await tx.division.update({
        where: { id: current.id },
        data: { name: inspection.name, nameKey: inspection.nameKey },
        select: { id: true, name: true, nameKey: true },
      });
    } catch (error) {
      const message = DIVISION_RENAME_CONFLICT_MESSAGE(inspection.name, period.label);
      if (isUniqueViolation(error)) throw new ApiError('CONFLICT', message, 409, { name: [message] });
      throw error;
    }

    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: 'DIVISION_RENAMED',
        entity: 'DIVISION',
        entityId: updated.id,
        commissariatId: current.commissariatId,
        periodId: current.periodId,
        divisionId: updated.id,
        metadata: {
          reason: 'Koreksi penamaan resmi setempat',
          before: { name: current.name, nameKey: current.nameKey },
          after: { name: updated.name, nameKey: updated.nameKey },
          // Identitas dan scope dicatat sebagai bukti bahwa rename tidak
          // memindahkan Divisi maupun memutus relasinya.
          unchanged: {
            id: current.id,
            commissariatId: current.commissariatId,
            periodId: current.periodId,
          },
        },
      },
    });

    return toDivisionView(updated, scope, await countDivisionUsage(tx, updated.id));
  });
};

/**
 * Hapus Divisi hanya bila benar-benar tidak dipakai.
 *
 * Pemakai dihitung di dalam transaksi yang sama dengan penghapusan supaya
 * referensi yang muncul bersamaan tidak menghasilkan Divisi menggantung.
 */
export const deleteScopedDivision = async (
  session: CmsSession,
  divisionId: string,
): Promise<{ id: string; name: string }> => {
  requireDivisionMasterRole(session);
  const scope = await divisionScopeById(divisionId, session);
  return withScopeMutation(session, scope, async (tx) => {
    const current = await tx.division.findUnique({
      where: { id: divisionId },
      select: { id: true, name: true, commissariatId: true, periodId: true },
    });
    // Divisinya bisa hilang di antara pembacaan scope dan perolehan lock.
    if (!current) throw new ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);

    const usage = await countDivisionUsage(tx, current.id);
    if (usage.description)
      throw new ApiError('CONFLICT', IN_USE_MESSAGE(current.name, usage.description), 409);

    // FK ber-`Restrict` adalah penjaga terakhir terhadap referensi yang muncul
    // setelah hitungan di atas; kegagalannya tidak boleh menjadi 500 generik.
    try {
      await tx.division.delete({ where: { id: current.id } });
    } catch (error) {
      if (isUniqueViolation(error)) throw error;
      const code = (error as { code?: unknown }).code;
      if (code === 'P2003' || code === 'P2014')
        throw new ApiError(
          'CONFLICT',
          IN_USE_MESSAGE(current.name, 'relasi baru yang muncul saat penghapusan'),
          409,
        );
      throw error;
    }

    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: 'DIVISION_DELETED',
        entity: 'DIVISION',
        entityId: current.id,
        commissariatId: current.commissariatId,
        periodId: current.periodId,
        divisionId: current.id,
        metadata: { before: { name: current.name }, usage },
      },
    });
    return { id: current.id, name: current.name };
  });
};

export type DivisionCopyResult = {
  targetPeriodId: string;
  targetLabel: string;
  sourcePeriodId: string;
  sourceLabel: string;
  created: number;
  skipped: number;
  ignoredInvalid: number;
  createdNames: string[];
  skippedNames: string[];
};

/**
 * Salin NAMA Divisi dari periode lain pada Komisariat yang sama.
 *
 * Yang dibuat hanya baris Divisi baru dengan ID baru; akun, Membership,
 * program, dokumen, alias, dan histori keputusan tidak pernah ikut tersalin.
 * Periode sumber boleh sudah ditutup karena hanya dibaca. Baris dibuat satu per
 * satu supaya bentrok unique index menjadi 409 yang ramah, bukan kegagalan
 * massal yang tidak jelas.
 */
export const copyDivisionNames = async (
  session: CmsSession,
  targetPeriodId: string,
  body: { fromPeriodId?: unknown },
): Promise<DivisionCopyResult> => {
  requireDivisionMasterRole(session);
  const fromPeriodId = requireResourceId(body.fromPeriodId, 'fromPeriodId');
  // Pencarian tujuan dibatasi ke jangkauan aktor: periode tujuan di scope lain
  // tampak "tidak ditemukan", bukan "terlarang".
  const target = await prisma.period.findFirst({
    where: { id: targetPeriodId, ...periodScopeFilterFor(session, targetPeriodId) },
    select: { id: true, label: true, commissariatId: true },
  });
  if (!target) throw new ApiError('NOT_FOUND', 'Periode tujuan tidak ditemukan.', 404);
  const scope: DivisionScope = {
    commissariatId: target.commissariatId,
    periodId: target.id,
  };

  return withScopeMutation(session, scope, async (tx, period) => {
    const source = await tx.period.findUnique({
      where: { id: fromPeriodId },
      select: { id: true, label: true, commissariatId: true },
    });
    if (!source) throw new ApiError('NOT_FOUND', 'Periode sumber tidak ditemukan.', 404);

    const rejection = validatePeriodCopy({
      targetPeriodId: period.id,
      sourcePeriodId: source.id,
      targetCommissariatId: scope.commissariatId,
      sourceCommissariatId: source.commissariatId,
    });
    if (rejection)
      throw new ApiError('VALIDATION_ERROR', PERIOD_COPY_REJECTION_MESSAGES[rejection], 400, {
        fromPeriodId: [PERIOD_COPY_REJECTION_MESSAGES[rejection]],
      });

    const [sourceDivisions, targetDivisions] = await Promise.all([
      tx.division.findMany({
        where: { periodId: source.id },
        select: { name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      tx.division.findMany({
        where: { periodId: period.id },
        select: { name: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const plan = planDivisionCopy(
      sourceDivisions.map((division) => division.name),
      targetDivisions.map((division) => division.name),
    );

    const created: string[] = [];
    for (const item of plan.create) {
      try {
        const row = await tx.division.create({
          data: {
            name: item.name,
            nameKey: item.nameKey,
            commissariatId: scope.commissariatId,
            periodId: period.id,
          },
          select: { id: true, name: true },
        });
        created.push(row.name);
      } catch (error) {
        const message = DIVISION_DUPLICATE_MESSAGE(item.name, period.label);
        if (isUniqueViolation(error)) throw new ApiError('CONFLICT', message, 409, { name: [message] });
        throw error;
      }
    }

    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: 'PERIOD_DIVISIONS_COPIED',
        entity: 'PERIOD',
        entityId: period.id,
        commissariatId: scope.commissariatId,
        periodId: period.id,
        metadata: {
          source: 'COPY_NAMES',
          sourcePeriodId: source.id,
          sourceLabel: source.label,
          createdNames: created,
          skippedNames: plan.skipped,
          ignoredInvalid: plan.ignoredInvalid,
          // Bukti eksplisit bahwa hanya nama yang disalin.
          copied: 'NAMES_ONLY',
        },
      },
    });

    return {
      targetPeriodId: period.id,
      targetLabel: period.label,
      sourcePeriodId: source.id,
      sourceLabel: source.label,
      created: created.length,
      skipped: plan.skipped.length,
      ignoredInvalid: plan.ignoredInvalid,
      createdNames: created,
      skippedNames: plan.skipped,
    };
  });
};

export type NameKeyCoverage = {
  total: number;
  keyed: number;
  missing: number;
  /** `false` bila masih ada baris warisan tanpa kunci. */
  complete: boolean;
};

/** Cakupan `nameKey` pada satu Komisariat–Periode; `missing > 0` berarti
 * unique index belum menjaga seluruh baris dan backfill belum dijalankan.
 */
export const nameKeyCoverage = async (
  db: ReadDatabase,
  scope: DivisionScope,
): Promise<NameKeyCoverage> => {
  const where = { commissariatId: scope.commissariatId, periodId: scope.periodId };
  const [total, missing] = await Promise.all([
    db.division.count({ where }),
    db.division.count({ where: { ...where, nameKey: null } }),
  ]);
  return { total, keyed: total - missing, missing, complete: missing === 0 };
};

/**
 * Seam downstream untuk permintaan akun Sekretaris divisi (T05).
 *
 * Sampai modul itu terpasang, panel kesiapan harus mengatakan "belum tersedia"
 * alih-alih menampilkan angka nol yang terlihat seperti "tidak ada pengajuan".
 */
export type DivisionAccountRequestFacts = {
  pendingRequests: number;
  divisionIds: string[];
};

export type DivisionAccountRequestProvider = (
  db: ReadDatabase,
  scope: DivisionScope,
) => Promise<DivisionAccountRequestFacts>;

let accountRequestProvider: DivisionAccountRequestProvider | null = null;

export const registerDivisionAccountRequestProvider = (
  provider: DivisionAccountRequestProvider,
): void => {
  if (accountRequestProvider)
    throw new Error('Division account request provider is already registered.');
  accountRequestProvider = provider;
};

export type AccountsReadiness = {
  /** Jumlah Divisi yang sudah punya akun Sekretaris divisi aktif. */
  approvedDivisions: number | null;
  /** Jumlah akun Sekretaris divisi aktif pada scope ini. */
  activeAccounts: number | null;
  /** `null` berarti modul pengajuan akun belum tersedia. */
  pendingRequests: number | null;
  /** `true` bila fakta akun tidak dapat dibaca; bukan nol, bukan "belum siap". */
  unavailable: boolean;
  /** Divisi yang belum punya akun aktif (nama resmi). */
  divisionsWithoutAccount: string[];
  note: string;
};

const ACCOUNT_FACT_NOTE =
  'Akun dihitung dari penugasan CMS aktif pada Komisariat–Periode ini. Persetujuan pengajuan, ketersediaan kredensial, dan penggantian password pertama adalah fakta terpisah yang belum termasuk di sini.';

const countActiveDivisionAccounts = async (
  db: ReadDatabase,
  scope: DivisionScope,
): Promise<Array<{ divisionId: string | null; cmsAccountId: string }>> =>
  db.cmsAssignment.findMany({
    where: {
      commissariatId: scope.commissariatId,
      periodId: scope.periodId,
      active: true,
      cmsAccount: { status: 'ACTIVE', role: CmsRole.SEKRETARIS_DIVISI },
    },
    select: { divisionId: true, cmsAccountId: true },
  });

export const readAccountsReadiness = async (
  db: ReadDatabase,
  scope: DivisionScope,
  divisions: ReadonlyArray<{ id: string; name: string }>,
): Promise<AccountsReadiness> => {
  try {
    const rows = await countActiveDivisionAccounts(db, scope);
    const activeAccounts = new Set(rows.map((row) => row.cmsAccountId)).size;
    let pendingRequests: number | null = null;
    if (accountRequestProvider) {
      const facts = await accountRequestProvider(db, scope);
      pendingRequests = facts.pendingRequests;
    }
    const summary = summarizeAccountReadiness(
      divisions,
      divisions.map((division) => ({
        divisionId: division.id,
        activeAccounts: new Set(
          rows.filter((row) => row.divisionId === division.id).map((row) => row.cmsAccountId),
        ).size,
        pendingRequests,
        unavailable: false,
      })),
      { periodAccountCount: activeAccounts, pendingRequests },
    );
    return {
      approvedDivisions: summary.count,
      activeAccounts,
      pendingRequests: summary.pendingRequests,
      unavailable: false,
      divisionsWithoutAccount: summary.divisionsWithoutAccount,
      note: ACCOUNT_FACT_NOTE,
    };
  } catch {
    // Pembacaan yang gagal TIDAK boleh menjadi angka nol yang terlihat seperti
    // "belum ada akun".
    return {
      approvedDivisions: null,
      activeAccounts: null,
      pendingRequests: null,
      unavailable: true,
      divisionsWithoutAccount: [],
      note: ACCOUNT_FACT_NOTE,
    };
  }
};

export type ContentReadiness = {
  publishedAwardee: number;
  publishedPrograms: number;
  profil: {
    /** Profil disimpan per label Periode, bukan per Komisariat. */
    labelScoped: true;
    periodSlug: string;
    available: boolean;
  };
};

export const readContentReadiness = async (
  db: ReadDatabase,
  scope: DivisionScope,
  periodLabel: string,
): Promise<ContentReadiness> => {
  const periodSlug = periodLabel.replace('/', '-');
  const [publishedAwardee, publishedPrograms, profil] = await Promise.all([
    db.membership.count({
      where: {
        periodId: scope.periodId,
        publicationStatus: 'PUBLISHED',
        membershipStatus: 'ACTIVE',
      },
    }),
    db.programKerja.count({
      where: {
        periodId: scope.periodId,
        publicationStatus: 'PUBLISHED',
        executionStatus: { not: 'CANCELLED' },
        status: { not: { contains: 'cancel' } },
      },
    }),
    db.profileContent.findUnique({ where: { periodSlug }, select: { id: true } }),
  ]);
  return {
    publishedAwardee,
    publishedPrograms,
    profil: { labelScoped: true, periodSlug, available: Boolean(profil) },
  };
};

export type DivisionSetupPayload = {
  context: {
    role: CmsRole;
    commissariat: { id: string; name: string; slug: string };
    period: {
      id: string;
      label: string;
      lifecycleStatus: 'OPEN' | 'CLOSED';
      closedAt: string | null;
      closureReason: string | null;
    };
    canManageDivisions: boolean;
    /** Alasan hanya-baca; `null` berarti boleh menulis. */
    writeBlockedReason: string | null;
  };
  divisions: DivisionView[];
  readiness: {
    lifecycle: { status: 'OPEN' | 'CLOSED'; closedAt: string | null; note: string };
    divisions: {
      count: number;
      /** `false` berarti masih ada Divisi warisan tanpa kunci normalisasi. */
      nameKeyComplete: boolean;
      nameKeyMissing: number;
      /** Enam Divisi hanyalah contoh operasional, bukan syarat sistem. */
      referenceCardinality: number;
    };
    accounts: AccountsReadiness;
    content: ContentReadiness;
  };
  copySources: Array<{
    id: string;
    label: string;
    lifecycleStatus: 'OPEN' | 'CLOSED';
    divisionCount: number;
    isOpen: boolean;
  }>;
  sourceDivisions: Record<string, Array<{ id: string; name: string }>>;
};

/**
 * Rakitan baca untuk halaman kepengurusan Divisi.
 *
 * Fakta lifecycle, jumlah Divisi, akun, dan konten publik sengaja dipisah dan
 * tidak pernah diturunkan satu dari yang lain.
 */
export const getDivisionSetup = async (
  session: CmsSession,
  requested: Partial<DivisionScope>,
): Promise<DivisionSetupPayload> => {
  const scope = await resolveReadScope(session, requested);

  const [commissariat, period] = await Promise.all([
    prisma.commissariat.findUnique({
      where: { id: scope.commissariatId },
      select: { id: true, name: true, slug: true },
    }),
    prisma.period.findUnique({
      where: { id: scope.periodId },
      select: {
        id: true,
        label: true,
        commissariatId: true,
        lifecycleStatus: true,
        closedAt: true,
        closureReason: true,
      },
    }),
  ]);
  if (!commissariat) throw new ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
  if (!period || period.commissariatId !== commissariat.id)
    throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan pada Komisariat tersebut.', 404);

  const [divisions, coverage, copySources] = await Promise.all([
    prisma.division.findMany({
      where: { commissariatId: scope.commissariatId, periodId: scope.periodId },
      select: { id: true, name: true, nameKey: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    nameKeyCoverage(prisma, scope),
    prisma.period.findMany({
      where: { commissariatId: scope.commissariatId, id: { not: scope.periodId } },
      select: {
        id: true,
        label: true,
        lifecycleStatus: true,
        _count: { select: { divisions: true } },
      },
      orderBy: [{ label: 'desc' }, { id: 'asc' }],
    }),
  ]);

  const sourcePeriodIds = copySources
    .filter((source) => source._count.divisions > 0)
    .map((source) => source.id);
  const sourceRows = sourcePeriodIds.length
    ? await prisma.division.findMany({
        where: { periodId: { in: sourcePeriodIds } },
        select: { id: true, name: true, periodId: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      })
    : [];
  const sourceDivisions: Record<string, Array<{ id: string; name: string }>> = {};
  for (const row of sourceRows)
    (sourceDivisions[row.periodId] ??= []).push({ id: row.id, name: row.name });

  const usageRows = await Promise.all(
    divisions.map(async (division) => ({
      division,
      usage: await countDivisionUsage(prisma, division.id),
    })),
  );

  const [accounts, content] = await Promise.all([
    readAccountsReadiness(prisma, scope, divisions),
    readContentReadiness(prisma, scope, period.label),
  ]);

  const activeAccountsByDivision = new Map<string, number>();
  if (!accounts.unavailable) {
    const rows = await countActiveDivisionAccounts(prisma, scope);
    for (const division of divisions)
      activeAccountsByDivision.set(
        division.id,
        new Set(
          rows.filter((row) => row.divisionId === division.id).map((row) => row.cmsAccountId),
        ).size,
      );
  }

  const closed = period.lifecycleStatus !== 'OPEN';

  return {
    context: {
      role: session.cmsAccount.role,
      commissariat,
      period: {
        id: period.id,
        label: period.label,
        lifecycleStatus: period.lifecycleStatus,
        closedAt: period.closedAt ? period.closedAt.toISOString() : null,
        closureReason: period.closureReason,
      },
      canManageDivisions: canManageDivisions(session),
      writeBlockedReason: closed ? 'Periode ditutup: master Divisi hanya-baca.' : null,
    },
    divisions: usageRows.map(({ division, usage }) =>
      toDivisionView(division, scope, usage, activeAccountsByDivision.get(division.id) ?? 0),
    ),
    readiness: {
      lifecycle: {
        status: period.lifecycleStatus,
        closedAt: period.closedAt ? period.closedAt.toISOString() : null,
        note: closed
          ? 'Periode ditutup. Histori tetap dapat dibaca; tidak ada penulisan master dari sekretaris.'
          : 'Periode terbuka. Penulisan tetap dibatasi scope penugasan akun.',
      },
      divisions: {
        count: divisions.length,
        nameKeyComplete: coverage.complete,
        nameKeyMissing: coverage.missing,
        referenceCardinality: 6,
      },
      accounts,
      content,
    },
    copySources: copySources.map((source) => ({
      id: source.id,
      label: source.label,
      lifecycleStatus: source.lifecycleStatus,
      divisionCount: source._count.divisions,
      isOpen: source.lifecycleStatus === 'OPEN',
    })),
    sourceDivisions,
  };
};
