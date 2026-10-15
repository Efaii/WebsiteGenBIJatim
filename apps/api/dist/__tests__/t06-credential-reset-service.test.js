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
const account_request_1 = require("../domain/account-request");
const credential_reset_1 = require("../domain/credential-reset");
const credential_delivery_service_1 = require("../services/credential-delivery.service");
const credential_reset_service_1 = require("../services/credential-reset.service");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
/*
 * Perilaku permintaan reset kredensial pada seam layanan (T06 / issue #120),
 * dengan pengganti persistensi terisolasi. TIDAK ada database, berkas, kunci
 * enkripsi, atau jaringan nyata yang disentuh.
 *
 * Berkas ini hanya mengklaim apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope pada jalur pengajuan dan daftar, bentuk inventaris
 * penutupan (termasuk invariant count = records.length milik T02), kontrak
 * resolver pembatalan, dan SELURUH jalur penolakan keputusan (alasan wajib,
 * periode tertutup, akun target nonaktif, pengaju tidak berwenang, sudah
 * diputuskan, kind yang salah).
 *
 * KESENGAJAAN: jalur SUKSES persetujuan — yang benar-benar memanggil
 * `generateTemporaryPassword`, `hashPassword` (bcrypt), `createCredentialDelivery`
 * (AES-256-GCM), dan transaksi MySQL nyata — TIDAK diuji di sini. Mengarang
 * double untuk langkah itu akan menguji tiruan saya sendiri, bukan perilakunya.
 * Bukti "persetujuan menghasilkan tepat satu kredensial, password lama tidak
 * berlaku, dan sesi lama dicabut" karena itu ada pada suite integrasi ber-guard
 * (`t06-credential-reset.integration.test.ts`), bukan diklaim di sini.
 */
