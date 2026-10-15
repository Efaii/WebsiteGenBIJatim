"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const prisma_1 = require("../lib/prisma");
const account_request_1 = require("../domain/account-request");
const credential_delivery_service_1 = require("../services/credential-delivery.service");
const account_request_service_1 = require("../services/account-request.service");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
const division_master_service_1 = require("../services/division-master.service");
/*
 * Perilaku pengajuan akun pada seam layanan (T05 / issue #119), dengan pengganti
 * persistensi terisolasi. TIDAK ada database, berkas, kunci enkripsi, atau
 * jaringan nyata yang disentuh.
 *
 * Berkas ini sengaja hanya mengklaim apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope pada jalur pengajuan dan daftar, bentuk inventaris
 * penutupan (termasuk invariant count = records.length milik T02), bentuk
 * kesiapan Divisi untuk T03, kontrak resolver pembatalan, dan SELURUH jalur
 * penolakan keputusan (alasan wajib, periode tertutup, pengaju tidak berwenang,
 * sudah diputuskan, scope sudah berakun).
 *
 * KESENGAJAAN: jalur SUKSES persetujuan (yang benar-benar memanggil
 * `provisionSecretaryAccountTx` T04) TIDAK diuji di sini. Ia memerlukan bcrypt,
 * kunci AES-256-GCM, dan transaksi MySQL nyata; mengarang double untuk langkah
 * itu akan menguji tiruan saya sendiri, bukan perilaku T04. Bukti untuk
 * "persetujuan menghasilkan tepat satu akun + satu kredensial" karena itu ada
 * pada suite integrasi ber-guard (`t05-account-request.integration.test.ts`),
 * bukan diklaim di sini.
 *
 * Efektivitas index unik, row lock `FOR UPDATE` nyata, dan dua permintaan
 * bersamaan juga milik verifikasi integrasi terpisah.
 */
const UUID = {
    kom: '11111111-1111-4111-8111-111111111111',
    otherKom: '22222222-2222-4222-8222-222222222222',
    period: '33333333-3333-4333-8333-333333333333',
    otherPeriod: '44444444-4444-4444-8444-444444444444',
    division: '55555555-5555-4555-8555-555555555555',
    division2: '66666666-6666-4666-8666-666666666666',
    request: '77777777-7777-4777-8777-777777777777',
    account: '88888888-8888-4888-8888-888888888888',
};
/*
 * Kunci penengah dihitung dengan fungsi domain yang SAMA dengan produksi, bukan
 * ditulis tangan. Nilai literal seperti `'AR:NEW_ACCOUNT:key'` tidak pernah
 * cocok dengan kunci yang dihitung layanan, sehingga uji "satu pengajuan
 * menunggu per scope" akan lulus secara palsu (tidak ada baris yang ditemukan)
 * alih-alih membuktikan konfliknya.
 */
