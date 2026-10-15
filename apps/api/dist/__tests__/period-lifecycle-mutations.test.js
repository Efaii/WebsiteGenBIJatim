"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const prisma_1 = require("../lib/prisma");
const program = __importStar(require("../controllers/program.controller"));
const membership = __importStar(require("../controllers/membership-cms.controller"));
const membership_import_service_1 = require("../services/membership-import.service");
const master_controller_1 = require("../controllers/master.controller");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
// Authenticated application seam with isolated persistence doubles. No real DB/files.
const main = async () => {
    const account = { id: 'account-1', role: 'SEKRETARIS_DIVISI', assignments: [{ commissariatId: 'kom-1', periodId: 'period-1', divisionId: 'division-1' }] };
    const session = { cmsAccountId: account.id, cmsAccount: account };
    const row = { id: 'program-1', commissariatId: 'kom-1', periodId: 'period-1', divisionId: 'division-1', authorAccountId: account.id, publicationStatus: 'DRAFT', revisions: [] };
    const revision = { id: 'revision-1', programKerjaId: row.id, programKerja: row, cancelledAt: null, publicationStatus: 'DRAFT' };
    const preview = { id: 'preview-1', cmsAccountId: account.id, commissariatId: 'kom-1', periodId: 'period-1', status: 'PREVIEW_READY', rows: [], expiresAt: new Date(Date.now() + 60000) };
    let writes = 0;
    let currentStatus = 'CLOSED';
    /** Jumlah lock Periode yang benar-benar diambil; lock Membership tidak dihitung. */
    let locks = 0;
    /**
     * Inventory counts and their record lists share one source of truth, because
     * `periodClosureInventory` refuses a count that disagrees with its records.
     */
    let membershipCount = 0;
    /**
     * T07 registers its Awardee-proposal provider on module load, so closing a
     * period always consults it. `membershipChangeError` simulates that module
     * being unreadable, which must fail closed rather than under-report.
     */
    let membershipChangeError = null;
    const membershipRecord = { id: 'membership-1', name: 'Awardee', publicationStatus: 'DRAFT' };
    /**
     * Baris Membership lengkap dengan scope-nya. Tanpa `commissariatId`/`periodId`
     * yang terisi, guard periode tidak punya Periode untuk diperiksa dan menolak
     * dengan alasan yang salah, sehingga uji akan lulus karena kebetulan.
     */
    const membershipRow = {
        id: 'membership-1',
        commissariatId: 'kom-1',
        periodId: 'period-1',
        divisionId: null,
        contentVersion: 0,
        name: 'Awardee',
        position: 'Staff',
        studyProgram: 'Teknik',
        publicationStatus: 'DRAFT',
        membershipStatus: 'ACTIVE',
        updatedAt: new Date(),
    };
    const write = async () => { writes++; throw new Error('unexpected write'); };
    const empty = { count: async () => 0, findMany: async () => [], update: write, updateMany: write, create: write, createMany: write };
    const tx = {
        /*
         * Satu `$queryRaw` dipakai untuk dua lock berbeda: `Period ... FOR UPDATE`
         * oleh guard periode, dan `Membership ... FOR UPDATE` saat memuat baris
         * induk usulan. SQL-nya dibedakan di sini supaya masing-masing mengembalikan
         * baris yang benar — kalau tidak, lock Membership akan "mengembalikan"
         * Periode dan guard berjalan dengan scope yang salah.
         */
        $queryRaw: async (strings) => {
            const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
            if (sql.includes('FROM Membership'))
                return [membershipRow];
            locks += 1;
            return [{ id: 'period-1', label: '2025/2026', commissariatId: 'kom-1', lifecycleStatus: currentStatus }];
        },
        programKerja: { ...empty, findUnique: async () => row },
        period: {
            ...empty,
            findUnique: async () => ({
                id: 'period-1',
                label: '2025/2026',
                commissariatId: 'kom-1',
                lifecycleStatus: currentStatus,
                closedAt: null,
            }),
        },
        programKerjaRevision: { ...empty, findUnique: async () => revision },
        membership: { ...empty, findUnique: async () => membershipRow },
        membershipImportPreview: { ...empty, findUnique: async () => preview },
        membershipChange: {
            ...empty,
            /*
             * Jalur keputusan admin harus membaca usulan lebih dulu untuk mengetahui
             * Periode-nya — itu sebabnya guard periode baru berjalan setelah baris
             * ditemukan. Ganda ini menyediakan baris tersebut supaya penolakan yang
             * diuji benar-benar berasal dari lifecycle, bukan dari "usulan hilang".
             */
            findUnique: async () => ({
                id: '123e4567-e89b-42d3-a456-426614174000',
                membershipId: 'membership-1',
                kind: 'UPDATE',
                source: 'MANUAL',
                status: 'SUBMITTED',
                editVersion: 1,
                divisionId: null,
                name: 'Awardee',
                position: 'Staff',
                studyProgram: 'Teknik',
                rejectionReason: null,
                cancellationReason: null,
                baselineContentVersion: 0,
                baselineSnapshot: { name: 'Awardee', position: 'Staff', studyProgram: 'Teknik', divisionId: null },
                activeMembershipKey: 'membership-1',
                submittedAt: new Date(),
                reviewedAt: null,
                appliedAt: null,
                cancelledAt: null,
                supersededAt: null,
                sourceImportRowId: null,
                authorAccountId: null,
                reviewerAccountId: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                membership: membershipRow,
            }),
            findMany: async () => { if (membershipChangeError)
                throw membershipChangeError; return []; },
        },
        division: { findFirst: async () => ({ id: 'division-1', name: 'Media' }) },
        auditEvent: { create: write, createMany: write },
    };
    tx.membership.count = async () => membershipCount;
    tx.membership.findMany = async () => (membershipCount > 0 ? [membershipRecord] : []);
    const originalTx = prisma_1.prisma.$transaction;
    const originalPreview = prisma_1.prisma.membershipImportPreview.findUnique;
    const originalPeriod = prisma_1.prisma.period.findFirst;
    const originalKom = prisma_1.prisma.commissariat.findUnique;
    prisma_1.prisma.$transaction = async (callback) => callback(tx);
    prisma_1.prisma.membershipImportPreview.findUnique = async () => preview;
    prisma_1.prisma.period.findFirst = async () => ({ id: 'period-1', commissariatId: 'kom-1', label: '2025/2026' });
    prisma_1.prisma.commissariat.findUnique = async () => ({ id: 'kom-1' });
    const response = { locals: {}, json: (value) => value, setHeader: () => undefined };
    /*
     * Setiap handler menerima payload yang SAH menurut kontraknya masing-masing,
     * supaya penolakannya benar-benar berasal dari kebijakan periode tertutup dan
     * bukan dari validasi bentuk lebih dulu. Kontrak T09 memakai skema strict,
     * jadi field asing seperti `status` tidak boleh diselipkan ke payload tulis.
     */
    const programBody = {
        title: 'Program',
        description: 'Narrative',
        format: 'Offline',
        objectives: ['KPI'],
        kpiTukTarget: '<p>50 peserta</p>',
    };
    const req = {
        cmsSession: session,
        params: { id: row.id, revisionId: revision.id },
        query: {},
        body: { ...programBody },
        file: { size: 5, mimetype: 'application/pdf', originalname: 'proposal.pdf', buffer: Buffer.from('%PDF-') },
    };
    try {
        /*
         * Rute tulis Program Kerja. Payload disesuaikan per handler: transisi hanya
         * butuh `status`, unggah dokumen butuh `kind`, dan rute tulis butuh field
         * perencanaan yang sah.
         */
        const programWriteCases = [
            [() => program.createProgram(req, response), { ...programBody }, false],
            [() => program.previewProgram(req, response), { ...programBody }, false],
            [() => program.updateProgram(req, response), { ...programBody }, false],
            // Revisi hanya masuk akal untuk Program Kerja yang sudah terbit.
            [() => program.createProgramRevision(req, response), { ...programBody }, true],
            [() => program.transitionProgramRevision(req, response), { status: 'SUBMITTED' }, false],
            [() => program.transitionProgram(req, response), { status: 'SUBMITTED' }, false],
            [() => program.transitionProgramExecution(req, response), { executionStatus: 'ONGOING' }, false],
            [() => program.uploadProgramArtifact(req, response), { kind: 'proposal' }, false],
        ];
        for (const [handler, body, published] of programWriteCases) {
            row.publicationStatus = published ? 'PUBLISHED' : 'DRAFT';
            req.body = body;
            await strict_1.default.rejects(handler, /hanya-baca/);
        }
        account.role = 'SEKRETARIS_UMUM';
        for (const handler of [membership.createMembership, membership.updateMembership, membership.submitMembershipChanges]) {
            req.body = { name: 'Awardee', position: 'Staff', studyProgram: 'Teknik' };
            await strict_1.default.rejects(() => handler(req, response), /hanya-baca/);
        }
        await strict_1.default.rejects(() => (0, membership_import_service_1.createMembershipPreview)(session, Buffer.alloc(0), 'awardee.xlsx', 'kom-1', 'period-1'), /hanya-baca/);
        await strict_1.default.rejects(() => (0, membership_import_service_1.commitMembershipPreview)(session, preview.id), /hanya-baca/);
        preview.status = 'COMMITTED';
        await strict_1.default.rejects(() => (0, membership_import_service_1.transitionMembershipImport)(session, preview.id, 'SUBMITTED'), /hanya-baca/);
        account.role = 'ADMIN_GLOBAL';
        /*
         * Rute keputusan admin. Identifier per handler berbeda: `publishProgram`
         * memakai ID Program Kerja, sedangkan keputusan Awardee memakai ID USULAN.
         * Keduanya harus berbentuk sah agar penolakan berasal dari guard periode,
         * bukan dari baris yang tidak ditemukan.
         */
        const proposalId = '123e4567-e89b-42d3-a456-426614174000';
        const adminDecisionCases = [
            [() => program.publishProgram(req, response), row.id],
            [() => membership.approveMembership(req, response), proposalId],
            [() => membership.rejectMembership(req, response), proposalId],
        ];
        for (const [handler, id] of adminDecisionCases) {
            req.params = { id, revisionId: revision.id };
            req.body = { reason: 'Reviewed reason', expectedEditVersion: 1 };
            await strict_1.default.rejects(handler, /hanya-baca/);
        }
        // Ordinary close inventories pending work and never silently cancels it.
        currentStatus = 'OPEN';
        membershipCount = 1;
        req.params.id = 'period-1';
        req.body = { reason: 'Selesai' };
        await strict_1.default.rejects(() => (0, master_controller_1.closePeriod)(req, response), /belum dapat ditutup/);
        strict_1.default.equal(writes, 0);
        // Fail closed: if a registered provider (here T07's Awardee proposals)
        // cannot be read, closure is refused as a 409 instead of under-reporting.
        membershipCount = 0;
        membershipChangeError = new Error('membership_change unavailable');
        await strict_1.default.rejects(() => (0, master_controller_1.closePeriod)(req, response), (error) => error.status === 409 && /tidak dapat diverifikasi/.test(error.message));
        await strict_1.default.rejects(() => (0, master_controller_1.getPeriodClosureInventory)(req, response), /tidak dapat diverifikasi/);
        strict_1.default.equal(writes, 0, 'an unverifiable inventory never closes a period');
        membershipChangeError = null;
        // The read-only inventory reports the same blocker with an addressable record.
        membershipCount = 1;
        const inventory = await (0, master_controller_1.getPeriodClosureInventory)(req, response);
        strict_1.default.equal(inventory.data.unresolvedCount, 1);
        strict_1.default.deepEqual(inventory.data.records, [{ kind: 'membership', id: 'membership-1', label: 'Awardee', status: 'DRAFT', resolvable: true }]);
        strict_1.default.equal(inventory.data.items.find((item) => item.key === 'memberships').kind, 'membership');
        strict_1.default.equal(inventory.data.period.lifecycleStatus, 'OPEN');
        strict_1.default.equal(writes, 0, 'reading the inventory never writes');
        // Explicit resolver cannot resolve SUBMITTED work through abandonment.
        tx.membership.updateMany = async () => ({ count: 0 });
        tx.membership.findFirst = async () => ({ publicationStatus: 'SUBMITTED' });
        req.body = { kind: 'membership', id: '123e4567-e89b-42d3-a456-426614174000', reason: 'Tidak dilanjutkan' };
        await strict_1.default.rejects(() => (0, master_controller_1.resolvePeriodWork)(req, response), /persetujuan biasa/);
        strict_1.default.equal(writes, 0);
        // An unregistered kind is a validation error, not a silent no-op.
        req.body = { kind: 'membershipChange', id: '123e4567-e89b-42d3-a456-426614174000', reason: 'Tidak dilanjutkan' };
        await strict_1.default.rejects(() => (0, master_controller_1.resolvePeriodWork)(req, response), /Pilih pekerjaan/);
        strict_1.default.equal(writes, 0);
        // A downstream module registers BOTH halves and the unedited controller
        // resolves its kind in-process, with reason + before/after audited.
        // The registry has no unregister, so this provider is gated by a flag and
        // switched off again before the "clean inventory" closure below.
        let accountRequests = 0;
        (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('test-account-requests', async () => accountRequests === 0
            ? []
            : [{ key: 'accountRequests', label: 'Permintaan akun baru', count: accountRequests, kind: 'accountRequest', records: Array.from({ length: accountRequests }, () => ({ id: '123e4567-e89b-42d3-a456-426614174000', label: 'Divisi Media', status: 'PENDING' })) }]);
        let resolvedKind = '';
        (0, period_lifecycle_service_1.registerPeriodWorkResolver)('accountRequest', {
            statuses: ['PENDING'],
            entity: 'ACCOUNT_REQUEST',
            resolve: async ({ db, periodId, id, reason }) => {
                resolvedKind = `${db === tx}:${periodId}:${id}`;
                return { changed: 1, before: { status: 'PENDING' }, after: { status: 'CANCELLED', reason }, nextStatus: 'CANCELLED' };
            },
        });
        // A T07-shaped resolver (Awardee proposal) receives the acting account and
        // runs on the closure transaction. Nothing here mutates a live Membership row.
        let proposalAccount = '';
        (0, period_lifecycle_service_1.registerPeriodWorkResolver)('membershipChange', {
            statuses: ['DRAFT', 'SUBMITTED'],
            entity: 'MEMBERSHIP_CHANGE',
            resolve: async ({ db, accountId, reason }) => {
                proposalAccount = `${db === tx}:${accountId}`;
                return { changed: 1, before: { status: 'SUBMITTED' }, after: { status: 'CANCELLED', reason }, nextStatus: 'CANCELLED' };
            },
        });
        membershipCount = 0;
        accountRequests = 1;
        const providerInventory = await (0, master_controller_1.getPeriodClosureInventory)(req, response);
        strict_1.default.equal(providerInventory.data.unresolvedCount, 1);
        strict_1.default.deepEqual(providerInventory.data.records, [{ kind: 'accountRequest', id: '123e4567-e89b-42d3-a456-426614174000', label: 'Divisi Media', status: 'PENDING', resolvable: true }]);
        const resolvedAudits = [];
        tx.auditEvent.create = async ({ data }) => {
            writes++;
            strict_1.default.equal(data.action, 'PERIOD_WORK_RESOLVED');
            strict_1.default.equal(data.periodId, 'period-1');
            if (data.entity === 'ACCOUNT_REQUEST') {
                strict_1.default.equal(data.newStatus, 'CANCELLED');
                strict_1.default.equal(data.metadata.reason, 'Tidak dilanjutkan');
                strict_1.default.equal(data.metadata.kind, 'accountRequest');
                strict_1.default.deepEqual(data.metadata.after, { status: 'CANCELLED', reason: 'Tidak dilanjutkan' });
                strict_1.default.deepEqual(data.metadata.before, { status: 'PENDING' });
            }
            else {
                strict_1.default.equal(data.entity, 'MEMBERSHIP_CHANGE', 'the resolver decides the audit entity');
                strict_1.default.equal(data.metadata.kind, 'membershipChange');
                strict_1.default.deepEqual(data.metadata.before, { status: 'SUBMITTED' });
            }
            resolvedAudits.push({ entity: data.entity, newStatus: data.newStatus });
            return data;
        };
        req.body = { kind: 'accountRequest', id: '123e4567-e89b-42d3-a456-426614174000', reason: 'Tidak dilanjutkan' };
        await (0, master_controller_1.resolvePeriodWork)(req, response);
        strict_1.default.equal(resolvedKind, `true:period-1:123e4567-e89b-42d3-a456-426614174000`, 'the resolver runs on the closure transaction and the locked period');
        strict_1.default.equal(writes, 1);
        // The same seam resolves a T07-shaped proposal kind without touching the controller.
        req.body = { kind: 'membershipChange', id: '123e4567-e89b-42d3-a456-426614174001', reason: 'Ditinggalkan' };
        await (0, master_controller_1.resolvePeriodWork)(req, response);
        strict_1.default.equal(proposalAccount, `true:${account.id}`);
        strict_1.default.equal(writes, 2);
        strict_1.default.deepEqual(resolvedAudits.map(item => item.entity), ['ACCOUNT_REQUEST', 'MEMBERSHIP_CHANGE'], 'audit records before/after for every kind, including provider-registered ones');
        // The provider blocker still refuses ordinary closure, and its label is named.
        membershipCount = 0;
        req.body = { reason: 'Selesai' };
        await strict_1.default.rejects(() => (0, master_controller_1.closePeriod)(req, response), /Permintaan akun baru: 1/);
        accountRequests = 0;
        // Clean inventory permits exactly one explicit closure plus audit; no account/session delegate exists.
        // `writes` is 2 here: one PERIOD_WORK_RESOLVED audit per explicit resolve-work above.
        tx.period = { update: async ({ data }) => { writes++; currentStatus = data.lifecycleStatus; return { id: 'period-1', ...data }; } };
        tx.auditEvent.create = async ({ data }) => { writes++; strict_1.default.equal(data.action, 'PERIOD_CLOSED'); strict_1.default.equal(data.metadata.reason, 'Selesai'); return data; };
        req.body = { reason: 'Selesai' };
        const responseValue = await (0, master_controller_1.closePeriod)(req, response);
        strict_1.default.equal(responseValue.data.lifecycleStatus, 'CLOSED');
        strict_1.default.equal(writes, 4, 'closure writes exactly the period row and one audit row on top of the two resolve-work audits');
        await strict_1.default.rejects(() => (0, master_controller_1.closePeriod)(req, response), /hanya-baca/);
        strict_1.default.equal(writes, 4, 'a repeated closure never duplicates audit or changes accounts');
    }
    finally {
        prisma_1.prisma.$transaction = originalTx;
        prisma_1.prisma.membershipImportPreview.findUnique = originalPreview;
        prisma_1.prisma.period.findFirst = originalPeriod;
        prisma_1.prisma.commissariat.findUnique = originalKom;
    }
};
main().catch(error => { console.error(error); process.exitCode = 1; });