const UUID = {
    kom: '11111111-1111-4111-8111-111111111111',
    otherKom: '22222222-2222-4222-8222-222222222222',
    period: '33333333-3333-4333-8333-333333333333',
    otherPeriod: '44444444-4444-4444-8444-444444444444',
    division: '55555555-5555-4555-8555-555555555555',
    division2: '66666666-6666-4666-8666-666666666666',
    request: '77777777-7777-4777-8777-777777777777',
    adminAccount: '88888888-8888-4888-8888-888888888888',
    targetAccount: '99999999-9999-4999-8999-999999999999',
    requesterAccount: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
};
const REQUESTER = UUID.requesterAccount;
/** Kunci penengah dihitung dengan fungsi domain yang SAMA dengan produksi. */
const expectedActiveRequestKey = (0, credential_reset_1.computeActiveResetRequestKey)({
    commissariatId: UUID.kom,
    periodId: UUID.period,
    targetAccountId: UUID.targetAccount,
});
const makeRequestRow = (overrides = {}) => ({
    id: UUID.request,
    kind: 'CREDENTIAL_RESET',
    status: 'PENDING',
    requesterAccountId: REQUESTER,
    commissariatId: UUID.kom,
    periodId: UUID.period,
    divisionId: UUID.division,
    requestedRole: 'SEKRETARIS_DIVISI',
    reviewedByAccountId: null,
    reviewedAt: null,
    rejectionReason: null,
    cancellationReason: null,
    cancelledAt: null,
    activeRequestKey: expectedActiveRequestKey,
    requestKey: 'hash-1',
    targetAccountId: UUID.targetAccount,
    resultingAccountId: null,
    submittedAt: new Date('2027-01-01T00:00:00.000Z'),
    createdAt: new Date('2027-01-01T00:00:00.000Z'),
    updatedAt: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
});
/** Baris siap-pakai untuk `select` layanan (relasi scope dan target sudah di-join). */
const joined = (row, overrides = {}) => ({
    ...row,
    commissariat: { id: UUID.kom, name: 'ITS Surabaya', slug: 'its' },
    period: { id: UUID.period, label: '2027/2028', lifecycleStatus: 'OPEN', closedAt: null },
    division: { id: row.divisionId, name: 'Media Komunikasi' },
    requester: {
        id: row.requesterAccountId,
        user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' },
    },
    reviewer: null,
    resultingAccount: null,
    targetAccount: {
        id: row.targetAccountId ?? UUID.targetAccount,
        status: 'ACTIVE',
        role: 'SEKRETARIS_DIVISI',
        mustChangePassword: false,
        passwordChangedAt: new Date('2027-01-03T00:00:00.000Z'),
        user: { username: 'its-media-komunikasi-2027-2028', name: 'Sekretaris Divisi Media Komunikasi' },
        assignments: [
            {
                commissariatId: UUID.kom,
                periodId: UUID.period,
                divisionId: UUID.division,
                division: { id: UUID.division, name: 'Media Komunikasi' },
            },
        ],
    },
    ...overrides,
});
const makeDoubles = (options = {}) => {
    const state = {
        requests: [...(options.requests ?? [])],
        locks: 0,
        requestLocks: 0,
        transactions: 0,
        audits: [],
        creates: [],
        updates: [],
        updateMany: [],
        passwordUpdates: [],
        sessionRevocations: 0,
    };
    const divisions = options.divisions ??
        [
            { id: UUID.division, name: 'Media Komunikasi' },
            { id: UUID.division2, name: 'Pendidikan' },
        ];
    const targetAccountId = options.targetAccountId ?? UUID.targetAccount;
    const targetStatus = options.targetStatus ?? 'ACTIVE';
    const targetRole = options.targetRole ?? 'SEKRETARIS_DIVISI';
    const targetAssignment = options.targetAssignment === undefined
        ? { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division }
        : options.targetAssignment;
    const accountById = (id) => {
        if (id === targetAccountId)
            return {
                id,
                role: targetRole,
                status: targetStatus,
                assignments: targetAssignment ? [targetAssignment] : [],
            };
        if (id === REQUESTER)
            return {
                id,
                role: 'SEKRETARIS_UMUM',
                status: options.requesterStatus ?? 'ACTIVE',
                assignments: [
                    {
                        commissariatId: UUID.kom,
                        periodId: options.requesterPeriodId ?? UUID.period,
                        divisionId: null,
                    },
                ],
            };
        if (id === UUID.adminAccount)
            return { id, role: 'ADMIN_GLOBAL', status: 'ACTIVE', assignments: [] };
        const extra = (options.accounts ?? []).find((account) => account.id === id);
        return extra ? { ...extra, assignments: extra.assignments ?? [targetAssignment ?? { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division }] } : null;
    };
    const matches = (row, where) => {
        for (const [key, value] of Object.entries(where)) {
            if (value !== null && typeof value === 'object' && 'in' in value) {
                if (!value.in.includes(String(row[key])))
                    return false;
                continue;
            }
            if (row[key] !== value)
                return false;
        }
        return true;
    };
    const makeCredentialDelivery = (data) => ({
        id: 'delivery-new',
        purpose: data.purpose,
        status: 'AVAILABLE',
        targetAccountId: data.targetAccountId,
        recipientAccountId: data.recipientAccountId,
        createdByAccountId: data.createdByAccountId,
        passwordVersion: data.passwordVersion,
        keyVersion: 'test',
        expiresAt: new Date('2027-01-02T00:00:00.000Z'),
        disclosureExpiresAt: null,
        retryCount: 0,
        claimedSessionId: null,
        claimedAt: null,
        completedAt: null,
        expiredAt: null,
        revokedAt: null,
        createdAt: new Date('2027-01-01T12:00:00.000Z'),
        updatedAt: new Date('2027-01-01T12:00:00.000Z'),
        encryptedPayload: null,
        encryptionNonce: null,
        encryptionTag: null,
    });
    const tx = {
        /*
         * `$queryRaw` dipakai dua kali dengan SQL berbeda: kunci baris
         * `account_request` dan kunci baris `CmsAccount`. Double ini membedakannya
         * dari teks SQL-nya.
         */
        $queryRaw: async (strings, ...values) => {
            const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
            if (/FROM\s+account_request/i.test(sql)) {
                state.requestLocks++;
                /*
                 * Ditiru seperti MySQL: yang dikembalikan adalah NILAI TERKINI baris
                 * yang terkunci, bukan snapshot awal transaksi. Inilah yang membuat dua
                 * persetujuan bersamaan tidak dapat sama-sama melihat PENDING.
                 */
                const found = state.requests.find((item) => item.id === values[0]);
                return found ? [{ ...found }] : [];
            }
            if (/FROM\s+CmsAccount/i.test(sql)) {
                state.locks++;
                const account = accountById(String(values[0]));
                return account
                    ? [
                        {
                            id: account.id,
                            role: account.role,
                            status: account.status,
                            mustChangePassword: 0,
                            passwordVersion: 3,
                            userId: `user-${account.id}`,
                        },
                    ]
                    : [];
            }
            return [];
        },
        period: {
            findUnique: async ({ where }) => where.id === UUID.period
                ? {
                    id: UUID.period,
                    label: '2027/2028',
                    commissariatId: UUID.kom,
                    lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
                    closedAt: null,
                }
                : where.id === UUID.otherPeriod
                    ? {
                        id: UUID.otherPeriod,
                        label: '2026/2027',
                        commissariatId: UUID.kom,
                        lifecycleStatus: 'OPEN',
                        closedAt: null,
                    }
                    : null,
        },
        division: {
            findFirst: async ({ where }) => {
                const row = divisions.find((item) => item.id === where.id);
                if (!row)
                    return null;
                if (where.commissariatId && where.commissariatId !== UUID.kom)
                    return null;
                if (where.periodId && where.periodId !== UUID.period)
                    return null;
                return row;
            },
            findMany: async () => divisions.map((row) => ({ ...row })),
        },
        commissariat: {
            findUnique: async () => ({ id: UUID.kom, name: 'ITS Surabaya', slug: 'its' }),
        },
        cmsAccount: {
            findUnique: async ({ where }) => {
                const account = accountById(where.id);
                return account
                    ? {
                        id: account.id,
                        role: account.role,
                        status: account.status,
                        assignments: account.assignments,
                    }
                    : null;
            },
            findMany: async ({ where }) => {
                const assignmentFilter = where.assignments?.some;
                /*
                 * Bentuk keluaran disamakan dengan `select` produksi: relasi `user` dan
                 * `division` pada penugasan ikut di-join. Tanpa itu, uji akan gagal
                 * karena bentuk double-nya, bukan karena logika layanannya.
                 */
                return (options.accounts ?? [])
                    .filter((account) => account.role === 'SEKRETARIS_DIVISI' &&
                    (!assignmentFilter ||
                        (account.assignments ?? []).some((assignment) => (!assignmentFilter.commissariatId ||
                            assignment.commissariatId === assignmentFilter.commissariatId) &&
                            (!assignmentFilter.periodId ||
                                assignment.periodId === assignmentFilter.periodId))))
                    .map((account) => ({
                    id: account.id,
                    status: account.status,
                    mustChangePassword: false,
                    passwordChangedAt: null,
                    user: { username: `akun-${account.id.slice(0, 8)}`, name: `Sekretaris Divisi ${account.id.slice(0, 4)}` },
                    assignments: (account.assignments ?? []).map((assignment) => ({
                        commissariatId: assignment.commissariatId,
                        periodId: assignment.periodId,
                        divisionId: assignment.divisionId,
                        division: assignment.divisionId
                            ? {
                                id: assignment.divisionId,
                                name: divisions.find((item) => item.id === assignment.divisionId)?.name ??
                                    'Divisi',
                            }
                            : null,
                    })),
                }));
            },
            update: async ({ where, data }) => {
                state.updates.push({ model: 'cmsAccount', where, data });
                return { id: where.id };
            },
        },
        cmsAssignment: {
            findMany: async () => [],
            findFirst: async () => null,
            // Reset TIDAK PERNAH membuat penugasan; pemanggilan ini akan gagal terang.
            create: async () => {
                throw new Error('reset tidak boleh membuat penugasan');
            },
        },
        cmsSession: {
            updateMany: async ({ where }) => {
                state.sessionRevocations += 1;
                void where;
                return { count: 2 };
            },
        },
        user: {
            findUnique: async ({ where }) => {
                void where;
                return { id: 'user-target', username: 'its-media-komunikasi-2027-2028' };
            },
            findUniqueOrThrow: async () => ({
                id: 'user-target',
                username: 'its-media-komunikasi-2027-2028',
            }),
            update: async ({ where, data }) => {
                state.passwordUpdates.push({ where, data });
                return { id: where.id };
            },
            create: async () => {
                throw new Error('reset tidak boleh membuat user baru');
            },
        },
        credentialDelivery: {
            findMany: async () => [],
            create: async ({ data }) => makeCredentialDelivery(data),
            updateMany: async ({ where, data }) => {
                state.updateMany.push({ model: 'credentialDelivery', where, data });
                return { count: 1 };
            },
            update: async ({ where }) => ({
                ...makeCredentialDelivery({}),
                ...where,
            }),
        },
        auditEvent: {
            findMany: async ({ where }) => {
                const ids = where.entityId?.in ?? [];
                return (options.audits ?? [])
                    .filter((entry) => entry.action === where.action)
                    .filter((entry) => !entry.entityId || ids.includes(entry.entityId))
                    .map((entry) => ({ entityId: entry.entityId ?? null, metadata: entry.metadata ?? null }));
            },
            create: async ({ data }) => {
                state.audits.push(data);
                return data;
            },
        },
        accountRequest: {
            findUnique: async ({ where }) => {
                const key = Object.keys(where)[0];
                const value = where[key];
                const row = key === 'id'
                    ? state.requests.find((item) => item.id === value)
                    : key === 'requestKey'
                        ? state.requests.find((item) => item.requestKey === value)
                        : key === 'activeRequestKey'
                            ? state.requests.find((item) => item.activeRequestKey === value)
                            : undefined;
                return row ? joined(row) : null;
            },
            findFirst: async ({ where }) => {
                const row = state.requests.find((item) => matches(item, where));
                return row ? joined(row) : null;
            },
            findMany: async ({ where }) => state.requests.filter((item) => matches(item, where)).map((row) => joined(row)),
            count: async ({ where }) => state.requests.filter((item) => matches(item, where)).length,
            create: async ({ data }) => {
                state.creates.push(data);
                const row = makeRequestRow({
                    ...data,
                    id: UUID.request,
                    submittedAt: new Date('2027-01-02T00:00:00.000Z'),
                    createdAt: new Date('2027-01-02T00:00:00.000Z'),
                    updatedAt: new Date('2027-01-02T00:00:00.000Z'),
                });
                state.requests.push(row);
                return { id: row.id };
            },
            update: async ({ where, data }) => {
                state.updates.push({ model: 'accountRequest', where, data });
                const row = state.requests.find((item) => item.id === where.id);
                if (!row)
                    throw new Error('missing row');
                Object.assign(row, data);
                return { id: row.id };
            },
            updateMany: async ({ where, data }) => {
                state.updateMany.push({ model: 'accountRequest', where, data });
                let count = 0;
                for (const row of state.requests)
                    if (matches(row, where)) {
                        Object.assign(row, data);
                        count++;
                    }
                return { count };
            },
        },
    };
    const client = {
        $transaction: async (callback) => {
            state.transactions++;
            return callback(tx);
        },
        ...tx,
    };
    return { state, tx, client };
};
const session = (role, assignment, accountId = REQUESTER) => ({
    id: 'session-1',
    cmsAccountId: accountId,
    cmsAccount: {
        id: accountId,
        role,
        user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' },
        assignments: assignment
            ? [{ ...assignment, divisionId: assignment.divisionId ?? null }]
            : [],
    },
});
/**
 * Jalankan operasi dengan klien Prisma diganti; selalu dipulihkan.
 *
 * Penggantian harus LENGKAP untuk delegate yang benar-benar dipakai modul ini.
 * Kalau ada satu saja yang lolos, uji unit akan menembus database operasional
 * dan gagal dengan galat driver MySQL — bukan karena logika yang salah.
 */
