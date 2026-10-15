import { Period, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';
import { CmsSession } from '../middlewares/cms-session.middleware';
import { assertScopeAccess, Scope } from './cms-scope.service';

type Database = Prisma.TransactionClient;

/** News and existing-account recovery must NOT call this period-bound policy.
 * Generic Admin writes are denied too; T14 needs an explicit reasoned correction action.
 */
export const assertPeriodOpen = async (periodId: string | undefined, db: Database) => {
  if (!periodId) throw new ApiError('FORBIDDEN', 'Periode tidak tersedia untuk perubahan biasa.', 403);
  // All period-bound writers and closure acquire this same row lock inside their transaction.
  // Use the locking read's CURRENT value, not a repeatable-read snapshot established
  // by an earlier resource lookup in the transaction (an already-open form can be stale).
  const rows = await db.$queryRaw<Period[]>`SELECT * FROM Period WHERE id = ${periodId} FOR UPDATE`;
  const period = rows[0];
  if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
  if (period.lifecycleStatus !== 'OPEN') throw new ApiError('FORBIDDEN', 'Periode ditutup: histori hanya-baca. Koreksi Admin memerlukan tindakan koreksi khusus dengan alasan.', 403);
  return period;
};

export const assertPeriodMutationAccess = async (session: CmsSession, scope: Scope, db: Database) => {
  assertScopeAccess(session, scope, 'write');
  const period = await assertPeriodOpen(scope.periodId, db);
  if (!scope.commissariatId || period.commissariatId !== scope.commissariatId) throw new ApiError('FORBIDDEN', 'The requested period is outside the CMS scope.', 403);
  return period;
};

/** Explicit transaction boundary; callbacks must use tx for all persistence. */
export const withPeriodMutation = <T>(session: CmsSession, scope: Scope, operation: (tx: Database) => Promise<T>) =>
  prisma.$transaction(async (tx) => {
    await assertPeriodMutationAccess(session, scope, tx);
    return operation(tx);
  });

/*
 * ============================================================================
 * Closure inventory + work resolution seam
 * ============================================================================
 *
 * A module that owns period-bound pending work (T05 account requests, T07
 * Awardee proposals, T08 ...) registers BOTH halves:
 *
 *   1. `registerPeriodInventoryProvider(key, provider)` — counts the blockers so
 *      ordinary closure is refused while work is outstanding.
 *   2. `registerPeriodWorkResolver(kind, resolver)` — abandons ONE blocker with a
 *      reason, so the Admin can clear a deliberately dropped item without a
 *      force-close or a silent cancellation.
 *
 * Neither half is required for the other. A provider that reports a `kind` but
 * declares no records (or a kind with no resolver) still blocks closure — it is
 * never silently dropped — it just has to be resolved in its own module screen.
 */

/** One blocker a real close would hit, as counted by a provider. */
export type ClosureInventoryItem = {
  key: string;
  label: string;
  count: number;
  /**
   * Resolver kind whose records this item counts. When set and `count > 0` the
   * provider MUST also return exactly `count` `records`: a counted blocker with
   * no addressable record could never be resolved, which is the silent
   * under-report this contract exists to prevent.
   */
  kind?: string;
  /** Provider-reported records, so `records` is not built-in-only. */
  records?: Array<{ id: string; label: string; status: string }>;
};

/** T05 registers one provider at startup for pending NEW-account requests only.
 * Password recovery is not provisioning and must not block closure.
 * Providers must query through db (same closure transaction) and fail closed on errors.
 */
export type PeriodInventoryProvider = (db: Database, periodId: string) => Promise<ClosureInventoryItem[]>;

const BUILT_IN_INVENTORY_KEYS = ['memberships', 'programs', 'revisions', 'imports', 'previews'] as const;
const providers = new Map<string, PeriodInventoryProvider>();

export const registerPeriodInventoryProvider = (key: string, provider: PeriodInventoryProvider) => {
  if (!key || typeof key !== 'string') throw new Error('Period inventory provider needs a non-empty key.');
  if ((BUILT_IN_INVENTORY_KEYS as readonly string[]).includes(key))
    throw new Error(`Period inventory provider key is reserved: ${key}`);
  if (providers.has(key)) throw new Error(`Duplicate period inventory provider: ${key}`);
  providers.set(key, provider);
};

/* ---------------------------- work resolution ----------------------------- */

export type PeriodWorkRecord = { kind: string; id: string; label: string; status: string };
/** A record plus whether `resolvePeriodWork` may abandon it right now. */
export type ClosureInventoryRecord = PeriodWorkRecord & { resolvable: boolean };

export type PeriodWorkResolutionInput = {
  db: Database;
  periodId: string;
  id: string;
  reason: string;
  /** Acting ADMIN_GLOBAL account, for a resolver that writes its own domain audit. */
  accountId: string;
};

export type PeriodWorkResolution = {
  /** Exactly 1 on success; the caller reports anything else as a 409. */
  changed: number;
  /** Recorded as the audit `before` payload. */
  before?: unknown;
  /** Recorded as the audit `after` payload. */
  after?: unknown;
  /** Recorded as the audit `newStatus`. */
  nextStatus?: string;
};

export type PeriodWorkResolver = {
  /** States this resolver may abandon. Never a live published state. */
  statuses: readonly string[];
  /** Audit entity name; defaults to the upper-cased kind. */
  entity?: string;
  resolve(input: PeriodWorkResolutionInput): Promise<PeriodWorkResolution>;
};

const ABANDONED_DRAFT_STATES = ['DRAFT', 'REJECTED'] as const;

const builtInResolvers: Record<string, PeriodWorkResolver> = {
  membership: {
    statuses: ABANDONED_DRAFT_STATES,
    entity: 'MEMBERSHIP',
    async resolve({ db, periodId, id, reason }) {
      const before = await db.membership.findFirst({ where: { id, periodId }, select: { publicationStatus: true, name: true } });
      const changed = (await db.membership.updateMany({
        where: { id, periodId, publicationStatus: { in: [...ABANDONED_DRAFT_STATES] } },
        data: { publicationStatus: 'ARCHIVED', rejectionReason: reason },
      })).count;
      return { changed, before, after: { publicationStatus: 'ARCHIVED' }, nextStatus: 'ARCHIVED' };
    },
  },
  program: {
    statuses: ABANDONED_DRAFT_STATES,
    entity: 'PROGRAM',
    async resolve({ db, periodId, id, reason }) {
      const before = await db.programKerja.findFirst({ where: { id, periodId }, select: { publicationStatus: true, namaProker: true } });
      const changed = (await db.programKerja.updateMany({
        where: { id, periodId, publicationStatus: { in: [...ABANDONED_DRAFT_STATES] } },
        data: { publicationStatus: 'ARCHIVED', rejectionReason: reason },
      })).count;
      return { changed, before, after: { publicationStatus: 'ARCHIVED' }, nextStatus: 'ARCHIVED' };
    },
  },
  revision: {
    statuses: ABANDONED_DRAFT_STATES,
    entity: 'PROGRAM_REVISION',
    async resolve({ db, periodId, id, reason }) {
      const before = await db.programKerjaRevision.findFirst({ where: { id, programKerja: { periodId } }, select: { publicationStatus: true, cancelledAt: true, namaProker: true } });
      const changed = (await db.programKerjaRevision.updateMany({
        where: { id, programKerja: { periodId }, cancelledAt: null, publicationStatus: { in: [...ABANDONED_DRAFT_STATES] } },
        data: { cancelledAt: new Date(), rejectionReason: reason },
      })).count;
      return { changed, before, after: { cancelled: true }, nextStatus: 'CANCELLED' };
    },
  },
  import: {
    // Discarding a batch does not delete or archive the memberships it created.
    statuses: ['PREVIEW_READY', 'COMMITTED', 'REJECTED'],
    entity: 'MEMBERSHIP_IMPORT',
    async resolve({ db, periodId, id }) {
      const before = await db.membershipImportPreview.findFirst({ where: { id, periodId }, select: { status: true, sourceFilename: true } });
      const changed = (await db.membershipImportPreview.updateMany({
        where: { id, periodId, status: { in: ['PREVIEW_READY', 'COMMITTED', 'REJECTED'] } },
        data: { status: 'EXPIRED' },
      })).count;
      return { changed, before, after: { status: 'EXPIRED' }, nextStatus: 'EXPIRED' };
    },
  },
};

const resolvers = new Map<string, PeriodWorkResolver>(Object.entries(builtInResolvers));

/** Register the abandonment action for a provider-reported blocker kind. */
export const registerPeriodWorkResolver = (kind: string, resolver: PeriodWorkResolver) => {
  if (!kind || typeof kind !== 'string') throw new Error('Period work resolver needs a non-empty kind.');
  if (resolvers.has(kind)) throw new Error(`Duplicate period work resolver: ${kind}`);
  if (!Array.isArray(resolver?.statuses) || resolver.statuses.length === 0)
    throw new Error(`Period work resolver ${kind} must declare at least one resolvable status.`);
  if (typeof resolver.resolve !== 'function')
    throw new Error(`Period work resolver ${kind} must implement resolve().`);
  resolvers.set(kind, resolver);
};

/** Kinds `POST /periods/:id/resolve-work` accepts right now. */
export const periodWorkKinds = (): string[] => [...resolvers.keys()];

export const isPeriodWorkKind = (kind: unknown): kind is string =>
  typeof kind === 'string' && resolvers.has(kind);

/** States the resolver for `kind` may abandon; empty when the kind is unknown. */
export const periodWorkResolvableStatuses = (kind: string): readonly string[] =>
  resolvers.get(kind)?.statuses ?? [];

export const isPeriodWorkResolvable = (kind: string, status: string): boolean =>
  periodWorkResolvableStatuses(kind).includes(status);

/** Abandon exactly one record. The caller owns the transaction, the lock and the 409. */
export const resolvePeriodWorkItem = async (input: PeriodWorkResolutionInput & { kind: string }): Promise<PeriodWorkResolution & { entity: string }> => {
  const resolver = resolvers.get(input.kind);
  if (!resolver) throw new ApiError('VALIDATION_ERROR', 'Jenis pekerjaan tidak dikenal.', 400, { kind: ['UNKNOWN_KIND'] });
  const outcome = await resolver.resolve(input);
  return { ...outcome, entity: resolver.entity ?? input.kind.toUpperCase() };
};

/* ------------------------------- inventory -------------------------------- */

/**
 * Closure inventory failure. Closure must fail closed, and the operator needs an
 * actionable message — a 500 would be reported as the generic "Internal server
 * error." by the shared error handler, which hides whether work is really clear.
 *
 * `moduleKey` names the failing inventory module (operator-actionable, and the
 * caller is always ADMIN_GLOBAL, so it is not cross-scope data). The raw error
 * stays in the server log: provider errors can carry driver/table internals.
 */
const inventoryFailure = (moduleKey: string, detail: string): ApiError => {
  console.error('[period-lifecycle] closure inventory failed', { module: moduleKey, detail });
  return new ApiError(
    'CONFLICT',
    `Inventaris penutupan tidak dapat diverifikasi pada modul "${moduleKey}". Penutupan dibatalkan; periksa modul tersebut lalu muat ulang inventaris.`,
    409,
  );
};

export const periodClosureInventory = async (db: Database, periodId: string) => {
  const unresolved = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
  // One clock for every expiry comparison: a preview expiring between the count
  // and the record query would otherwise break the count/records invariant.
  const now = new Date();
  const [memberships, programs, revisions, imports, previews] = await Promise.all([
    db.membership.count({ where: { periodId, publicationStatus: { in: [...unresolved] } } }),
    db.programKerja.count({ where: { periodId, publicationStatus: { in: [...unresolved] } } }),
    db.programKerjaRevision.count({ where: { programKerja: { periodId }, cancelledAt: null, publicationStatus: { in: [...unresolved] } } }),
    db.membershipImportPreview.count({ where: { periodId, status: { in: ['COMMITTED', 'SUBMITTED'] } } }),
    db.membershipImportPreview.count({ where: { periodId, status: 'PREVIEW_READY', expiresAt: { gt: now } } }),
  ]);
  const [members, programRecords, revisionRecords, importRecords, previewRecords] = await Promise.all([
    db.membership.findMany({ where: { periodId, publicationStatus: { in: [...unresolved] } }, select: { id: true, name: true, publicationStatus: true } }),
    db.programKerja.findMany({ where: { periodId, publicationStatus: { in: [...unresolved] } }, select: { id: true, namaProker: true, publicationStatus: true } }),
    db.programKerjaRevision.findMany({ where: { programKerja: { periodId }, cancelledAt: null, publicationStatus: { in: [...unresolved] } }, select: { id: true, namaProker: true, publicationStatus: true } }),
    db.membershipImportPreview.findMany({ where: { periodId, status: { in: ['COMMITTED', 'SUBMITTED'] } }, select: { id: true, sourceFilename: true, status: true } }),
    db.membershipImportPreview.findMany({ where: { periodId, status: 'PREVIEW_READY', expiresAt: { gt: now } }, select: { id: true, sourceFilename: true, status: true } }),
  ]);

  /*
   * Setiap item membawa modul asalnya secara eksplisit. Mencari ulang lewat
   * `providers.has(item.key)` salah: key item (mis. "silentGap") bukan key
   * provider (mis. "awardee-changes"), sehingga kegagalan provider dilaporkan
   * sebagai "built-in" dan operator diarahkan ke modul yang salah.
   */
  const items: Array<ClosureInventoryItem & { source: string }> = [
    { source: 'built-in', key: 'memberships', label: 'Awardee draft/pengajuan/perbaikan', count: memberships, kind: 'membership', records: members.map(item => ({ id: item.id, label: item.name, status: item.publicationStatus })) },
    { source: 'built-in', key: 'programs', label: 'Program kerja draft/pengajuan/perbaikan', count: programs, kind: 'program', records: programRecords.map(item => ({ id: item.id, label: item.namaProker, status: item.publicationStatus })) },
    { source: 'built-in', key: 'revisions', label: 'Revisi Program kerja belum selesai', count: revisions, kind: 'revision', records: revisionRecords.map(item => ({ id: item.id, label: item.namaProker, status: item.publicationStatus })) },
    { source: 'built-in', key: 'imports', label: 'Batch impor draft/pengajuan', count: imports, kind: 'import', records: importRecords.map(item => ({ id: item.id, label: item.sourceFilename, status: item.status })) },
    { source: 'built-in', key: 'previews', label: 'Pratinjau impor belum kedaluwarsa', count: previews, kind: 'import', records: previewRecords.map(item => ({ id: item.id, label: item.sourceFilename, status: item.status })) },
  ];

  for (const [key, provider] of providers) {
    let reported: unknown;
    try {
      reported = await provider(db, periodId);
    } catch (error) {
      throw inventoryFailure(key, error instanceof Error ? error.message : 'gagal dibaca');
    }
    if (!Array.isArray(reported)) throw inventoryFailure(key, 'provider tidak mengembalikan daftar');
    items.push(...(reported as ClosureInventoryItem[]).map(item => ({ ...item, source: key })));
  }

  const seenKeys = new Set<string>();
  const records: ClosureInventoryRecord[] = [];
  for (const item of items) {
    const source = item.source;
    if (typeof item?.key !== 'string' || !item.key || typeof item?.label !== 'string' || !item.label)
      throw inventoryFailure(source, 'ada item inventaris tanpa key/label');
    if (!Number.isSafeInteger(item.count) || item.count < 0)
      throw inventoryFailure(source, `jumlah tidak valid pada "${item.key}"`);
    if (seenKeys.has(item.key)) throw inventoryFailure(source, `key inventaris ganda "${item.key}"`);
    seenKeys.add(item.key);
    if (item.kind !== undefined && (typeof item.kind !== 'string' || !item.kind))
      throw inventoryFailure(source, `kind tidak valid pada "${item.key}"`);
    const reportedRecords = item.records ?? [];
    if (item.count > 0 && item.kind && reportedRecords.length !== item.count)
      throw inventoryFailure(source, `"${item.key}" melaporkan ${item.count} pekerjaan tetapi ${reportedRecords.length} rincian`);
    for (const record of reportedRecords) {
      if (!item.kind) throw inventoryFailure(source, `"${item.key}" melaporkan rincian tanpa kind`);
      if (typeof record?.id !== 'string' || !record.id || typeof record?.status !== 'string' || !record.status)
        throw inventoryFailure(source, `rincian tidak valid pada "${item.key}"`);
      records.push({
        kind: item.kind,
        id: record.id,
        label: typeof record.label === 'string' && record.label ? record.label : item.label,
        status: record.status,
        resolvable: isPeriodWorkResolvable(item.kind, record.status),
      });
    }
  }

  return { items: items.map(({ key, label, count, kind }) => ({ key, label, count, kind: kind ?? null })), records, unresolvedCount: items.reduce((sum, item) => sum + item.count, 0) };
};