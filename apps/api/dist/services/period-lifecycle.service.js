"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.periodClosureInventory = exports.resolvePeriodWorkItem = exports.isPeriodWorkResolvable = exports.periodWorkResolvableStatuses = exports.isPeriodWorkKind = exports.periodWorkKinds = exports.registerPeriodWorkResolver = exports.registerPeriodInventoryProvider = exports.withPeriodMutation = exports.assertPeriodMutationAccess = exports.assertPeriodOpen = void 0;
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const cms_scope_service_1 = require("./cms-scope.service");
/** News and existing-account recovery must NOT call this period-bound policy.
 * Generic Admin writes are denied too; T14 needs an explicit reasoned correction action.
 */
const assertPeriodOpen = async (periodId, db) => {
    if (!periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'Periode tidak tersedia untuk perubahan biasa.', 403);
    // All period-bound writers and closure acquire this same row lock inside their transaction.
    // Use the locking read's CURRENT value, not a repeatable-read snapshot established
    // by an earlier resource lookup in the transaction (an already-open form can be stale).
    const rows = await db.$queryRaw `SELECT * FROM Period WHERE id = ${periodId} FOR UPDATE`;
    const period = rows[0];
    if (!period)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    if (period.lifecycleStatus !== 'OPEN')
        throw new api_error_1.ApiError('FORBIDDEN', 'Periode ditutup: histori hanya-baca. Koreksi Admin memerlukan tindakan koreksi khusus dengan alasan.', 403);
    return period;
};
exports.assertPeriodOpen = assertPeriodOpen;
const assertPeriodMutationAccess = async (session, scope, db) => {
    (0, cms_scope_service_1.assertScopeAccess)(session, scope, 'write');
    const period = await (0, exports.assertPeriodOpen)(scope.periodId, db);
    if (!scope.commissariatId || period.commissariatId !== scope.commissariatId)
        throw new api_error_1.ApiError('FORBIDDEN', 'The requested period is outside the CMS scope.', 403);
    return period;
};
exports.assertPeriodMutationAccess = assertPeriodMutationAccess;
/** Explicit transaction boundary; callbacks must use tx for all persistence. */
const withPeriodMutation = (session, scope, operation) => prisma_1.prisma.$transaction(async (tx) => {
    await (0, exports.assertPeriodMutationAccess)(session, scope, tx);
    return operation(tx);
});
exports.withPeriodMutation = withPeriodMutation;
const BUILT_IN_INVENTORY_KEYS = ['memberships', 'programs', 'revisions', 'imports', 'previews'];
const providers = new Map();
const registerPeriodInventoryProvider = (key, provider) => {
    if (!key || typeof key !== 'string')
        throw new Error('Period inventory provider needs a non-empty key.');
    if (BUILT_IN_INVENTORY_KEYS.includes(key))
        throw new Error(`Period inventory provider key is reserved: ${key}`);
    if (providers.has(key))
        throw new Error(`Duplicate period inventory provider: ${key}`);
    providers.set(key, provider);
};
exports.registerPeriodInventoryProvider = registerPeriodInventoryProvider;
const ABANDONED_DRAFT_STATES = ['DRAFT', 'REJECTED'];
const builtInResolvers = {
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
const resolvers = new Map(Object.entries(builtInResolvers));
/** Register the abandonment action for a provider-reported blocker kind. */
const registerPeriodWorkResolver = (kind, resolver) => {
    if (!kind || typeof kind !== 'string')
        throw new Error('Period work resolver needs a non-empty kind.');
    if (resolvers.has(kind))
        throw new Error(`Duplicate period work resolver: ${kind}`);
    if (!Array.isArray(resolver?.statuses) || resolver.statuses.length === 0)
        throw new Error(`Period work resolver ${kind} must declare at least one resolvable status.`);
    if (typeof resolver.resolve !== 'function')
        throw new Error(`Period work resolver ${kind} must implement resolve().`);
    resolvers.set(kind, resolver);
};
exports.registerPeriodWorkResolver = registerPeriodWorkResolver;
/** Kinds `POST /periods/:id/resolve-work` accepts right now. */
const periodWorkKinds = () => [...resolvers.keys()];
exports.periodWorkKinds = periodWorkKinds;
const isPeriodWorkKind = (kind) => typeof kind === 'string' && resolvers.has(kind);
exports.isPeriodWorkKind = isPeriodWorkKind;
/** States the resolver for `kind` may abandon; empty when the kind is unknown. */
const periodWorkResolvableStatuses = (kind) => resolvers.get(kind)?.statuses ?? [];
exports.periodWorkResolvableStatuses = periodWorkResolvableStatuses;
const isPeriodWorkResolvable = (kind, status) => (0, exports.periodWorkResolvableStatuses)(kind).includes(status);
exports.isPeriodWorkResolvable = isPeriodWorkResolvable;
/** Abandon exactly one record. The caller owns the transaction, the lock and the 409. */
const resolvePeriodWorkItem = async (input) => {
    const resolver = resolvers.get(input.kind);
    if (!resolver)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Jenis pekerjaan tidak dikenal.', 400, { kind: ['UNKNOWN_KIND'] });
    const outcome = await resolver.resolve(input);
    return { ...outcome, entity: resolver.entity ?? input.kind.toUpperCase() };
};
exports.resolvePeriodWorkItem = resolvePeriodWorkItem;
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
const inventoryFailure = (moduleKey, detail) => {
    console.error('[period-lifecycle] closure inventory failed', { module: moduleKey, detail });
    return new api_error_1.ApiError('CONFLICT', `Inventaris penutupan tidak dapat diverifikasi pada modul "${moduleKey}". Penutupan dibatalkan; periksa modul tersebut lalu muat ulang inventaris.`, 409);
};
const periodClosureInventory = async (db, periodId) => {
    const unresolved = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'];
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
    const items = [
        { source: 'built-in', key: 'memberships', label: 'Awardee draft/pengajuan/perbaikan', count: memberships, kind: 'membership', records: members.map(item => ({ id: item.id, label: item.name, status: item.publicationStatus })) },
        { source: 'built-in', key: 'programs', label: 'Program kerja draft/pengajuan/perbaikan', count: programs, kind: 'program', records: programRecords.map(item => ({ id: item.id, label: item.namaProker, status: item.publicationStatus })) },
        { source: 'built-in', key: 'revisions', label: 'Revisi Program kerja belum selesai', count: revisions, kind: 'revision', records: revisionRecords.map(item => ({ id: item.id, label: item.namaProker, status: item.publicationStatus })) },
        { source: 'built-in', key: 'imports', label: 'Batch impor draft/pengajuan', count: imports, kind: 'import', records: importRecords.map(item => ({ id: item.id, label: item.sourceFilename, status: item.status })) },
        { source: 'built-in', key: 'previews', label: 'Pratinjau impor belum kedaluwarsa', count: previews, kind: 'import', records: previewRecords.map(item => ({ id: item.id, label: item.sourceFilename, status: item.status })) },
    ];
    for (const [key, provider] of providers) {
        let reported;
        try {
            reported = await provider(db, periodId);
        }
        catch (error) {
            throw inventoryFailure(key, error instanceof Error ? error.message : 'gagal dibaca');
        }
        if (!Array.isArray(reported))
            throw inventoryFailure(key, 'provider tidak mengembalikan daftar');
        items.push(...reported.map(item => ({ ...item, source: key })));
    }
    const seenKeys = new Set();
    const records = [];
    for (const item of items) {
        const source = item.source;
        if (typeof item?.key !== 'string' || !item.key || typeof item?.label !== 'string' || !item.label)
            throw inventoryFailure(source, 'ada item inventaris tanpa key/label');
        if (!Number.isSafeInteger(item.count) || item.count < 0)
            throw inventoryFailure(source, `jumlah tidak valid pada "${item.key}"`);
        if (seenKeys.has(item.key))
            throw inventoryFailure(source, `key inventaris ganda "${item.key}"`);
        seenKeys.add(item.key);
        if (item.kind !== undefined && (typeof item.kind !== 'string' || !item.kind))
            throw inventoryFailure(source, `kind tidak valid pada "${item.key}"`);
        const reportedRecords = item.records ?? [];
        if (item.count > 0 && item.kind && reportedRecords.length !== item.count)
            throw inventoryFailure(source, `"${item.key}" melaporkan ${item.count} pekerjaan tetapi ${reportedRecords.length} rincian`);
        for (const record of reportedRecords) {
            if (!item.kind)
                throw inventoryFailure(source, `"${item.key}" melaporkan rincian tanpa kind`);
            if (typeof record?.id !== 'string' || !record.id || typeof record?.status !== 'string' || !record.status)
                throw inventoryFailure(source, `rincian tidak valid pada "${item.key}"`);
            records.push({
                kind: item.kind,
                id: record.id,
                label: typeof record.label === 'string' && record.label ? record.label : item.label,
                status: record.status,
                resolvable: (0, exports.isPeriodWorkResolvable)(item.kind, record.status),
            });
        }
    }
    return { items: items.map(({ key, label, count, kind }) => ({ key, label, count, kind: kind ?? null })), records, unresolvedCount: items.reduce((sum, item) => sum + item.count, 0) };
};
exports.periodClosureInventory = periodClosureInventory;