const expectedActiveRequestKey = (0, account_request_1.computeActiveRequestKey)({
    kind: 'NEW_ACCOUNT',
    commissariatId: UUID.kom,
    periodId: UUID.period,
    divisionId: UUID.division,
    requestedRole: 'SEKRETARIS_DIVISI',
});
const makeRequestRow = (overrides = {}) => ({
    id: UUID.request,
    kind: 'NEW_ACCOUNT',
    status: 'PENDING',
    requesterAccountId: 'account-sekum',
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
    resultingAccountId: null,
    submittedAt: new Date('2027-01-01T00:00:00.000Z'),
    createdAt: new Date('2027-01-01T00:00:00.000Z'),
    updatedAt: new Date('2027-01-01T00:00:00.000Z'),
    ...overrides,
});
/** Baris siap-pakai untuk `select` yang dipakai layanan (relasi sudah di-join). */
const joined = (row, overrides = {}) => ({
    ...row,
    commissariat: { id: UUID.kom, name: 'ITS Surabaya', slug: 'its' },
    period: {
        id: UUID.period,
        label: '2027/2028',
        lifecycleStatus: 'OPEN',
        closedAt: null,
    },
    division: { id: row.divisionId, name: 'Media Komunikasi' },
    requester: { id: row.requesterAccountId, user: { username: 'sekum-its', name: 'Sekretaris Umum ITS' } },
    reviewer: null,
    resultingAccount: null,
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
    };
    const divisions = options.divisions ??
        [
            { id: UUID.division, name: 'Media Komunikasi' },
            { id: UUID.division2, name: 'Pendidikan' },
        ];
    const matches = (row, where) => {
        for (const [key, value] of Object.entries(where)) {
            if (key === 'status' && typeof value === 'object' && value !== null && 'in' in value) {
                if (!value.in.includes(row.status))
                    return false;
                continue;
            }
            if (key === 'kind' && typeof value === 'object' && value !== null && 'in' in value) {
                if (!value.in.includes(row.kind))
                    return false;
                continue;
            }
            if (row[key] !== value)
                return false;
        }
        return true;
    };
    const tx = {
        /*
         * Dua pemanggil memakai `$queryRaw` dengan SQL berbeda: guard T02 mengambil
         * baris Periode (`SELECT * FROM Period … FOR UPDATE`) dan kunci keputusan
         * mengambil baris pengajuan. Double ini membedakannya dari teks SQL-nya,
         * sehingga jalur bahagia tidak ikut tertolak sebagai "periode tidak OPEN".
         */
        $queryRaw: async (strings, ...values) => {
            const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
            if (/FROM\s+Period/i.test(sql)) {
                state.locks++;
                return [
                    {
                        id: UUID.period,
                        label: '2027/2028',
                        commissariatId: UUID.kom,
                        lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
                        closedAt: null,
                    },
                ];
            }
            state.requestLocks++;
            void values;
            const found = state.requests.find((item) => item.id === values[0]);
            return found ? [{ id: found.id }] : [];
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
                if (where.id !== 'account-sekum')
                    return null;
                return {
                    id: 'account-sekum',
                    status: options.requesterActive === false ? 'DISABLED' : 'ACTIVE',
                    assignments: options.requesterAssignedToRequest === false
                        ? [{ commissariatId: UUID.kom, periodId: UUID.otherPeriod }]
                        : [{ commissariatId: UUID.kom, periodId: UUID.period }],
                };
            },
        },
        cmsAssignment: {
            findMany: async () => [],
            findFirst: async () => options.activeScopeHolder === undefined ? null : options.activeScopeHolder,
        },
        user: {
            findUnique: async ({ where }) => options.existingUsername && where.username === options.existingUsername
                ? { id: 'user-taken' }
                : null,
        },
        credentialDelivery: {
            findMany: async () => [],
        },
        auditEvent: {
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
                state.updates.push({ where, data });
                const row = state.requests.find((item) => item.id === where.id);
                if (!row)
                    throw new Error('missing row');
                Object.assign(row, data);
                return { id: row.id };
            },
            updateMany: async ({ where, data }) => {
                state.updateMany.push({ where, data });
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
const session = (role, assignment, options = {}) => ({
    id: 'session-1',
    cmsAccountId: 'account-sekum',
    cmsAccount: {
        id: 'account-sekum',
        role,
        user: { username: options.username ?? 'sekum-its', name: options.name ?? 'Sekretaris Umum ITS' },
        assignments: assignment
            ? [{ ...assignment, divisionId: assignment.divisionId ?? null }]
            : [],
    },
});
/** Jalankan operasi dengan klien Prisma diganti; selalu dipulihkan. */
const withDoubles = async (doubles, operation) => {
    /*
     * Delegasi yang dipakai layanan ini harus diganti SELURUHNYA. `rehydrate`
     * memanggil `latestDeliveryStatusByTarget`, yang membaca
     * `credentialDelivery.findMany` langsung dari `prisma`; kalau hanya
     * `accountRequest` yang diganti, uji unit akan menembus database operasional
     * dan gagal dengan galat driver MySQL — bukan karena logika yang salah.
     */
    const original = {
        transaction: prisma_1.prisma.$transaction,
        periodFindUnique: prisma_1.prisma.period.findUnique,
        divisionFindFirst: prisma_1.prisma.division.findFirst,
        divisionFindMany: prisma_1.prisma.division.findMany,
        commissariatFindUnique: prisma_1.prisma.commissariat.findUnique,
        cmsAssignmentFindMany: prisma_1.prisma.cmsAssignment.findMany,
        credentialDeliveryFindMany: prisma_1.prisma.credentialDelivery.findMany,
        accountRequest: prisma_1.prisma.accountRequest,
    };
    prisma_1.prisma.$transaction = doubles.client.$transaction;
    prisma_1.prisma.period.findUnique = doubles.client.period.findUnique;
    prisma_1.prisma.division.findFirst = doubles.client.division.findFirst;
    prisma_1.prisma.division.findMany = doubles.client.division.findMany;
    prisma_1.prisma.commissariat.findUnique =
        doubles.client.commissariat.findUnique;
    prisma_1.prisma.cmsAssignment.findMany =
        doubles.client.cmsAssignment.findMany;
    prisma_1.prisma.credentialDelivery.findMany =
        doubles.client.credentialDelivery.findMany;
    prisma_1.prisma.accountRequest = doubles.client.accountRequest;
    try {
        return await operation();
    }
    finally {
        prisma_1.prisma.$transaction = original.transaction;
        prisma_1.prisma.period.findUnique = original.periodFindUnique;
        prisma_1.prisma.division.findFirst = original.divisionFindFirst;
        prisma_1.prisma.division.findMany = original.divisionFindMany;
        prisma_1.prisma.commissariat.findUnique =
            original.commissariatFindUnique;
        prisma_1.prisma.cmsAssignment.findMany = original.cmsAssignmentFindMany;
        prisma_1.prisma.credentialDelivery.findMany =
            original.credentialDeliveryFindMany;
        prisma_1.prisma.accountRequest = original.accountRequest;
    }
};
const main = async () => {
    const sekum = session('SEKRETARIS_UMUM', {
        commissariatId: UUID.kom,
        periodId: UUID.period,
    });
    const admin = session('ADMIN_GLOBAL', undefined, { username: 'admin-global', name: 'Admin Global' });
    /* ---------------------------- pengajuan ------------------------------- */
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            const result = await (0, account_request_service_1.submitDivisionAccountRequest)(sekum, {
                divisionId: UUID.division,
                operationKey: 'op-1',
            });
            strict_1.default.equal(result.replayed, false);
            strict_1.default.equal(result.request.status, 'PENDING');
            strict_1.default.equal(result.request.scope.division.id, UUID.division);
            // Periode dikunci di transaksi yang sama dengan pembuatan pengajuan.
            strict_1.default.equal(doubles.state.locks, 1, 'pengajuan harus mengambil row lock Periode');
            strict_1.default.equal(doubles.state.transactions, 1);
            // Klaim "satu pengajuan menunggu" dan kunci idempotensi ditulis eksplisit.
            const created = doubles.state.creates[0];
            strict_1.default.match(String(created.activeRequestKey), /^AR:NEW_ACCOUNT:/);
            strict_1.default.ok(created.requestKey, 'kunci idempotensi harus disimpan sebagai hash');
            strict_1.default.ok(!String(created.requestKey).includes('op-1'), 'kunci operasi mentah tidak boleh disimpan');
            // Pengajuan selalu SEKRETARIS_DIVISI lewat jalur ini.
            strict_1.default.equal(created.requestedRole, 'SEKRETARIS_DIVISI');
            // Fakta kredensial tidak pernah ditulis ke baris pengajuan.
            strict_1.default.ok(!('resultingAccountId' in created) || created.resultingAccountId === undefined);
            // Audit memuat hash, bukan kunci mentah.
            const audit = doubles.state.audits.find((row) => row.action === 'ACCOUNT_REQUEST_SUBMITTED');
            strict_1.default.ok(audit, 'pengajuan harus diaudit');
            strict_1.default.equal((audit?.metadata).kind, 'NEW_ACCOUNT');
            strict_1.default.ok(!JSON.stringify(audit).includes('op-1'), 'audit tidak boleh memuat kunci operasi');
        });
    }
    // Pengajuan ulang dengan kunci operasi yang sama memutar pengajuan yang ada.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ requestKey: (0, credential_delivery_service_1.hashOperationKey)('op-1') })],
        });
        await withDoubles(doubles, async () => {
            const result = await (0, account_request_service_1.submitDivisionAccountRequest)(sekum, {
                divisionId: UUID.division,
                operationKey: 'op-1',
            });
            strict_1.default.equal(result.replayed, true, 'kunci operasi yang sama harus memutar hasil');
            strict_1.default.equal(doubles.state.creates.length, 0, 'tidak boleh ada pengajuan kedua');
        });
    }
    // Pengajuan kedua untuk Divisi yang sama saat masih menunggu ditolak 409.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ requestKey: (0, credential_delivery_service_1.hashOperationKey)('kunci-lain') })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekum, { divisionId: UUID.division, operationKey: 'op-1' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'CONFLICT');
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.divisionId, ['REQUEST_ALREADY_PENDING']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0, 'pengajuan ganda tidak boleh dibuat');
        });
    }
    // Divisi di luar scope penugasan ditolak sebelum lock diambil.
    {
        const doubles = makeDoubles({ divisions: [] });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekum, { divisionId: UUID.division, operationKey: 'op-1' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'VALIDATION_ERROR');
                strict_1.default.deepEqual(apiError.fields?.divisionId, ['INVALID_DIVISION']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // Periode ditutup: pengajuan baru ditolak dengan pesan yang menyebut jalannya.
    {
        const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekum, { divisionId: UUID.division, operationKey: 'op-1' }), (error) => {
                const apiError = error;
                // Guard T02 dipakai apa adanya: FORBIDDEN 403.
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.equal(apiError.code, 'FORBIDDEN');
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0, 'periode tertutup tidak boleh membuat pengajuan');
        });
    }
    // Sekretaris divisi tidak dapat mengajukan (bahkan bila URL ditebak).
    {
        const doubles = makeDoubles({});
        const sekdiv = session('SEKRETARIS_DIVISI', {
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekdiv, { divisionId: UUID.division, operationKey: 'op-1' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.equal(apiError.code, 'FORBIDDEN');
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
            strict_1.default.equal(doubles.state.locks, 0, 'penolakan peran terjadi sebelum lock Periode');
        });
    }
    // Permintaan peran Admin Global ditolak sebagai eskalasi.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekum, {
                divisionId: UUID.division,
                requestedRole: 'ADMIN_GLOBAL',
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.requestedRole, ['REQUESTED_ROLE_ESCALATION']);
                return true;
            });
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // Scope Komisariat/Periode lain ditolak tegas, bukan diabaikan.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.submitDivisionAccountRequest)(sekum, {
                divisionId: UUID.division,
                commissariatId: UUID.otherKom,
                operationKey: 'op-1',
            }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.scope, ['SCOPE_OUTSIDE_ASSIGNMENT']);
                return true;
            });
            strict_1.default.equal(doubles.state.locks, 0);
        });
    }
    /* ------------------------------ daftar -------------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-pending', divisionId: UUID.division, status: 'PENDING' }),
                makeRequestRow({
                    id: 'req-rejected',
                    divisionId: UUID.division2,
                    status: 'REJECTED',
                    rejectionReason: 'Nama akun perlu diperbaiki.',
                    activeRequestKey: null,
                }),
            ],
        });
        await withDoubles(doubles, async () => {
            const list = await (0, account_request_service_1.listOwnAccountRequests)(sekum);
            strict_1.default.equal(list.rows.length, 2, 'setiap Divisi mendapat satu baris');
            strict_1.default.equal(list.canRequest, true);
            strict_1.default.equal(list.blockedReason, null);
            strict_1.default.equal(list.summary.pending, 1);
            strict_1.default.equal(list.summary.rejected, 1);
            strict_1.default.equal(list.summary.withoutRequest, 0);
            const media = list.rows.find((row) => row.division.id === UUID.division);
            const pendidikan = list.rows.find((row) => row.division.id === UUID.division2);
            // Pengajuan yang belum diputuskan muncul sebagai `request` aktif.
            strict_1.default.equal(media?.request?.status, 'PENDING');
            // Pengajuan yang sudah ditolak TIDAK muncul sebagai aktif, tetapi
            // historinya tetap terbaca lengkap dengan alasannya.
            strict_1.default.equal(pendidikan?.request, null);
            strict_1.default.equal(pendidikan?.history[0]?.status, 'REJECTED');
            strict_1.default.equal(pendidikan?.history[0]?.rejectionReason, 'Nama akun perlu diperbaiki.');
            // Fakta kredensial berdiri sendiri dan tidak dikarang.
            strict_1.default.equal(media?.request?.credentialStatus, 'NONE');
            strict_1.default.equal(media?.request?.resultingAccount, null);
            strict_1.default.equal(media?.request?.disclosable, false);
        });
    }
    // Sekretaris divisi dapat membaca daftarnya sendiri tetapi tidak boleh mengajukan.
    {
        const doubles = makeDoubles({ requests: [] });
        const sekdiv = session('SEKRETARIS_DIVISI', {
            commissariatId: UUID.kom,
            periodId: UUID.period,
            divisionId: UUID.division,
        });
        await withDoubles(doubles, async () => {
            const list = await (0, account_request_service_1.listOwnAccountRequests)(sekdiv);
            strict_1.default.equal(list.canRequest, false);
            strict_1.default.match(String(list.blockedReason), /Hanya Sekretaris umum/);
        });
    }
    // Tanpa penugasan, daftar ditolak — bukan dikembalikan kosong.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.listOwnAccountRequests)(admin), /Tidak ada penugasan/);
        });
    }
    /* --------------------- inventaris penutupan (T02) --------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({
                    id: 'req-2',
                    status: 'PENDING',
                    divisionId: UUID.division2,
                    submittedAt: new Date('2027-01-03T00:00:00.000Z'),
                }),
                makeRequestRow({ id: 'req-3', status: 'APPROVED', activeRequestKey: null }),
            ],
        });
        const items = await (0, account_request_service_1.accountRequestClosureInventory)(doubles.tx, UUID.period);
        strict_1.default.equal(items.length, 1);
        // Provider ini memakai SATU pembacaan untuk jumlah DAN rincian, sehingga
        // invariant count = records.length milik T02 dipenuhi secara struktural.
        // (Jumlah item sengaja tidak dikunci: T06 menambahkan item inventarisnya
        // sendiri di bawah kunci `credential-resets`.)
        const item = items[0];
        strict_1.default.equal(item.key, account_request_service_1.ACCOUNT_REQUEST_INVENTORY_KEY);
        strict_1.default.equal(item.kind, account_request_service_1.ACCOUNT_REQUEST_WORK_KIND);
        strict_1.default.equal(item.count, 2, 'hanya pengajuan belum diputuskan yang dihitung');
        // INVARIANT T02: item ber-`kind` dengan count > 0 harus mengembalikan
        // tepat `count` records, supaya tidak ada penghalang yang tak dapat dialamatkan.
        strict_1.default.equal(item.records?.length, item.count);
        for (const record of item.records ?? []) {
            strict_1.default.ok(record.id, 'setiap record harus punya id');
            strict_1.default.equal(record.status, 'PENDING');
            strict_1.default.match(record.label, /Media Komunikasi|Pendidikan/);
        }
    }
    // Pengajuan yang semuanya sudah diputuskan tidak menahan penutupan.
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-a', status: 'APPROVED', activeRequestKey: null }),
                makeRequestRow({ id: 'req-b', status: 'REJECTED', activeRequestKey: null }),
            ],
        });
        const items = await (0, account_request_service_1.accountRequestClosureInventory)(doubles.tx, UUID.period);
        strict_1.default.equal(items[0].count, 0);
        strict_1.default.equal(items[0].records?.length, 0);
    }
    /* ----------------------- resolver pembatalan -------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING' }),
                makeRequestRow({ id: 'req-2', status: 'APPROVED', activeRequestKey: null }),
            ],
        });
        const cancelled = await (0, account_request_service_1.resolveAccountRequestWork)({
            db: doubles.tx,
            periodId: UUID.period,
            id: 'req-1',
            reason: 'Divisi tidak jadi diisi tahun ini.',
            accountId: 'account-admin',
        });
        strict_1.default.equal(cancelled.changed, 1, 'pengajuan menunggu harus dapat dibatalkan');
        strict_1.default.equal(cancelled.nextStatus, 'CANCELLED');
        const row = doubles.state.requests.find((item) => item.id === 'req-1');
        strict_1.default.equal(row?.status, 'CANCELLED');
        strict_1.default.equal(row?.cancellationReason, 'Divisi tidak jadi diisi tahun ini.');
        strict_1.default.equal(row?.activeRequestKey, null, 'klaim menunggu harus dilepas');
        // Keputusan yang sudah diambil tidak pernah ditulis ulang sebagai CANCELLED.
        const refused = await (0, account_request_service_1.resolveAccountRequestWork)({
            db: doubles.tx,
            periodId: UUID.period,
            id: 'req-2',
            reason: 'coba ubah keputusan',
            accountId: 'account-admin',
        });
        strict_1.default.equal(refused.changed, 0, 'pengajuan yang sudah diputuskan tidak boleh dibatalkan');
        strict_1.default.equal(doubles.state.requests.find((item) => item.id === 'req-2')?.status, 'APPROVED');
    }
    // Kind resolver terdaftar dan hanya menerima status PENDING.
    {
        strict_1.default.equal((0, period_lifecycle_service_1.isPeriodWorkKind)(account_request_service_1.ACCOUNT_REQUEST_WORK_KIND), true);
        strict_1.default.deepEqual([...(0, period_lifecycle_service_1.periodWorkResolvableStatuses)(account_request_service_1.ACCOUNT_REQUEST_WORK_KIND)], ['PENDING']);
    }
    /* ------------------------------ keputusan ----------------------------- */
    // Penolakan menulis satu keputusan dengan alasan dan melepas klaim menunggu.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            const result = await (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, {
                decision: 'REJECT',
                reason: '  Nama Divisi belum final.  ',
            });
            strict_1.default.equal(result.replayed, false);
            strict_1.default.equal(result.account, null, 'penolakan tidak pernah membuat akun');
            strict_1.default.equal(doubles.state.requestLocks, 1, 'keputusan harus mengunci baris pengajuan');
            const row = doubles.state.requests[0];
            strict_1.default.equal(row.status, 'REJECTED');
            // Alasan dinormalkan (dipangkas) sebelum disimpan.
            strict_1.default.equal(row.rejectionReason, 'Nama Divisi belum final.');
            strict_1.default.equal(row.reviewedByAccountId, 'account-sekum');
            strict_1.default.ok(row.reviewedAt, 'waktu review harus dicatat');
            strict_1.default.equal(row.activeRequestKey, null, 'klaim menunggu harus dilepas');
            // Histori keputusan lama tidak diubah: hanya satu baris, tidak dihapus.
            strict_1.default.equal(doubles.state.requests.length, 1);
            const audit = doubles.state.audits.find((entry) => entry.action === 'ACCOUNT_REQUEST_REJECTED');
            strict_1.default.ok(audit, 'penolakan harus diaudit');
            strict_1.default.equal((audit?.metadata).historyPreserved, true);
            strict_1.default.ok(!('account' in result) || result.account === null);
        });
    }
    // Penolakan tanpa alasan ditolak sebagai galat validasi, bukan konflik.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'REJECT', reason: '   ' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 400);
                strict_1.default.equal(apiError.code, 'VALIDATION_ERROR');
                strict_1.default.deepEqual(apiError.fields?.status, ['REASON_REQUIRED']);
                return true;
            });
            // Tidak ada keputusan yang ditulis dan tidak ada audit keputusan.
            strict_1.default.equal(doubles.state.requests[0].status, 'PENDING');
            strict_1.default.equal(doubles.state.audits.filter((entry) => entry.action === 'ACCOUNT_REQUEST_REJECTED').length, 0);
        });
    }
    /*
     * Pengajuan pada periode yang sudah ditutup TIDAK dapat disetujui, dan
     * penggulungan transaksi membatalkan seluruh efek samping: status tetap
     * PENDING sehingga masih terlihat oleh inventaris penutupan.
     */
    {
        const doubles = makeDoubles({
            lifecycleStatus: 'CLOSED',
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.equal(apiError.code, 'FORBIDDEN');
                strict_1.default.deepEqual(apiError.fields?.status, ['PERIOD_CLOSED']);
                return true;
            });
            strict_1.default.equal(doubles.state.requests[0].status, 'PENDING', 'pengajuan tidak boleh terdampak');
            strict_1.default.equal(doubles.state.requests[0].resultingAccountId, null);
            strict_1.default.equal(doubles.state.audits.filter((entry) => entry.action === 'ACCOUNT_REQUEST_APPROVED').length, 0);
        });
    }
    // Penolakan TETAP mungkin pada periode tertutup: pengajuan harus dapat diselesaikan.
    {
        const doubles = makeDoubles({
            lifecycleStatus: 'CLOSED',
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            const result = await (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, {
                decision: 'REJECT',
                reason: 'Periode sudah ditutup; ajukan pada periode berikutnya.',
            });
            strict_1.default.equal(result.account, null);
            strict_1.default.equal(doubles.state.requests[0].status, 'REJECTED');
        });
    }
    // Pengajuan yang sudah diputuskan tidak ditulis ulang (replay / 409).
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({
                    id: UUID.request,
                    status: 'APPROVED',
                    resultingAccountId: UUID.account,
                    activeRequestKey: null,
                }),
            ],
        });
        await withDoubles(doubles, async () => {
            const replay = await (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' });
            strict_1.default.equal(replay.replayed, true, 'hasil yang sudah tercapai harus diputar, bukan diulang');
            strict_1.default.equal(replay.account, null, 'replay tidak boleh melaporkan akun baru');
            strict_1.default.equal(doubles.state.updates.length, 0, 'tidak ada keputusan kedua yang ditulis');
        });
    }
    // Keputusan berlawanan dari keputusan terminal = konflik yang dapat dipulihkan.
    {
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: UUID.request, status: 'REJECTED', activeRequestKey: null })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.equal(apiError.code, 'CONFLICT');
                strict_1.default.deepEqual(apiError.fields?.status, ['ALREADY_DECIDED']);
                return true;
            });
            strict_1.default.equal(doubles.state.requests[0].status, 'REJECTED', 'keputusan lama tidak diubah');
        });
    }
    // Pengaju yang sudah tidak aktif tidak boleh disetujui (kredensial tak terjangkau).
    {
        const doubles = makeDoubles({
            requesterActive: false,
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.status, ['REQUESTER_INVALID']);
                return true;
            });
        });
    }
    // Penugasan pengaju yang berubah juga menolak persetujuan berbasis snapshot lama.
    {
        const doubles = makeDoubles({
            requesterAssignedToRequest: false,
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 403);
                strict_1.default.deepEqual(apiError.fields?.status, ['REQUESTER_SCOPE_CHANGED']);
                return true;
            });
        });
    }
    // Scope yang sudah punya akun aktif ditolak lebih awal dengan pesan yang jelas.
    {
        const doubles = makeDoubles({
            activeScopeHolder: { cmsAccountId: 'account-lama' },
            requests: [makeRequestRow({ id: UUID.request, status: 'PENDING' })],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.deepEqual(apiError.fields?.divisionId, ['ACCOUNT_ALREADY_ACTIVE']);
                return true;
            });
            // Tidak ada akun kedua yang dibuat: seluruh jalur provisioning dilewati.
            strict_1.default.equal(doubles.state.requests[0].status, 'PENDING');
            strict_1.default.equal(doubles.state.requests[0].resultingAccountId, null);
        });
    }
    // Pengajuan yang tidak ada dilaporkan NOT_FOUND, bukan dibuat diam-diam.
    {
        const doubles = makeDoubles({ requests: [] });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, account_request_service_1.decideAccountRequest)(admin, UUID.request, { decision: 'APPROVE' }), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.status, 404);
                strict_1.default.equal(apiError.code, 'NOT_FOUND');
                return true;
            });
        });
    }
    /* -------------------- kesiapan Divisi (T03) --------------------------- */
    {
        const doubles = makeDoubles({
            requests: [
                makeRequestRow({ id: 'req-1', status: 'PENDING', divisionId: UUID.division }),
                makeRequestRow({ id: 'req-2', status: 'APPROVED', divisionId: UUID.division2 }),
            ],
        });
        const facts = await (0, account_request_service_1.accountRequestReadinessFacts)(doubles.client, { commissariatId: UUID.kom, periodId: UUID.period });
        // Jumlah dan daftar berasal dari pembacaan yang sama.
        strict_1.default.equal(facts.pendingRequests, 1);
        strict_1.default.deepEqual(facts.divisionIds, [UUID.division]);
    }
    /*
     * Registrasi hook T03: `pendingRequests` berhenti menjadi `null` setelah
     * provider terpasang. Ini yang mengubah panel kesiapan dari "belum tersedia"
     * menjadi fakta nyata.
     */
    {
        (0, account_request_service_1.registerAccountRequestHooks)();
        const doubles = makeDoubles({
            requests: [makeRequestRow({ id: 'req-1', status: 'PENDING', divisionId: UUID.division })],
        });
        const originalAssignmentFindMany = prisma_1.prisma.cmsAssignment.findMany;
        prisma_1.prisma.cmsAssignment.findMany = async () => [];
        try {
            const readiness = await (0, division_master_service_1.readAccountsReadiness)(doubles.tx, { commissariatId: UUID.kom, periodId: UUID.period }, [
                { id: UUID.division, name: 'Media Komunikasi' },
                { id: UUID.division2, name: 'Pendidikan' },
            ]);
            strict_1.default.equal(readiness.unavailable, false);
            strict_1.default.equal(readiness.pendingRequests, 1, 'pengajuan menunggu harus terbaca sebagai fakta');
            strict_1.default.ok(readiness.divisionsWithoutAccount.includes('Media Komunikasi'), 'Divisi tanpa akun aktif tetap disebutkan');
        }
        finally {
            prisma_1.prisma.cmsAssignment.findMany = originalAssignmentFindMany;
        }
    }
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
