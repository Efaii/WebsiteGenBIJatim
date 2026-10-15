"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const prisma_1 = require("../lib/prisma");
const master_controller_1 = require("../controllers/master.controller");
/*
 * Perilaku API master Divisi ber-scope (tiket #117 / T03), diuji pada seam
 * controller dengan pengganti persistensi terisolasi. TIDAK ada database,
 * berkas, atau jaringan nyata yang disentuh.
 *
 * Berkas ini sengaja mengklaim hanya apa yang dapat dibuktikan tanpa MySQL:
 * aturan peran/scope, pemakaian guard lifecycle (`FOR UPDATE` + status OPEN),
 * bentuk audit, dan bentuk respons error. Bukti runtime untuk unique index
 * `[commissariatId, periodId, nameKey]`, row lock nyata, dan dua permintaan
 * bersamaan tetap milik verifikasi integrasi terpisah dan TIDAK diklaim di sini.
 */
const UUID = {
    kom: '11111111-1111-4111-8111-111111111111',
    otherKom: '22222222-2222-4222-8222-222222222222',
    period: '33333333-3333-4333-8333-333333333333',
    otherPeriod: '44444444-4444-4444-8444-444444444444',
    division: '55555555-5555-4555-8555-555555555555',
    created: '66666666-6666-4666-8666-666666666666',
};
const makeDoubles = (options) => {
    const state = {
        divisions: options.divisions ?? [],
        audits: [],
        creates: [],
        updates: [],
        deletes: [],
        locks: 0,
        transactionCalls: 0,
        uniqueGuardActive: options.uniqueViolationOnCreate ?? false,
    };
    const periodRow = (id) => id === UUID.period
        ? {
            id: UUID.period,
            label: '2026/2027',
            commissariatId: UUID.kom,
            lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
        }
        : id === UUID.otherPeriod && options.sourcePeriodId === UUID.otherPeriod
            ? {
                id: UUID.otherPeriod,
                label: '2025/2026',
                commissariatId: options.sourceCommissariatId ?? UUID.kom,
                lifecycleStatus: 'CLOSED',
            }
            : null;
    const countValue = (key) => options.usage?.[key] ?? 0;
    const tx = {
        $queryRaw: async () => {
            state.locks++;
            const row = periodRow(UUID.period);
            return row ? [row] : [];
        },
        period: {
            findUnique: async ({ where }) => {
                if (where.id === UUID.period)
                    return { id: UUID.period, label: '2026/2027', commissariatId: UUID.kom };
                if (where.id === UUID.otherPeriod)
                    return {
                        id: UUID.otherPeriod,
                        label: '2025/2026',
                        commissariatId: options.sourceCommissariatId ?? UUID.kom,
                    };
                return null;
            },
            findMany: async () => [],
        },
        division: {
            findMany: async ({ where }) => state.divisions.filter((row) => (!where.commissariatId || row.commissariatId === where.commissariatId) &&
                (!where.periodId || row.periodId === where.periodId)),
            findUnique: async ({ where }) => {
                const row = state.divisions.find((item) => item.id === where.id);
                return row ? { ...row } : null;
            },
            findFirst: async ({ where }) => {
                const row = state.divisions.find((item) => Object.entries(where).every(([key, value]) => item[key] === value));
                return row ? { ...row } : null;
            },
            count: async () => state.divisions.length,
            create: async ({ data }) => {
                state.creates.push(data);
                if (state.uniqueGuardActive) {
                    const error = new Error('Unique constraint failed');
                    error.code = 'P2002';
                    throw error;
                }
                const row = {
                    id: UUID.created,
                    name: String(data.name),
                    nameKey: data.nameKey ?? null,
                    commissariatId: String(data.commissariatId),
                    periodId: String(data.periodId),
                };
                state.divisions.push(row);
                return row;
            },
            update: async ({ where, data }) => {
                state.updates.push({ where, data });
                const row = state.divisions.find((item) => item.id === where.id);
                if (!row)
                    throw new Error('missing row');
                /*
                 * `update` mengembalikan SALINAN, bukan objek yang sama. Kalau objek
                 * yang sama dikembalikan dan dimutasi, variabel `current` di service
                 * (yang menunjuk baris lama) ikut berubah, sehingga audit "before"
                 * mencatat nama BARU — persis regresi yang membuat uji ini gagal.
                 */
                const updated = {
                    ...row,
                    name: String(data.name),
                    nameKey: data.nameKey ?? null,
                };
                state.divisions[state.divisions.indexOf(row)] = updated;
                return { ...updated };
            },
            delete: async ({ where }) => {
                state.deletes.push(where.id);
                return state.divisions.find((row) => row.id === where.id) ?? null;
            },
        },
        membership: { count: async () => countValue('membership') },
        programKerja: { count: async () => countValue('programKerja') },
        cmsAssignment: { count: async () => countValue('cmsAssignment') },
        membershipImportAlias: { count: async () => countValue('membershipImportAlias') },
        membershipImportRow: { count: async () => countValue('membershipImportRow') },
        membershipChange: { count: async () => countValue('membershipChange') },
        auditEvent: {
            create: async ({ data }) => {
                state.audits.push(data);
                return data;
            },
        },
    };
    const client = {
        $transaction: async (callback) => {
            state.transactionCalls++;
            return callback(tx);
        },
        period: {
            // Pencarian tujuan copy sudah dibatasi scope, jadi bentuknya findFirst.
            findFirst: async ({ where }) => {
                // Tiru Prisma secara keras: `Period` TIDAK punya kolom `periodId`.
                // Menyaring Periode dengan kolom itu membuat kueri nyata ditolak
                // (`Unknown argument periodId`) sehingga permintaan yang sah gagal
                // sebagai 400. Pengganti ini sengaja menolaknya supaya regresi itu
                // tidak bisa lolos lagi seperti sebelumnya.
                if ('periodId' in where)
                    throw new Error('Period tidak memiliki kolom periodId: filter berbentuk Divisi tidak boleh dipakai pada kueri Periode');
                const period = where.id === UUID.period
                    ? { id: UUID.period, label: '2026/2027', commissariatId: UUID.kom }
                    : where.id === UUID.otherPeriod
                        ? {
                            id: UUID.otherPeriod,
                            label: '2025/2026',
                            commissariatId: options.sourceCommissariatId ?? UUID.kom,
                        }
                        : null;
                if (!period)
                    return null;
                // Tiru filter scope: penugasan akun menentukan baris mana yang terlihat.
                if (where.commissariatId && where.commissariatId !== period.commissariatId)
                    return null;
                return period;
            },
        },
        division: {
            findFirst: async ({ where }) => {
                const row = state.divisions.find((item) => item.id === where.id) ?? null;
                if (!row)
                    return null;
                // Filter scope yang sama seperti di atas.
                if (where.commissariatId && where.commissariatId !== row.commissariatId)
                    return null;
                if (where.periodId && where.periodId !== row.periodId)
                    return null;
                return row;
            },
            findUnique: async ({ where }) => state.divisions.find((row) => row.id === where.id) ?? null,
        },
    };
    return { state, tx, client };
};
const session = (role, assignment) => ({
    cmsAccountId: 'account-1',
    cmsAccount: {
        id: 'account-1',
        role,
        assignments: assignment ? [assignment] : [],
    },
});
const response = () => ({
    locals: {},
    json: (value) => value,
    setHeader: () => undefined,
});
/** Jalankan handler dengan pengganti klien Prisma dan pulihkan setelahnya. */
const withDoubles = async (doubles, operation) => {
    const original = {
        transaction: prisma_1.prisma.$transaction,
        periodFindFirst: prisma_1.prisma.period.findFirst,
        divisionFindFirst: prisma_1.prisma.division.findFirst,
    };
    prisma_1.prisma.$transaction = doubles.client.$transaction;
    prisma_1.prisma.period.findFirst = doubles.client.period.findFirst;
    prisma_1.prisma.division.findFirst = doubles.client.division.findFirst;
    try {
        return await operation();
    }
    finally {
        prisma_1.prisma.$transaction = original.transaction;
        prisma_1.prisma.period.findFirst = original.periodFindFirst;
        prisma_1.prisma.division.findFirst = original.divisionFindFirst;
    }
};
/**
 * Pengganti lengkap untuk jalur BACA `getDivisionSetup`.
 *
 * Semua pembacaan harus diganti: satu metode yang lolos akan mencoba koneksi
 * MySQL nyata, dan suite unit ini tidak boleh menyentuh database.
 */