const withDoubles = async (doubles, operation) => {
    const originals = {
        transaction: prisma_1.prisma.$transaction,
        periodFindUnique: prisma_1.prisma.period.findUnique,
        divisionFindFirst: prisma_1.prisma.division.findFirst,
        commissariatFindUnique: prisma_1.prisma.commissariat.findUnique,
        cmsAccountFindUnique: prisma_1.prisma.cmsAccount.findUnique,
        cmsAccountFindMany: prisma_1.prisma.cmsAccount.findMany,
        cmsAssignmentFindMany: prisma_1.prisma.cmsAssignment.findMany,
        credentialDeliveryFindMany: prisma_1.prisma.credentialDelivery.findMany,
        auditEventFindMany: prisma_1.prisma.auditEvent.findMany,
        accountRequest: prisma_1.prisma.accountRequest,
    };
    const target = prisma_1.prisma;
    const client = doubles.client;
    target.$transaction = client.$transaction;
    target.period.findUnique = client.period.findUnique;
    target.division.findFirst = client.division.findFirst;
    target.commissariat.findUnique = client.commissariat.findUnique;
    target.cmsAccount.findUnique = client.cmsAccount.findUnique;
    target.cmsAccount.findMany = client.cmsAccount.findMany;
    target.cmsAssignment.findMany = client.cmsAssignment.findMany;
    target.credentialDelivery.findMany = client.credentialDelivery.findMany;
    target.auditEvent.findMany = client.auditEvent.findMany;
    target.accountRequest = client.accountRequest;
    try {
        return await operation();
    }
    finally {
        target.$transaction = originals.transaction;
        target.period.findUnique = originals.periodFindUnique;
        target.division.findFirst = originals.divisionFindFirst;
        target.commissariat.findUnique = originals.commissariatFindUnique;
        target.cmsAccount.findUnique = originals.cmsAccountFindUnique;
        target.cmsAccount.findMany = originals.cmsAccountFindMany;
        target.cmsAssignment.findMany = originals.cmsAssignmentFindMany;
        target.credentialDelivery.findMany =
            originals.credentialDeliveryFindMany;
        target.auditEvent.findMany = originals.auditEventFindMany;
        target.accountRequest = originals.accountRequest;
    }
};
const main = async () => {
    const sekum = session('SEKRETARIS_UMUM', {
        commissariatId: UUID.kom,
        periodId: UUID.period,
    });
    const admin = session('ADMIN_GLOBAL', undefined, UUID.adminAccount);
    /* ------------------------------ pengajuan ------------------------------ */
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            const result = await (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.targetAccount,
                note: '  Kredensial hilang saat serah terima.  ',
                operationKey: 'op-1',
            });
            strict_1.default.equal(result.replayed, false);
            strict_1.default.equal(result.request.status, 'PENDING');
            strict_1.default.equal(result.request.kind, 'CREDENTIAL_RESET');
            strict_1.default.equal(result.request.accountRecreated, false, 'reset tidak membuat akun');
            strict_1.default.equal(doubles.state.transactions, 1);
            const created = doubles.state.creates[0];
            // Kunci penengah dihitung dengan fungsi domain yang sama.
            strict_1.default.equal(created.activeRequestKey, expectedActiveRequestKey);
            strict_1.default.equal(created.kind, 'CREDENTIAL_RESET');
            strict_1.default.equal(created.targetAccountId, UUID.targetAccount);
            // `resultingAccountId` sengaja TIDAK diisi: reset tidak melahirkan akun.
            strict_1.default.ok(!('resultingAccountId' in created) || created.resultingAccountId === undefined, 'reset tidak boleh menautkan akun hasil');
            // Kunci operasi disimpan sebagai hash, bukan nilai mentah.
            strict_1.default.equal(created.requestKey, (0, credential_delivery_service_1.hashOperationKey)('op-1'));
            strict_1.default.ok(!String(created.requestKey).includes('op-1'));
            strict_1.default.equal(created.requestedRole, 'SEKRETARIS_DIVISI');
            const audit = doubles.state.audits.find((row) => row.action === 'CREDENTIAL_RESET_REQUESTED');
            strict_1.default.ok(audit, 'pengajuan reset harus diaudit');
            const metadata = audit?.metadata;
            strict_1.default.equal(metadata.kind, 'CREDENTIAL_RESET');
            strict_1.default.equal(metadata.requestNote, 'Kredensial hilang saat serah terima.');
            strict_1.default.equal(metadata.operationKeyHash, (0, credential_delivery_service_1.hashOperationKey)('op-1'));
            strict_1.default.equal(metadata.accountRecreated, false);
            // Rahasia tidak pernah masuk audit.
            const serialized = JSON.stringify(audit);
            strict_1.default.ok(!serialized.includes('op-1'), 'kunci operasi mentah tidak boleh diaudit');
            strict_1.default.ok(!/password|secret|cipher|encrypted/i.test(serialized), 'audit tidak boleh memuat rahasia');
        });
    }
    // Pengajuan ulang dengan kunci operasi yang sama memutar permintaan yang ada.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ requestKey: (0, credential_delivery_service_1.hashOperationKey)('op-1') })],
        });
        await withDoubles(doubles, async () => {
            const result = await (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-1',
            });
            strict_1.default.equal(result.replayed, true, 'kunci operasi yang sama harus memutar hasil');
            strict_1.default.equal(doubles.state.creates.length, 0, 'tidak boleh ada permintaan kedua');
        });
    }
    /*
     * Sebuah permintaan reset TIDAK PERNAH diputar ulang dari pengajuan akun BARU
     * (kunci T05): tablenya sama, tetapi bentuk keluarannya berbeda. Kunci operasi
     * yang sama dengan pengajuan T05 dilaporkan sebagai konflik, bukan disajikan
     * ulang sebagai permintaan reset.
     */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    requestKey: (0, credential_delivery_service_1.hashOperationKey)('op-t05'),
                    activeRequestKey: (0, account_request_1.computeActiveRequestKey)({
                        kind: 'NEW_ACCOUNT',
                        commissariatId: UUID.kom,
                        periodId: UUID.period,
                        divisionId: UUID.division,
                        requestedRole: 'SEKRETARIS_DIVISI',
                    }),
                }),
            ],
        });
        const { submitCredentialResetRequest } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => submitCredentialResetRequest(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-t05',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.operationKey, ['OPERATION_KEY_REUSED']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0, 'tidak boleh ada permintaan kedua');
        });
    }
    /*
     * Kunci operasi BARU untuk akun yang sama tetap dapat diajukan selama tidak ada
     * permintaan reset yang menunggu — termasuk saat ada pengajuan akun BARU T05
     * yang menunggu untuk Divisi itu (kunci penengahnya berbeda).
     */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    requestKey: (0, credential_delivery_service_1.hashOperationKey)('op-t05'),
                    activeRequestKey: (0, account_request_1.computeActiveRequestKey)({
                        kind: 'NEW_ACCOUNT',
                        commissariatId: UUID.kom,
                        periodId: UUID.period,
                        divisionId: UUID.division,
                        requestedRole: 'SEKRETARIS_DIVISI',
                    }),
                }),
            ],
        });
        const { submitCredentialResetRequest } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            const result = await submitCredentialResetRequest(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-baru',
            });
            strict_1.default.equal(result.replayed, false);
            strict_1.default.equal(doubles.state.creates.length, 1);
            strict_1.default.equal(doubles.state.creates[0].kind, 'CREDENTIAL_RESET');
            strict_1.default.equal(doubles.state.creates[0].targetAccountId, UUID.targetAccount);
        });
    }
    // Permintaan kedua untuk AKUN yang sama saat masih menunggu ditolak 409.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ requestKey: (0, credential_delivery_service_1.hashOperationKey)('kunci-lain') })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'CONFLICT');
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['RESET_ALREADY_PENDING']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0, 'permintaan ganda tidak boleh dibuat');
        });
    }
    // Akun di luar scope penugasan pengaju ditolak.
    {
        const doubles = makeDoubles({
            targetAssignment: { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['TARGET_OUTSIDE_ASSIGNMENT_SCOPE']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // Akun Admin Global tidak dapat ditargetkan.
    {
        const doubles = makeDoubles({
            targetAccountId: UUID.adminAccount,
            targetRole: 'ADMIN_GLOBAL',
            targetAssignment: { commissariatId: UUID.kom, periodId: UUID.period, divisionId: null },
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.adminAccount,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ROLE_NOT_RESETTABLE']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // Sekretaris umum tidak dapat mereset akunnya sendiri.
    {
        const doubles = makeDoubles({
            targetAccountId: REQUESTER,
            targetAssignment: { commissariatId: UUID.kom, periodId: UUID.period, divisionId: null },
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: REQUESTER,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['SELF_RESET_NOT_ALLOWED']);
                return true;
            });
        });
    }
    // Sekretaris divisi tidak dapat meminta reset (bahkan bila URL ditebak).
    {
        const doubles = makeDoubles({});
        const sekdiv = session('SEKRETARIS_DIVISI', {
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekdiv, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.equal(apiError.code, 'FORBIDDEN');
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
            strict_1.default.equal(doubles.state.transactions, 0, 'penolakan peran terjadi sebelum transaksi');
        });
    }
    // `targetAccountId` wajib: tidak ada permintaan tanpa target.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, { operationKey: 'op-1' }), (error) => {
                const apiError = error;
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ACCOUNT_REQUIRED']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // Akun target yang tidak ada ditolak, bukan dikarang.
    {
        const doubles = makeDoubles({ accounts: [] });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 400);
                strict_1.default.deepEqual(apiError.fields?.targetAccountId, ['TARGET_ACCOUNT_REQUIRED']);
                return true;
            });
        });
    }
    /*
     * Periode TERTUTUP tidak memblokir PENGAJUAN reset: pemulihan kredensial akun
     * yang sudah ada bukan provisioning baru. Yang period-bound adalah
     * persetujuannya.
     */
    {
        const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
        await withDoubles(doubles, async () => {
            const result = await (0, credential_reset_service_1.submitCredentialResetRequest)(sekum, {
                targetAccountId: UUID.targetAccount,
                operationKey: 'op-closed',
            });
            strict_1.default.equal(result.replayed, false);
            strict_1.default.equal(doubles.state.creates.length, 1, 'periode tertutup tetap boleh mengajukan reset');
            // Tidak ada row lock Periode dari guard T02 di jalur ini.
            strict_1.default.equal(doubles.state.requestLocks, 0);
        });
    }
    /* --------------------------- daftar pengaju ---------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({
                    id: 'req-2',
                    status: 'REJECTED',
                    activeRequestKey: null,
                    rejectionReason: 'Akun sedang dinonaktifkan.',
                    submittedAt: new Date('2026-12-01T00:00:00.000Z'),
                }),
            ],
            accounts: [
                {
                    id: UUID.targetAccount,
                    role: 'SEKRETARIS_DIVISI',
                    status: 'ACTIVE',
                    assignments: [
                        { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division },
                    ],
                },
                {
                    id: UUID.division2,
                    role: 'SEKRETARIS_DIVISI',
                    status: 'ACTIVE',
                    assignments: [
                        { commissariatId: UUID.kom, periodId: UUID.period, divisionId: UUID.division2 },
                    ],
                },
                {
                    // Akun Komisariat lain: tidak boleh muncul di daftar.
                    id: 'account-lain-kom',
                    role: 'SEKRETARIS_DIVISI',
                    status: 'ACTIVE',
                    assignments: [
                        { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
                    ],
                },
                {
                    // Akun pengaju sendiri: tidak boleh menjadi target.
                    id: REQUESTER,
                    role: 'SEKRETARIS_UMUM',
                    status: 'ACTIVE',
                    assignments: [{ commissariatId: UUID.kom, periodId: UUID.period, divisionId: null }],
                },
            ],
        });
        await withDoubles(doubles, async () => {
            const list = await (0, credential_reset_service_1.listOwnResetTargets)(sekum);
            strict_1.default.equal(list.canRequest, true, 'pemulihan tidak dimatikan penutupan periode');
            strict_1.default.equal(list.rows.length, 2, 'hanya akun Divisi pada penugasan pengaju');
            const ids = list.rows.map((row) => row.account.id);
            strict_1.default.ok(!ids.includes('account-lain-kom'), 'akun Komisariat lain tidak boleh muncul');
            strict_1.default.ok(!ids.includes(REQUESTER), 'akun pengaju sendiri tidak boleh muncul');
            const media = list.rows.find((row) => row.account.id === UUID.targetAccount);
            strict_1.default.ok(media, 'akun Media Komunikasi harus ada');
            strict_1.default.equal(media?.division?.name, 'Media Komunikasi');
            strict_1.default.equal(media?.pending?.status, 'PENDING');
            strict_1.default.equal(media?.history.length, 2, 'histori keputusan tetap terbaca lengkap meski ada permintaan menunggu');
            strict_1.default.equal(media?.history.find((item) => item.status === 'REJECTED')?.rejectionReason, 'Akun sedang dinonaktifkan.');
            // Fakta kredensial berdiri sendiri dan tidak dikarang.
            strict_1.default.equal(media?.credentialStatus, 'NONE');
            strict_1.default.equal(media?.disclosable, false);
            strict_1.default.equal(list.summary.pending, 1);
            strict_1.default.equal(list.summary.rejected, 1);
        });
    }
    // Periode tertutup: permintaan tetap boleh, dengan catatan operasional.
    {
        const doubles = makeDoubles({ lifecycleStatus: 'CLOSED', accounts: [] });
        await withDoubles(doubles, async () => {
            const list = await (0, credential_reset_service_1.listOwnResetTargets)(sekum);
            strict_1.default.equal(list.canRequest, true);
            strict_1.default.equal(list.scope.period.lifecycleStatus, 'CLOSED');
            strict_1.default.ok(list.periodNotice, 'periode tertutup harus menjelaskan jalur pemulihannya');
            strict_1.default.match(String(list.periodNotice), /Akun Operator/);
        });
    }
    // Sekretaris divisi boleh membaca daftarnya, tetapi tidak boleh meminta.
    {
        const doubles = makeDoubles({ accounts: [] });
        const sekdiv = session('SEKRETARIS_DIVISI', {
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
        });
        await withDoubles(doubles, async () => {
            const list = await (0, credential_reset_service_1.listOwnResetTargets)(sekdiv);
            strict_1.default.equal(list.canRequest, false);
            strict_1.default.match(String(list.blockedReason), /Hanya Sekretaris umum/);
        });
    }
    // Tanpa penugasan, daftar ditolak — bukan dikembalikan kosong.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.listOwnResetTargets)(admin), /Tidak ada penugasan/);
        });
    }
    /* ---------------------------- antrean Admin ---------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({
                    id: 'req-2',
                    status: 'APPROVED',
                    activeRequestKey: null,
                    submittedAt: new Date('2026-12-01T00:00:00.000Z'),
                }),
                // Pengajuan akun baru T05 TIDAK boleh muncul di antrean reset.
                makeRequestRow({
                    id: 'req-t05',
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    status: 'PENDING',
                    activeRequestKey: (0, account_request_1.computeActiveRequestKey)({
                        kind: 'NEW_ACCOUNT',
                        commissariatId: UUID.kom,
                        periodId: UUID.period,
                        divisionId: UUID.division,
                        requestedRole: 'SEKRETARIS_DIVISI',
                    }),
                }),
            ],
        });
        await withDoubles(doubles, async () => {
            const queue = await (0, credential_reset_service_1.listCredentialResetQueue)({ status: 'PENDING' });
            strict_1.default.equal(queue.items.length, 1, 'hanya kind CREDENTIAL_RESET yang masuk antrean');
            strict_1.default.equal(queue.items[0].kind, 'CREDENTIAL_RESET');
            strict_1.default.equal(queue.items[0].accountRecreated, false);
            strict_1.default.equal(queue.items[0].scope.commissariat.name, 'ITS Surabaya');
            strict_1.default.equal(queue.items[0].targetDivision?.name, 'Media Komunikasi');
            strict_1.default.equal(queue.items[0].requester?.name, 'Sekretaris Umum ITS');
            strict_1.default.equal(queue.counts.pending, 1, 'counts hanya menghitung kind yang sama');
            strict_1.default.equal(queue.counts.approved, 1);
            strict_1.default.equal(queue.filters.status, 'PENDING');
        });
    }
    // Status filter tak dikenal ditolak tegas, bukan diabaikan.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, credential_reset_service_1.listCredentialResetQueue)({ status: 'SELESAI' }), (error) => {
                const apiError = error;
                strict_1.default.deepEqual(apiError.fields?.status, ['INVALID_STATUS']);
                return true;
            });
        });
    }
    /* ---------------------- inventaris penutupan (T02) --------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({ id: 'req-2', status: 'PENDING', submittedAt: new Date('2027-01-03T00:00:00.000Z') }),
                makeRequestRow({ id: 'req-3', status: 'APPROVED', activeRequestKey: null }),
                // Penguin akun baru T05: bukan milik provider ini.
                makeRequestRow({
                    id: 'req-t05',
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    status: 'PENDING',
                }),
            ],
        });
        const items = await (0, credential_reset_service_1.credentialResetClosureInventory)(doubles.tx, UUID.period);
        strict_1.default.equal(items.length, 1);
        const item = items[0];
        strict_1.default.equal(item.key, credential_reset_service_1.CREDENTIAL_RESET_INVENTORY_KEY);
        strict_1.default.equal(item.key, 'credential-resets', 'kunci sendiri: registri T02 menolak kunci ganda milik T05');
        strict_1.default.notEqual(item.key, 'account-requests');
        strict_1.default.equal(item.kind, credential_reset_service_1.CREDENTIAL_RESET_WORK_KIND);
        strict_1.default.equal(item.count, 2, 'hanya permintaan reset yang belum diputuskan');
        // INVARIANT T02: item ber-`kind` dengan count > 0 harus mengembalikan tepat
        // `count` records, supaya tidak ada penghalang yang tak dapat dialamatkan.
        strict_1.default.equal(item.records?.length, item.count);
        for (const record of item.records ?? []) {
            strict_1.default.ok(record.id, 'setiap record harus punya id');
            strict_1.default.equal(record.status, 'PENDING');
            strict_1.default.match(record.label, /Reset kredensial/);
        }
    }
    // Semua sudah diputuskan: tidak ada penghalang.
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-a', status: 'APPROVED', activeRequestKey: null }),
                makeRequestRow({ id: 'req-b', status: 'REJECTED', activeRequestKey: null }),
            ],
        });
        const items = await (0, credential_reset_service_1.credentialResetClosureInventory)(doubles.tx, UUID.period);
        strict_1.default.equal(items[0].count, 0);
        strict_1.default.equal(items[0].records?.length, 0);
    }
    /* ------------------------- resolver pembatalan ------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({ id: 'req-2', status: 'APPROVED', activeRequestKey: null }),
                // Penguin akun baru T05: resolver ini TIDAK boleh menyentuhnya.
                makeRequestRow({
                    id: 'req-t05',
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    status: 'PENDING',
                    activeRequestKey: (0, account_request_1.computeActiveRequestKey)({
                        kind: 'NEW_ACCOUNT',
                        commissariatId: UUID.kom,
                        periodId: UUID.period,
                        divisionId: UUID.division,
                        requestedRole: 'SEKRETARIS_DIVISI',
                    }),
                }),
            ],
        });
        const cancelled = await (0, credential_reset_service_1.resolveCredentialResetWork)({
            db: doubles.tx,
            periodId: UUID.period,
            id: 'req-1',
            reason: 'Akun akan dinonaktifkan tahun ini.',
            accountId: UUID.adminAccount,
        });
        strict_1.default.equal(cancelled.changed, 1, 'permintaan menunggu harus dapat dibatalkan');
        strict_1.default.equal(cancelled.nextStatus, 'CANCELLED');
        const row = doubles.state.requests.find((item) => item.id === 'req-1');
        strict_1.default.equal(row?.status, 'CANCELLED');
        strict_1.default.equal(row?.cancellationReason, 'Akun akan dinonaktifkan tahun ini.');
        strict_1.default.equal(row?.activeRequestKey, null, 'klaim menunggu harus dilepas');
        // Keputusan yang sudah diambil tidak pernah ditulis ulang sebagai CANCELLED.
        const refused = await (0, credential_reset_service_1.resolveCredentialResetWork)({
            db: doubles.tx,
            periodId: UUID.period,
            id: 'req-2',
            reason: 'coba ubah keputusan',
            accountId: UUID.adminAccount,
        });
        strict_1.default.equal(refused.changed, 0, 'keputusan yang sudah diambil tidak boleh dibatalkan');
        strict_1.default.equal(doubles.state.requests.find((item) => item.id === 'req-2')?.status, 'APPROVED');
        // Penguin akun baru T05 tidak tersentuh resolver ini.
        const wrongKind = await (0, credential_reset_service_1.resolveCredentialResetWork)({
            db: doubles.tx,
            periodId: UUID.period,
            id: 'req-t05',
            reason: 'bukan milik saya',
            accountId: UUID.adminAccount,
        });
        strict_1.default.equal(wrongKind.changed, 0, 'resolver reset tidak boleh membatalkan pengajuan akun baru');
        strict_1.default.equal(doubles.state.requests.find((item) => item.id === 'req-t05')?.status, 'PENDING');
    }
    // Kind resolver terdaftar, hanya menerima PENDING, dan bukan duplikat T05.
    {
        (0, credential_reset_service_1.registerCredentialResetHooks)();
        strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkKind)(credential_reset_service_1.CREDENTIAL_RESET_WORK_KIND), true);
        strict_1.default.deepEqual([...(0, period_lifecycle_service_1.periodWorkResolvableStatuses)(credential_reset_service_1.CREDENTIAL_RESET_WORK_KIND)], ['PENDING']);
        strict_1.default.notEqual(credential_reset_service_1.CREDENTIAL_RESET_WORK_KIND, 'accountRequest', 'kind resolver harus berbeda dari milik T05');
    }
    /* ------------------------------- keputusan ----------------------------- */
    // Penolakan menulis satu keputusan dengan alasan dan melepas klaim menunggu.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            const result = await decideCredentialReset(admin, UUID.request, {
                decision: 'REJECT',
                reason: '  Akun akan dinonaktifkan karena pengurus berhenti.  ',
            });
            strict_1.default.equal(result.replayed, false, 'penolakan yang baru diputuskan BUKAN pemutaran ulang');
            strict_1.default.equal(result.reset, null, 'penolakan tidak pernah menerbitkan kredensial');
            strict_1.default.equal(doubles.state.requestLocks, 1, 'keputusan harus mengunci baris permintaan');
            const row = doubles.state.requests[0];
            strict_1.default.equal(row.status, 'REJECTED');
            strict_1.default.equal(row.rejectionReason, 'Akun akan dinonaktifkan karena pengurus berhenti.');
            strict_1.default.equal(row.activeRequestKey, null);
            // Tidak ada password, user, atau kredensial yang dibuat oleh penolakan.
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
            strict_1.default.equal(doubles.state.sessionRevocations, 0);
            const audit = doubles.state.audits.find((entry) => entry.action === 'CREDENTIAL_RESET_REJECTED');
            strict_1.default.ok(audit, 'penolakan harus diaudit');
            strict_1.default.equal((audit?.metadata).credentialIssued, false);
        });
    }
    // Alasan kosong ditolak 400 sebelum keputusan apa pun ditulis.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'REJECT', reason: '   ' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 400);
                strict_1.default.equal(apiError.code, 'VALIDATION_ERROR');
                strict_1.default.deepEqual(apiError.fields?.status, ['REASON_REQUIRED']);
                return true;
            });
            strict_1.default.equal(doubles.state.updates.length, 0, 'tidak ada keputusan tanpa alasan');
        });
    }
    /*
     * Persetujuan pada periode TERTUTUP ditolak 403 dan permintaan tetap PENDING,
     * sehingga masih terlihat di inventaris penutupan dan masih dapat ditolak.
     */
    {
        const doubles = makeDoubles({
            lifecycleStatus: 'CLOSED',
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.equal(apiError.code, 'FORBIDDEN');
                strict_1.default.deepEqual(apiError.fields?.status, ['PERIOD_CLOSED_RESET']);
                return true;
            });
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0, 'tidak boleh ada kredensial baru');
            strict_1.default.equal(doubles.state.requests[0].status, 'PENDING');
            strict_1.default.equal(doubles.state.requests[0].activeRequestKey, expectedActiveRequestKey, 'klaim tetap terpasang supaya tetap terlihat');
        });
    }
    // Akun target nonaktif: reset ditolak 409, akun TIDAK diaktifkan.
    {
        const doubles = makeDoubles({
            targetStatus: 'DISABLED',
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.status, ['TARGET_DISABLED']);
                return true;
            });
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
            strict_1.default.equal(doubles.state.updates.length, 0, 'status akun tidak boleh diubah oleh reset');
        });
    }
    // Pengaju nonaktif: kredensial tidak dapat diserahkan, jadi persetujuan ditolak.
    {
        const doubles = makeDoubles({
            requesterStatus: 'DISABLED',
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
                return true;
            });
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
        });
    }
    // Penugasan pengaju berpindah periode: persetujuan ditolak berdasarkan data baru.
    {
        const doubles = makeDoubles({
            requesterPeriodId: UUID.otherPeriod,
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
                return true;
            });
        });
    }
    // Penugasan akun target berpindah scope: reset tidak dijalankan.
    {
        const doubles = makeDoubles({
            targetAssignment: { commissariatId: UUID.otherKom, periodId: UUID.period, divisionId: UUID.division },
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.status, ['TARGET_OUTSIDE_SCOPE_CHANGED']);
                return true;
            });
        });
    }
    // Keputusan yang sudah diambil: pemutaran ulang, atau 409 — tidak pernah kedua.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'APPROVED', activeRequestKey: null })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            const replay = await decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' });
            strict_1.default.equal(replay.replayed, true);
            strict_1.default.equal(replay.reset, null, 'pemutaran ulang tidak menerbitkan kredensial kedua');
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
        });
    }
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'REJECTED', activeRequestKey: null })],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.status, ['ALREADY_DECIDED']);
                return true;
            });
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
        });
    }
    /*
     * Jalur reset tidak boleh memutuskan pengajuan akun BARU: tablenya sama, dan
     * salah antrean akan menghasilkan keputusan yang salah arti.
     */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({
                    id: UUID.request,
                    kind: 'NEW_ACCOUNT',
                    targetAccountId: null,
                    status: 'PENDING',
                }),
            ],
        });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.kind, ['WRONG_REQUEST_KIND']);
                return true;
            });
            strict_1.default.equal(doubles.state.updates.length, 0);
            strict_1.default.equal(doubles.state.passwordUpdates.length, 0);
        });
    }
    // Permintaan yang tidak ada dilaporkan NOT_FOUND, bukan dibuat diam-diam.
    {
        const doubles = makeDoubles({ requests: [] });
        const { decideCredentialReset } = await Promise.resolve().then(() => __importStar(require('../services/credential-reset.service')));
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => decideCredentialReset(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 404);
                strict_1.default.equal(apiError.code, 'NOT_FOUND');
                return true;
            });
        });
    }
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
