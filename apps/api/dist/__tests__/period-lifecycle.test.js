"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const cms_scope_service_1 = require("../services/cms-scope.service");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
// Isolated policy/contract tests only. Real MySQL locking and browser flows remain
// integrated verification; these fakes do not claim database concurrency proof.
const session = (role = 'SEKRETARIS_UMUM') => ({ cmsAccountId: 'account-1', cmsAccount: { id: 'account-1', role, assignments: [{ commissariatId: 'kom-1', periodId: 'period-1', divisionId: 'division-1' }] } });
const scope = { commissariatId: 'kom-1', periodId: 'period-1', divisionId: 'division-1' };
const asPreview = (key) => key === 'membershipImportPreview';
/**
 * Fake inventory db. Counts and records are derived from one number per model,
 * so the count/records invariant holds by construction — `records: false`
 * deliberately breaks it to prove the server refuses the inconsistency.
 */
const inventoryDb = (counts = {}, { records = true, kinds = {} } = {}) => {
    const recordFor = (key, index) => key === 'membership'
        ? { id: `membership-${index}`, name: `Awardee ${index}`, publicationStatus: 'DRAFT' }
        : key === 'programKerja'
            ? { id: `program-${index}`, namaProker: `Program ${index}`, publicationStatus: 'DRAFT' }
            : key === 'programKerjaRevision'
                ? { id: `revision-${index}`, namaProker: `Program ${index}`, publicationStatus: 'DRAFT' }
                : { id: `preview-${index}`, sourceFilename: `awardee-${index}.xlsx`, status: kinds[key] === 'previewReady' ? 'PREVIEW_READY' : 'COMMITTED' };
    const isPreviewReadyQuery = (where) => where?.status === 'PREVIEW_READY' || where?.publicationStatus === 'PREVIEW_READY';
    const keys = ['membership', 'programKerja', 'programKerjaRevision', 'membershipImportPreview'];
    return Object.fromEntries(keys.map((key) => {
        const count = counts[key] ?? 0;
        return [key, {
                count: async ({ where } = {}) => {
                    if (!asPreview(key))
                        return count;
                    return isPreviewReadyQuery(where) === (kinds[key] === 'previewReady') ? count : 0;
                },
                findMany: async ({ where } = {}) => {
                    if (!records)
                        return [];
                    if (asPreview(key) && isPreviewReadyQuery(where) !== (kinds[key] === 'previewReady'))
                        return [];
                    return Array.from({ length: count }, (_value, index) => recordFor(key, index));
                },
            }];
    }));
};
const main = async () => {
    let status = 'OPEN';
    let locks = 0;
    const db = { $queryRaw: async () => { locks++; return [{ id: 'period-1', label: '2025/2026', commissariatId: 'kom-1', lifecycleStatus: status }]; } };
    // Calendar labels do not close a period. ALL roles deny generic closed writes.
    for (const role of ['SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI', 'ADMIN_GLOBAL']) {
        status = 'OPEN';
        await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session(role), scope, db);
        status = 'CLOSED';
        await strict_1.default.rejects(() => (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session(role), scope, db), /hanya-baca/);
    }
    strict_1.default.equal(locks, 6);
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.assertPeriodOpen)(undefined, db), /Periode/);
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.assertPeriodOpen)('missing', { $queryRaw: async () => [] }), /tidak ditemukan/);
    const before = locks;
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session(), { ...scope, commissariatId: 'other' }, db), /outside/);
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session('SEKRETARIS_DIVISI'), { ...scope, divisionId: 'other' }, db), /outside/);
    strict_1.default.equal(locks, before, 'deny scope before reading another period lifecycle');
    // ---------------------------------------------------------------------
    // History read vs write policy: `read` releases the PERIOD (and, for a
    // division secretary, the DIVISION) so history stays readable with no
    // two-year limit, but it NEVER releases the KOMISARIAT and it is never the
    // default. Private-draft filtering stays the caller's obligation.
    // ---------------------------------------------------------------------
    for (const periodId of ['2018', '2020', '2022', '2024', '2026']) {
        strict_1.default.doesNotThrow(() => (0, cms_scope_service_1.assertScopeAccess)(session(), { commissariatId: 'kom-1', periodId }, 'read'));
        strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session(), { commissariatId: 'kom-1', periodId }, 'write'));
        strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session(), { commissariatId: 'other', periodId }, 'read'));
        strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session(), { commissariatId: 'other', periodId }, 'write'));
    }
    // A division secretary may READ other divisions' retained history but never write it.
    strict_1.default.doesNotThrow(() => (0, cms_scope_service_1.assertScopeAccess)(session('SEKRETARIS_DIVISI'), { commissariatId: 'kom-1', periodId: '2018', divisionId: 'division-9' }, 'read'));
    strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session('SEKRETARIS_DIVISI'), { commissariatId: 'kom-1', periodId: '2018', divisionId: 'division-9' }, 'write'));
    strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session('SEKRETARIS_DIVISI'), { commissariatId: 'other', periodId: '2026', divisionId: 'division-1' }, 'read'));
    // Default operation is write: omitting it never broadens access.
    strict_1.default.throws(() => (0, cms_scope_service_1.assertScopeAccess)(session(), { commissariatId: 'kom-1', periodId: '2018' }));
    strict_1.default.doesNotThrow(() => (0, cms_scope_service_1.assertScopeAccess)(session('ADMIN_GLOBAL'), { commissariatId: 'other', periodId: 'anything' }, 'write'));
    // The reusable "is this my own assignment" seam downstream modules can share.
    strict_1.default.equal((0, cms_scope_service_1.isOwnAssignmentScope)(session(), scope), true);
    strict_1.default.equal((0, cms_scope_service_1.isOwnAssignmentScope)(session(), { ...scope, periodId: '2018' }), false);
    strict_1.default.equal((0, cms_scope_service_1.isOwnAssignmentScope)(session('ADMIN_GLOBAL'), { ...scope, periodId: '2018' }), true);
    // ---------------------------------------------------------------------
    // Built-in inventory. Asserted BEFORE any provider is registered, because the
    // registry is process-global and the provider seam below asserts the tx it
    // receives.
    // ---------------------------------------------------------------------
    strict_1.default.equal((await (0, period_lifecycle_service_1.periodClosureInventory)(inventoryDb(), 'period-1')).unresolvedCount, 0);
    const counted = await (0, period_lifecycle_service_1.periodClosureInventory)(inventoryDb({ membership: 2, programKerjaRevision: 1 }), 'period-1');
    strict_1.default.equal(counted.unresolvedCount, 3);
    strict_1.default.equal(counted.records.length, 3, 'records are returned for every counted blocker');
    strict_1.default.ok(counted.records.every(item => item.status === 'DRAFT' && item.resolvable), 'built-in draft records are resolver-addressable');
    strict_1.default.equal(counted.items.find(item => item.key === 'memberships')?.kind, 'membership');
    strict_1.default.equal(counted.items.find(item => item.key === 'previews')?.kind, 'import');
    for (const item of counted.items)
        strict_1.default.ok(item.kind === null || typeof item.kind === 'string', 'every item names its resolver kind or null');
    // An unexpired preview and a committed batch both count, and both are records.
    const previews = await (0, period_lifecycle_service_1.periodClosureInventory)(inventoryDb({ membershipImportPreview: 2 }, { kinds: { membershipImportPreview: 'previewReady' } }), 'period-1');
    strict_1.default.equal(previews.unresolvedCount, 2);
    strict_1.default.equal(previews.items.find(item => item.key === 'previews')?.count, 2);
    strict_1.default.equal(previews.records.filter(item => item.status === 'PREVIEW_READY').length, 2);
    // Import counts and their records use ONE clock, so an expiry boundary cannot
    // make the count and the record list disagree.
    strict_1.default.equal((await (0, period_lifecycle_service_1.periodClosureInventory)(inventoryDb({ membershipImportPreview: 3 }, { kinds: { membershipImportPreview: 'previewReady' } }), 'period-1')).records.length, 3);
    /*
     * The count/records invariant is not provider-only: a built-in count whose
     * records disagree is refused too. The operator gets an actionable
     * `CONFLICT` naming the failing module; the raw count mismatch stays in the
     * server log so internal numbers never leak into the API message.
     */
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(inventoryDb({ membership: 2 }, { records: false }), 'period-1'), (error) => error.status === 409 &&
        error.code === 'CONFLICT' &&
        /tidak dapat diverifikasi/.test(error.message) &&
        !/rincian/.test(error.message));
    // ---------------------------------------------------------------------
    // Provider seam: counts AND provider-reported records both reach the report.
    // ---------------------------------------------------------------------
    const providerDb = inventoryDb();
    (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('test-new-account-requests', async (tx, id) => {
        strict_1.default.equal(tx, providerDb);
        strict_1.default.equal(id, 'period-1');
        return [{ key: 'pendingNewAccounts', label: 'Permintaan akun baru', count: 1, kind: 'accountRequest', records: [{ id: 'request-1', label: 'Divisi Media', status: 'PENDING' }] }];
    });
    (0, period_lifecycle_service_1.registerPeriodWorkResolver)('accountRequest', {
        statuses: ['PENDING'],
        entity: 'ACCOUNT_REQUEST',
        resolve: async ({ id, reason }) => ({ changed: id === 'request-1' ? 1 : 0, before: { status: 'PENDING' }, after: { status: 'CANCELLED', reason }, nextStatus: 'CANCELLED' }),
    });
    const withProvider = await (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1');
    strict_1.default.equal(withProvider.unresolvedCount, 1);
    strict_1.default.deepEqual(withProvider.records, [{ kind: 'accountRequest', id: 'request-1', label: 'Divisi Media', status: 'PENDING', resolvable: true }], 'provider-reported records are included and marked resolvable');
    strict_1.default.equal(withProvider.items.find(item => item.key === 'pendingNewAccounts')?.kind, 'accountRequest');
    strict_1.default.throws(() => (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('test-new-account-requests', async () => []), /Duplicate/);
    strict_1.default.throws(() => (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('memberships', async () => []), /reserved/);
    // A count-only provider (T07's current Awardee-proposal shape) must NOT be
    // silent: the count still refuses closure and reaches `items`, and `kind: null`
    // is the signal the UI uses to say "resolve this in its own module".
    (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('test-count-only', async () => [{ key: 'membershipChanges', label: 'Usulan perubahan Awardee pada entri terbit', count: 2 }]);
    const countOnly = await (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1');
    strict_1.default.equal(countOnly.unresolvedCount, 3, 'a count-only provider blocker still refuses ordinary closure');
    strict_1.default.deepEqual(countOnly.items.find(item => item.key === 'membershipChanges'), { key: 'membershipChanges', label: 'Usulan perubahan Awardee pada entri terbit', count: 2, kind: null }, 'a count-only blocker is reported, never dropped, and marked as having no resolver here');
    // Resolver seam: a provider kind is resolvable without editing the controller.
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkKind)('accountRequest'), true);
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkKind)('membershipChange'), false, 'an unregistered downstream kind is rejected');
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('accountRequest', 'PENDING'), true);
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('accountRequest', 'APPROVED'), false);
    strict_1.default.deepEqual((0, period_lifecycle_service_1.periodWorkResolvableStatuses)('membership'), ['DRAFT', 'REJECTED']);
    strict_1.default.deepEqual((0, period_lifecycle_service_1.periodWorkResolvableStatuses)('import'), ['PREVIEW_READY', 'COMMITTED', 'REJECTED']);
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('membership', 'SUBMITTED'), false, 'submitted work goes through ordinary review, never abandonment');
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('membership', 'APPROVED'), false);
    strict_1.default.ok((0, period_lifecycle_service_1.periodWorkKinds)().includes('membership') && (0, period_lifecycle_service_1.periodWorkKinds)().includes('accountRequest'));
    strict_1.default.throws(() => (0, period_lifecycle_service_1.registerPeriodWorkResolver)('accountRequest', { statuses: ['X'], resolve: async () => ({ changed: 1 }) }), /Duplicate/);
    strict_1.default.throws(() => (0, period_lifecycle_service_1.registerPeriodWorkResolver)('emptyStates', { statuses: [], resolve: async () => ({ changed: 1 }) }), /at least one/);
    strict_1.default.throws(() => (0, period_lifecycle_service_1.registerPeriodWorkResolver)('noResolve', { statuses: ['DRAFT'] }), /implement resolve/);
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.resolvePeriodWorkItem)({ db: providerDb, kind: 'missingKind', id: 'request-1', reason: 'x', periodId: 'period-1', accountId: 'a' }), /tidak dikenal/);
    // A T07-shaped resolver (Awardee proposal over a PUBLISHED live row) receives
    // the acting account so it can write its own domain audit in the same tx.
    let resolverSaw = null;
    (0, period_lifecycle_service_1.registerPeriodWorkResolver)('membershipChange', {
        statuses: ['DRAFT', 'SUBMITTED'],
        entity: 'MEMBERSHIP_CHANGE',
        resolve: async ({ db, accountId, reason }) => {
            resolverSaw = { accountId, onClosureTx: db === providerDb };
            return { changed: 1, before: { status: 'SUBMITTED' }, after: { status: 'CANCELLED', reason }, nextStatus: 'CANCELLED' };
        },
    });
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('membershipChange', 'SUBMITTED'), true);
    strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkResolvable)('membershipChange', 'APPROVED'), false, 'an approved proposal is terminal, never abandoned');
    const proposal = await (0, period_lifecycle_service_1.resolvePeriodWorkItem)({ db: providerDb, kind: 'membershipChange', id: 'change-1', reason: 'Ditinggalkan', periodId: 'period-1', accountId: 'admin-1' });
    strict_1.default.equal(proposal.changed, 1);
    strict_1.default.equal(proposal.entity, 'MEMBERSHIP_CHANGE');
    strict_1.default.deepEqual(resolverSaw, { accountId: 'admin-1', onClosureTx: true });
    const resolved = await (0, period_lifecycle_service_1.resolvePeriodWorkItem)({ db: providerDb, kind: 'accountRequest', id: 'request-1', reason: 'Tidak dilanjutkan', periodId: 'period-1', accountId: 'admin-1' });
    strict_1.default.equal(resolved.changed, 1);
    strict_1.default.equal(resolved.entity, 'ACCOUNT_REQUEST');
    strict_1.default.equal(resolved.nextStatus, 'CANCELLED');
    strict_1.default.equal((await (0, period_lifecycle_service_1.resolvePeriodWorkItem)({ db: providerDb, kind: 'accountRequest', id: 'other', reason: 'x', periodId: 'period-1', accountId: 'admin-1' })).changed, 0, 'a mismatched record reports 0 so the caller returns 409');
    /*
     * Fail-closed inventory: closure must never proceed on an unverified count.
     *
     * The registry has no unregister, so every deliberately-broken provider stays
     * registered for the rest of the file and is gated by `armed`. Exactly one
     * provider is armed per assertion; the rest return a valid empty list.
     *
     * Every failure below surfaces to the operator as the SAME actionable
     * `CONFLICT` naming the culpable module; the specific reason is written to the
     * server log only, so internal counts and provider text never reach the API
     * response. The `details` helper asserts that contract instead of pinning the
     * internal wording, which would make the log message part of the public API.
     */
    const armed = new Set();
    const gated = (key, broken, healthy) => (0, period_lifecycle_service_1.registerPeriodInventoryProvider)(key, async () => (armed.has(key) ? broken() : healthy()));
    const arm = (key) => { armed.add(key); return () => armed.delete(key); };
    /*
     * `forbidden` must be a phrase that exists ONLY in the log detail, never in the
     * operator message. Patterns are anchored to the detail's own wording (e.g.
     * `jumlah tidak valid pada`) so a module name that happens to contain the same
     * word (like "test-negative-count") cannot make this assertion self-defeating.
     */
    const invariantFailure = (moduleKey, forbidden) => (error) => {
        strict_1.default.equal(error.status, 409, 'an unverifiable inventory is an actionable conflict, not a 500');
        strict_1.default.equal(error.code, 'CONFLICT');
        strict_1.default.match(error.message, new RegExp(`"${moduleKey}"`), 'the operator message names the failing module');
        strict_1.default.match(error.message, /tidak dapat diverifikasi/);
        strict_1.default.doesNotMatch(error.message, forbidden, 'internal detail stays in the server log');
        return true;
    };
    gated('test-provider-failure', async () => { throw new Error('inventory unavailable'); }, async () => []);
    let release = arm('test-provider-failure');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-provider-failure', /inventory unavailable/));
    release();
    // Provider yang mengembalikan bentuk salah harus ditolak, bukan diam-diam dipakai.
    gated('test-not-a-list', async () => ({ count: 1 }), async () => []);
    release = arm('test-not-a-list');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-not-a-list', /daftar/));
    release();
    gated('test-count-without-records', async () => [{ key: 'silentGap', label: 'Under-reported', count: 3, kind: 'accountRequest' }], async () => []);
    release = arm('test-count-without-records');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-count-without-records', /rincian/), 'a counted blocker with no addressable record cannot silently under-report');
    release();
    gated('test-records-without-kind', async () => [{ key: 'orphanRecords', label: 'Orphan', count: 1, records: [{ id: 'x', label: 'x', status: 'PENDING' }] }], async () => []);
    release = arm('test-records-without-kind');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-records-without-kind', /rincian tanpa kind/));
    release();
    gated('test-negative-count', async () => [{ key: 'negative', label: 'Negative', count: -1 }], async () => []);
    release = arm('test-negative-count');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-negative-count', /jumlah tidak valid pada/));
    release();
    gated('test-duplicate-key', async () => [{ key: 'memberships', label: 'Clash', count: 0 }], async () => []);
    release = arm('test-duplicate-key');
    await strict_1.default.rejects(() => (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1'), invariantFailure('test-duplicate-key', /key inventaris ganda/));
    release();
    // Nothing armed: the registry is healthy again. Both a record-bearing provider
    // and a count-only provider still contribute to the same total.
    strict_1.default.equal((await (0, period_lifecycle_service_1.periodClosureInventory)(providerDb, 'period-1')).unresolvedCount, 3);
};
main().catch(error => { console.error(error); process.exitCode = 1; });