const withReadDoubles = async (options, operation) => {
    const rows = options.divisions ?? [];
    const replacements = [];
    const patch = (target, key, value) => {
        replacements.push([target, key, target[key]]);
        target[key] = value;
    };
    patch(prisma_1.prisma.commissariat, 'findUnique', async () => ({
        id: UUID.kom,
        name: 'GenBI ITS',
        slug: 'its',
    }));
    patch(prisma_1.prisma.period, 'findUnique', async () => ({
        id: UUID.period,
        label: '2026/2027',
        commissariatId: UUID.kom,
        lifecycleStatus: options.lifecycleStatus ?? 'OPEN',
        closedAt: null,
        closureReason: null,
    }));
    patch(prisma_1.prisma.period, 'findMany', async () => (options.copySources ?? []).map((source) => ({
        id: source.id,
        label: source.label,
        lifecycleStatus: source.lifecycleStatus,
        _count: { divisions: source.divisions },
    })));
    patch(prisma_1.prisma.division, 'findMany', async (args) => {
        const filter = args?.where?.periodId;
        if (filter && typeof filter === 'object' && Array.isArray(filter.in))
            return (options.sourceDivisions ?? []).filter((row) => filter.in.includes(row.periodId));
        // Daftar Divisi periode terpilih: kembalikan barisnya apa adanya supaya
        // `periodId` milik baris tidak tertimpa nilai default.
        return rows;
    });
    patch(prisma_1.prisma.division, 'count', async (args) => (args?.where?.nameKey === null ? rows.filter((row) => row.nameKey === null).length : rows.length));
    patch(prisma_1.prisma.cmsAssignment, 'findMany', async () => {
        if (options.failAccounts)
            throw new Error('account read unavailable');
        return options.accounts ?? [];
    });
    /*
     * `countDivisionUsage` memanggil `cmsAssignment.count`, bukan `findMany`.
     * Tanpa patch ini panggilan tersebut jatuh ke klien Prisma sungguhan dan uji
     * unit menyentuh database operasional — pelanggaran isolasi yang harus
     * dihindari, terlepas dari apakah koneksinya kebetulan berhasil.
     */
    patch(prisma_1.prisma.cmsAssignment, 'count', async () => options.usage?.cmsAssignment ?? 0);
    for (const model of [
        'membership',
        'programKerja',
        'membershipImportAlias',
        'membershipImportRow',
        'membershipChange',
    ])
        patch(prisma_1.prisma[model], 'count', async () => options.usage?.[model] ?? 0);
    patch(prisma_1.prisma.membership, 'count', async () => options.awardee ?? options.usage?.membership ?? 0);
    patch(prisma_1.prisma.programKerja, 'count', async () => options.programs ?? options.usage?.programKerja ?? 0);
    patch(prisma_1.prisma.profileContent, 'findUnique', async (args) => ((options.profiles ?? []).includes(args.where.periodSlug) ? { id: 'profile-1' } : null));
    try {
        return await operation();
    }
    finally {
        for (const [target, key, value] of replacements.reverse())
            target[key] = value;
    }
};
const main = async () => {
    const secretaryUmum = session('SEKRETARIS_UMUM', {
        commissariatId: UUID.kom,
        periodId: UUID.period,
    });
    const secretaryDivisi = session('SEKRETARIS_DIVISI', {
        commissariatId: UUID.kom,
        periodId: UUID.period,
        divisionId: UUID.division,
    });
    const admin = session('ADMIN_GLOBAL');
    // --- Sekretaris divisi TIDAK pernah menjadi pengelola master ------------
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryDivisi, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.period } }, response()), /Sekretaris divisi tidak memiliki wewenang master/);
            strict_1.default.equal(doubles.state.transactionCalls, 0, 'ditolak sebelum menyentuh transaksi');
            strict_1.default.equal(doubles.state.locks, 0, 'ditolak sebelum mengambil lock Periode');
            strict_1.default.equal(doubles.state.audits.length, 0);
        });
    }
    // --- Sekretaris umum: create di scope penugasannya ----------------------
    {
        const doubles = makeDoubles({});
        const payload = await withDoubles(doubles, () => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: '  Media   Komunikasi ', commissariatId: UUID.kom, periodId: UUID.period } }, response()));
        const data = payload.data;
        strict_1.default.equal(data.name, 'Media Komunikasi', 'nama tampilan dirapikan tanpa mengubah kapitalisasi');
        strict_1.default.equal(data.nameKey, 'media komunikasi');
        strict_1.default.equal(data.periodId, UUID.period);
        strict_1.default.equal(doubles.state.locks, 1, 'lock Periode diambil di transaksi yang sama');
        strict_1.default.equal(doubles.state.transactionCalls, 1);
        strict_1.default.equal(doubles.state.creates[0].commissariatId, UUID.kom);
        strict_1.default.equal(doubles.state.audits.length, 1);
        strict_1.default.equal(doubles.state.audits[0].action, 'DIVISION_CREATED');
        strict_1.default.equal(doubles.state.audits[0].commissariatId, UUID.kom);
        strict_1.default.equal(doubles.state.audits[0].periodId, UUID.period);
        strict_1.default.equal(doubles.state.audits[0].divisionId, UUID.created);
    }
    // --- Scope tampering: Sekretaris umum mengirim periode lain -------------
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.otherPeriod } }, response()), /di luar penugasan akun ini/);
            strict_1.default.equal(doubles.state.locks, 0, 'scope tampering tidak menahan lock Periode lain');
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Scope tampering: Sekretaris umum mengirim komisariat lain ----------
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.otherKom, periodId: UUID.period } }, response()), /di luar penugasan akun ini/);
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Periode tertutup memblokir penulisan sekretaris --------------------
    {
        const doubles = makeDoubles({ lifecycleStatus: 'CLOSED' });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: UUID.kom, periodId: UUID.period } }, response()), /hanya-baca/);
            strict_1.default.equal(doubles.state.locks, 1, 'status dibaca dari baris terkunci, bukan dari client');
            strict_1.default.equal(doubles.state.creates.length, 0);
            strict_1.default.equal(doubles.state.audits.length, 0, 'penolakan tidak menulis audit perubahan');
        });
    }
    // --- Duplikat ditolak ramah sebelum menyentuh database ------------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'media  komunikasi', commissariatId: UUID.kom, periodId: UUID.period } }, response()), /sudah ada pada periode 2026\/2027/);
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Duplikat bersamaan: unique index adalah penjaga sebenarnya ---------
    {
        // Pemeriksaan aplikasi lolos (tidak ada kandidat terbaca), lalu index unik
        // menolak. Pengguna harus melihat 409 ramah, bukan 500 generik.
        const doubles = makeDoubles({ uniqueViolationOnCreate: true });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'Media Komunikasi', commissariatId: UUID.kom, periodId: UUID.period } }, response()), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'CONFLICT');
                strict_1.default.equal(apiError.status, 409);
                strict_1.default.match(String(apiError.message), /sudah ada pada periode/);
                return true;
            });
            strict_1.default.equal(doubles.state.audits.length, 0, 'kegagalan tidak meninggalkan audit sukses');
        });
    }
    // --- Rename mempertahankan ID dan scope ---------------------------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media',
                    nameKey: 'media',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            usage: { membership: 12, programKerja: 3, cmsAssignment: 1 },
        });
        const payload = await withDoubles(doubles, () => (0, master_controller_1.renameDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Media Komunikasi' } }, response()));
        const data = payload.data;
        strict_1.default.equal(data.id, UUID.division, 'ID Divisi tidak berubah');
        strict_1.default.equal(data.name, 'Media Komunikasi');
        strict_1.default.equal(data.nameKey, 'media komunikasi');
        strict_1.default.equal(data.referenceCount, 16, 'relasi akun/Membership/program tetap terhitung');
        strict_1.default.deepEqual(doubles.state.updates[0].data, { name: 'Media Komunikasi', nameKey: 'media komunikasi' }, 'hanya nama dan kuncinya yang ditulis; scope tidak pernah ikut');
        const audit = doubles.state.audits[0];
        strict_1.default.equal(audit.action, 'DIVISION_RENAMED');
        const metadata = audit.metadata;
        strict_1.default.equal(metadata.before.name, 'Media');
        strict_1.default.equal(metadata.after.name, 'Media Komunikasi');
        strict_1.default.deepEqual(metadata.unchanged, {
            id: UUID.division,
            commissariatId: UUID.kom,
            periodId: UUID.period,
        });
    }
    // --- Rename: Divisi di luar penugasan tidak dibedakan dari "tidak ada" ---
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media',
                    nameKey: 'media',
                    commissariatId: UUID.otherKom,
                    periodId: UUID.otherPeriod,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            // 404 (bukan 403) supaya sekretaris tidak dapat memetakan Divisi milik
            // scope lain hanya dari perbedaan kode respons.
            await strict_1.default.rejects(() => (0, master_controller_1.renameDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Media Baru' } }, response()), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'NOT_FOUND');
                strict_1.default.equal(apiError.status, 404);
                return true;
            });
            strict_1.default.equal(doubles.state.updates.length, 0);
            strict_1.default.equal(doubles.state.locks, 0);
        });
    }
    // --- Rename: pemindahan scope ditolak, bukan diabaikan ------------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media',
                    nameKey: 'media',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.renameDivision)({
                cmsSession: secretaryUmum,
                params: { id: UUID.division },
                body: { name: 'Media Baru', periodId: UUID.otherPeriod },
            }, response()), /tidak dapat dipindahkan/);
            strict_1.default.equal(doubles.state.updates.length, 0);
            strict_1.default.equal(doubles.state.locks, 0, 'permintaan pemindahan ditolak sebelum lock Periode diambil');
        });
    }
    // --- Rename: 409 ramah saat nama dipakai Divisi lain --------------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media',
                    nameKey: 'media',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
                {
                    id: '77777777-7777-4777-8777-777777777777',
                    name: 'Pendidikan',
                    nameKey: 'pendidikan',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.renameDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: 'Pendidikan' } }, response()), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'CONFLICT');
                strict_1.default.equal(apiError.status, 409);
                return true;
            });
            strict_1.default.equal(doubles.state.updates.length, 0);
        });
    }
    // --- Rename: penjaga optimistis menolak nama yang sudah berubah ---------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.renameDivision)({
                cmsSession: secretaryUmum,
                params: { id: UUID.division },
                body: { name: 'Media Sosial', expectedNameKey: 'media' },
            }, response()), /Muat ulang daftar/);
            strict_1.default.equal(doubles.state.updates.length, 0);
        });
    }
    // --- Rename idempoten: nama yang sama tidak menulis audit --------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, () => (0, master_controller_1.renameDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division }, body: { name: '  Media   Komunikasi ' } }, response()));
        strict_1.default.equal(doubles.state.updates.length, 0);
        strict_1.default.equal(doubles.state.audits.length, 0, 'tidak ada perubahan berarti');
    }
    // --- Hapus Divisi terpakai: 409 yang menyebut setiap pemakai -----------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            usage: {
                membership: 4,
                programKerja: 2,
                cmsAssignment: 1,
                membershipImportAlias: 3,
                membershipImportRow: 5,
                membershipChange: 6,
            },
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.deleteDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division } }, response()), (error) => {
                const message = String(error.message);
                strict_1.default.match(message, /4 Awardee\/Membership/);
                strict_1.default.match(message, /2 Program Kerja/);
                strict_1.default.match(message, /1 penugasan akun CMS/);
                strict_1.default.match(message, /3 alias pemetaan impor/);
                strict_1.default.match(message, /5 baris pratinjau impor/, 'pratinjau impor yang memetakan harus menyebutkan jumlahnya');
                strict_1.default.match(message, /6 histori keputusan Awardee/);
                strict_1.default.match(message, /tidak pernah menghapus/);
                return true;
            });
            strict_1.default.equal(doubles.state.deletes.length, 0, 'tidak ada cascade-delete histori');
            strict_1.default.equal(doubles.state.audits.length, 0);
        });
    }
    // --- Hapus Divisi terpakai hanya oleh baris pratinjau impor ------------
    {
        // Regresi penting: `MembershipImportRow.mappedDivisionId` bukan FK, jadi
        // tanpa hitungan eksplisit Divisi ini akan terhapus dan pemetaannya
        // menggantung.
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            usage: { membershipImportRow: 2 },
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.deleteDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division } }, response()), /2 baris pratinjau impor/);
            strict_1.default.equal(doubles.state.deletes.length, 0);
        });
    }
    // --- Hapus Divisi tak terpakai: berhasil dan diaudit --------------------
    {
        const doubles = makeDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        const payload = await withDoubles(doubles, () => (0, master_controller_1.deleteDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division } }, response()));
        strict_1.default.deepEqual(payload.data, { id: UUID.division, name: 'Media Komunikasi' });
        strict_1.default.deepEqual(doubles.state.deletes, [UUID.division]);
        strict_1.default.equal(doubles.state.audits[0].action, 'DIVISION_DELETED');
    }
    // --- Hapus Divisi pada periode tertutup ditolak ------------------------
    {
        const doubles = makeDoubles({
            lifecycleStatus: 'CLOSED',
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.deleteDivision)({ cmsSession: secretaryUmum, params: { id: UUID.division } }, response()), /hanya-baca/);
            strict_1.default.equal(doubles.state.deletes.length, 0);
        });
    }
    // --- Salin nama: hanya nama, tidak ada akun/anggota/program ------------
    {
        const doubles = makeDoubles({
            sourcePeriodId: UUID.otherPeriod,
            divisions: [
                {
                    id: '88888888-8888-4888-8888-888888888888',
                    name: 'Pendidikan',
                    nameKey: 'pendidikan',
                    commissariatId: UUID.kom,
                    periodId: UUID.otherPeriod,
                },
                {
                    id: '99999999-9999-4999-8999-999999999999',
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.otherPeriod,
                },
            ],
        });
        const payload = await withDoubles(doubles, () => (0, master_controller_1.copyDivisions)({
            cmsSession: secretaryUmum,
            params: { id: UUID.period },
            body: { fromPeriodId: UUID.otherPeriod },
        }, response()));
        const data = payload.data;
        strict_1.default.equal(data.created, 2);
        strict_1.default.deepEqual(data.createdNames.sort(), ['Media Komunikasi', 'Pendidikan']);
        strict_1.default.equal(data.targetLabel, '2026/2027');
        strict_1.default.equal(data.sourceLabel, '2025/2026');
        strict_1.default.equal(doubles.state.creates.length, 2);
        for (const created of doubles.state.creates) {
            strict_1.default.deepEqual(Object.keys(created).sort(), ['commissariatId', 'name', 'nameKey', 'periodId'], 'salinan hanya membuat baris Divisi baru: tidak ada akun/membership/program/dokumen/alias');
            strict_1.default.equal(created.commissariatId, UUID.kom);
            strict_1.default.equal(created.periodId, UUID.period, 'identitas baru berada di periode tujuan');
        }
        strict_1.default.equal(doubles.state.audits[0].action, 'PERIOD_DIVISIONS_COPIED');
        strict_1.default.equal(doubles.state.audits[0].metadata.copied, 'NAMES_ONLY');
        // Periode sumber hanya dibaca; satu lock pun hanya untuk periode tujuan.
        strict_1.default.equal(doubles.state.locks, 1);
    }
    // --- Salin: periode sumber dari komisariat lain ditolak ---------------
    {
        const doubles = makeDoubles({
            sourcePeriodId: UUID.otherPeriod,
            sourceCommissariatId: UUID.otherKom,
        });
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.copyDivisions)({
                cmsSession: secretaryUmum,
                params: { id: UUID.period },
                body: { fromPeriodId: UUID.otherPeriod },
            }, response()), /komisariat berbeda/);
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Salin: target di luar periode penugasan tampak "tidak ditemukan" ---
    // Regresi D1: pencarian Periode tujuan pernah memakai filter berbentuk Divisi
    // (`commissariatId` + `periodId`), sehingga kueri Periode ditolak Prisma dan
    // Sekretaris umum selalu gagal 400 saat menyalin Divisi.
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.copyDivisions)({
                cmsSession: secretaryUmum,
                params: { id: UUID.otherPeriod },
                body: { fromPeriodId: UUID.otherPeriod },
            }, response()), /tidak ditemukan/);
            strict_1.default.equal(doubles.state.creates.length, 0);
            strict_1.default.equal(doubles.state.locks, 0, 'permintaan di luar penugasan tidak boleh menahan lock Periode');
        });
    }
    // --- Salin: periode sumber sama dengan tujuan ditolak ------------------
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.copyDivisions)({
                cmsSession: secretaryUmum,
                params: { id: UUID.period },
                body: { fromPeriodId: UUID.period },
            }, response()), /sama; salin Divisi hanya masuk akal dari periode lain/);
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Salin ke periode di luar penugasan tampak "tidak ditemukan" --------
    {
        const doubles = makeDoubles({ sourcePeriodId: UUID.otherPeriod });
        await withDoubles(doubles, async () => {
            // Periode tujuan milik periode lain pada Komisariat yang sama; penugasan
            // akun adalah periode ini, jadi targetnya tampak tidak ada.
            await strict_1.default.rejects(() => (0, master_controller_1.copyDivisions)({
                cmsSession: secretaryUmum,
                params: { id: UUID.otherPeriod },
                body: { fromPeriodId: UUID.period },
            }, response()), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'NOT_FOUND');
                strict_1.default.equal(apiError.status, 404);
                return true;
            });
            strict_1.default.equal(doubles.state.locks, 0);
            strict_1.default.equal(doubles.state.creates.length, 0);
        });
    }
    // --- Setup: Sekretaris umum mengirim scope lain ditolak ---------------
    {
        // Permintaan scope yang menyimpang TIDAK pernah diabaikan diam-diam: ia
        // ditolak, sehingga client tidak bisa "menebak" scope yang bukan miliknya.
        await withReadDoubles({ divisions: [] }, async () => {
            await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: secretaryUmum, query: { periodId: UUID.otherPeriod } }, response()), /di luar penugasan akun ini/);
            await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: secretaryUmum, query: { commissariatId: UUID.otherKom } }, response()), /di luar penugasan akun ini/);
        });
    }
    // --- Setup/kesiapan: sekretaris umum membaca penugasannya sendiri -------
    {
        await withReadDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: null,
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            copySources: [
                { id: UUID.otherPeriod, label: '2025/2026', lifecycleStatus: 'CLOSED', divisions: 2 },
                { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', label: '2024/2025', lifecycleStatus: 'CLOSED', divisions: 0 },
            ],
            sourceDivisions: [
                { id: 'source-1', name: 'Pendidikan', periodId: UUID.otherPeriod },
                { id: 'source-2', name: 'Media Komunikasi', periodId: UUID.otherPeriod },
            ],
            profiles: ['2026-2027'],
        }, async () => {
            const payload = await (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: secretaryUmum, query: {} }, response());
            const data = payload.data;
            strict_1.default.equal(data.context.period.id, UUID.period, 'tanpa periodId dari client, penugasan akun yang dipakai');
            strict_1.default.equal(data.context.commissariat.id, UUID.kom);
            strict_1.default.equal(data.context.canManageDivisions, true);
            strict_1.default.equal(data.context.writeBlockedReason, null);
            strict_1.default.equal(data.divisions.length, 1);
            strict_1.default.equal(data.divisions[0].effectiveNameKey, 'media komunikasi', 'baris warisan tetap punya kunci efektif untuk perbandingan');
            // Empat fakta terpisah, tidak ada yang diturunkan dari yang lain.
            strict_1.default.equal(data.readiness.lifecycle.status, 'OPEN');
            strict_1.default.equal(data.readiness.divisions.count, 1);
            strict_1.default.equal(data.readiness.divisions.nameKeyComplete, false, 'backfill yang belum jalan terlihat pada kesiapan, bukan disembunyikan');
            strict_1.default.equal(data.readiness.divisions.nameKeyMissing, 1);
            strict_1.default.equal(data.readiness.accounts.unavailable, false);
            strict_1.default.equal(data.readiness.accounts.approvedDivisions, 0, 'jumlah Divisi tidak pernah disimpulkan sebagai akun disetujui');
            strict_1.default.equal(data.readiness.content.publishedAwardee, 0);
            strict_1.default.equal(data.readiness.content.profil.available, true, 'Profil terpisah: kontennya ada walau belum ada Awardee terbit');
            strict_1.default.equal(data.readiness.content.profil.labelScoped, true);
            strict_1.default.equal(data.readiness.content.profil.periodSlug, '2026-2027');
            // Sumber salin: hanya periode lain di Komisariat yang sama.
            strict_1.default.deepEqual(data.copySources.map((source) => source.id), [UUID.otherPeriod, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], 'periode tujuan tidak pernah menjadi sumber salin');
            strict_1.default.equal(data.sourceDivisions[UUID.otherPeriod].length, 2);
        });
    }
    // --- Setup: pembacaan akun yang gagal bukan angka nol -------------------
    {
        await withReadDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            failAccounts: true,
        }, async () => {
            const payload = await (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: secretaryUmum, query: {} }, response());
            const accounts = payload.data.readiness.accounts;
            strict_1.default.equal(accounts.unavailable, true, 'gagal baca ditandai tidak tersedia');
            strict_1.default.equal(accounts.approvedDivisions, null, 'gagal baca bukan nol');
            strict_1.default.equal(accounts.activeAccounts, null);
        });
    }
    // --- Setup: Admin Global memilih scope lintas komisariat ---------------
    {
        await withReadDoubles({
            divisions: [
                {
                    id: UUID.division,
                    name: 'Media Komunikasi',
                    nameKey: 'media komunikasi',
                    commissariatId: UUID.kom,
                    periodId: UUID.period,
                },
            ],
            accounts: [{ divisionId: UUID.division, cmsAccountId: 'account-div-1' }],
            usage: { membership: 7, programKerja: 2 },
            awardee: 7,
            programs: 2,
            profiles: ['2026-2027'],
        }, async () => {
            const payload = await (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: admin, query: { periodId: UUID.period } }, response());
            const data = payload.data;
            strict_1.default.equal(data.context.role, 'ADMIN_GLOBAL');
            strict_1.default.equal(data.context.canManageDivisions, true);
            strict_1.default.equal(data.context.period.id, UUID.period);
            strict_1.default.equal(data.divisions[0].account.activeAccounts, 1, 'akun aktif dihitung per Divisi, bukan disimpulkan dari jumlah Divisi');
            strict_1.default.equal(data.divisions[0].referenceCount, 9);
            strict_1.default.equal(data.readiness.accounts.approvedDivisions, 1);
            strict_1.default.equal(data.readiness.accounts.activeAccounts, 1);
            strict_1.default.equal(data.readiness.content.publishedAwardee, 7);
            strict_1.default.equal(data.readiness.content.publishedPrograms, 2);
        });
    }
    // --- Setup: Admin Global menyebut Komisariat yang tidak cocok ----------
    {
        // `period.findUnique` pada jalur Admin mengembalikan Komisariat pemilik
        // Periode; komisariatId yang menyimpang harus ditolak, bukan dipaksakan.
        const original = prisma_1.prisma.period.findUnique;
        prisma_1.prisma.period.findUnique = async () => ({
            id: UUID.period,
            commissariatId: UUID.kom,
        });
        try {
            await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: admin, query: { periodId: UUID.period, commissariatId: UUID.otherKom } }, response()), /bukan milik Komisariat yang dipilih/);
        }
        finally {
            prisma_1.prisma.period.findUnique = original;
        }
    }
    // --- Setup: Admin Global menyebut scope yang tidak nyata ---------------
    {
        const original = prisma_1.prisma.period.findUnique;
        prisma_1.prisma.period.findUnique = async () => null;
        try {
            await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: admin, query: { periodId: UUID.otherPeriod } }, response()), /Periode tidak ditemukan/);
        }
        finally {
            prisma_1.prisma.period.findUnique = original;
        }
    }
    // --- Setup: Admin Global wajib menyebut scope --------------------------
    {
        await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: admin, query: {} }, response()), /Pilih Periode yang akan diperiksa/);
    }
    // --- Setup: Sekretaris divisi ditolak ----------------------------------
    {
        await strict_1.default.rejects(() => (0, master_controller_1.getDivisionSetupPayload)({ cmsSession: secretaryDivisi, query: { periodId: UUID.period } }, response()), /Sekretaris divisi tidak memiliki wewenang master/);
    }
    // --- Bentuk request invalid ditolak di transport ------------------------
    {
        const doubles = makeDoubles({});
        await withDoubles(doubles, async () => {
            // Nama kosong setelah trim ditolak skema transport; pesan yang ramah
            // tetap menempel pada field `name` supaya ringkasan dapat menautkannya.
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: '   ', commissariatId: UUID.kom, periodId: UUID.period } }, response()), (error) => {
                const apiError = error;
                strict_1.default.equal(apiError.code, 'VALIDATION_ERROR');
                strict_1.default.equal(apiError.status, 400);
                strict_1.default.match(String(apiError.message), /wajib valid/);
                strict_1.default.deepEqual(apiError.fields?.name, ['Nama Divisi wajib diisi.']);
                return true;
            });
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({ cmsSession: secretaryUmum, body: { name: 'Media', commissariatId: 'bukan-uuid', periodId: UUID.period } }, response()), /wajib valid/);
            // Nama yang lolos skema tetapi melampaui lebar kolom ditolak di aplikasi.
            await strict_1.default.rejects(() => (0, master_controller_1.createDivision)({
                cmsSession: secretaryUmum,
                body: { name: 'x'.repeat(200), commissariatId: UUID.kom, periodId: UUID.period },
            }, response()), /maksimal 191 karakter/);
            await strict_1.default.rejects(() => (0, master_controller_1.copyDivisions)({ cmsSession: secretaryUmum, params: { id: UUID.period }, body: { fromPeriodId: 'nope' } }, response()), /fromPeriodId/);
            await strict_1.default.rejects(() => (0, master_controller_1.renameDivision)({ cmsSession: secretaryUmum, params: { id: 'nope' }, body: { name: 'Media' } }, response()), /ID Divisi tidak valid/);
            strict_1.default.equal(doubles.state.creates.length, 0);
            strict_1.default.equal(doubles.state.locks, 0);
        });
    }
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
