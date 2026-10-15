"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const membership_change_service_1 = require("../services/membership-change.service");
/*
 * Uji seam aplikasi Awardee dengan ganda persistensi terisolasi (T07 / #121).
 *
 * Fokusnya adalah keputusan yang secara langsung menopang acceptance criteria:
 * baris TERBIT tidak pernah kembali ke DRAFT karena draft, keputusan reviewer
 * atomik, penolakan tidak menyentuh baris live, scope penulisan hanya untuk
 * Sekretaris umum pada periode penugasan yang terbuka, dan pratinjau tidak
 * pernah membocorkan draft Komisariat lain.
 *
 * TIDAK ada koneksi MySQL di sini. Uji ini tidak membuktikan konkurensi
 * database nyata; itu tugas uji DB terisolasi pada verifikasi akhir.
 */
const PERIOD_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_PERIOD_ID = '22222222-2222-4222-8222-222222222222';
const MEMBERSHIP_ID = '33333333-3333-4333-8333-333333333333';
const CHANGE_ID = '44444444-4444-4444-8444-444444444444';
const COMMISSARIAT_ID = 'kom-1';
const DIVISION_ID = '55555555-5555-4555-8555-555555555555';
const secretarySession = (role = 'SEKRETARIS_UMUM', periodId = PERIOD_ID) => ({
    cmsAccountId: 'account-1',
    cmsAccount: {
        id: 'account-1',
        role,
        assignments: [
            {
                commissariatId: COMMISSARIAT_ID,
                periodId,
                divisionId: DIVISION_ID,
            },
        ],
    },
});
const makeLive = (overrides = {}) => ({
    id: MEMBERSHIP_ID,
    commissariatId: COMMISSARIAT_ID,
    periodId: PERIOD_ID,
    divisionId: DIVISION_ID,
    name: 'Andi Pratama',
    position: 'Staff Divisi',
    studyProgram: 'Teknik Informatika',
    publicationStatus: client_1.PublicationStatus.PUBLISHED,
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    contentVersion: 2,
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
    ...overrides,
});
const makeChange = (overrides = {}) => ({
    id: CHANGE_ID,
    membershipId: MEMBERSHIP_ID,
    kind: client_1.MembershipChangeKind.UPDATE,
    source: client_1.MembershipChangeSource.MANUAL,
    status: client_1.MembershipChangeStatus.SUBMITTED,
    sourceImportRowId: null,
    activeMembershipKey: MEMBERSHIP_ID,
    requestKey: null,
    authorAccountId: 'account-1',
    reviewerAccountId: null,
    baselineContentVersion: 2,
    baselineSnapshot: {
        schemaVersion: 1,
        membershipId: MEMBERSHIP_ID,
        commissariatId: COMMISSARIAT_ID,
        periodId: PERIOD_ID,
        divisionId: DIVISION_ID,
        name: 'Andi Pratama',
        position: 'Staff Divisi',
        studyProgram: 'Teknik Informatika',
        publicationStatus: client_1.PublicationStatus.PUBLISHED,
        membershipStatus: client_1.MembershipStatus.ACTIVE,
        contentVersion: 2,
        updatedAt: '2026-03-01T00:00:00.000Z',
    },
    editVersion: 3,
    name: 'Andi Pratama, S.Kom.',
    position: 'Kepala Divisi',
    studyProgram: 'Teknik Informatika',
    divisionId: DIVISION_ID,
    rejectionReason: null,
    cancellationReason: null,
    submittedAt: new Date('2026-04-01T00:00:00.000Z'),
    reviewedAt: null,
    appliedAt: null,
    cancelledAt: null,
    supersedesId: null,
    supersededAt: null,
    createdAt: new Date('2026-03-20T00:00:00.000Z'),
    updatedAt: new Date('2026-04-01T00:00:00.000Z'),
    ...overrides,
});
/**
 * Ganda persistensi.
 *
 * `applyWhere` meniru semantik conditional update MySQL: klaim hanya menang
 * bila seluruh predikat masih cocok, sehingga klik ganda dan reviewer kedua
 * menghasilkan count 0.
 */
const harness = (options) => {
    const membership = options.membership ?? makeLive();
    const change = options.change === undefined ? makeChange() : options.change;
    const rows = { membership, change };
    const audits = [];
    let membershipWrites = 0;
    let changeWrites = 0;
    /** Lifecycle dapat diubah di tengah uji (mis. menutup periode). */
    const state = { lifecycleStatus: options.lifecycle ?? 'OPEN' };
    /**
     * Tiru semantik `where` Prisma untuk kolom yang dipakai service.
     *
     * Predikat `null` HARUS dibandingkan secara ketat: baris yang sudah dibatalkan
     * (`cancelledAt` terisi) tidak boleh cocok dengan `cancelledAt: null`,
     * sebaliknya baris bersih tidak boleh cocok dengan tanggal tertentu.
     */
    const matchesChange = (row, where) => {
        if (where.id !== undefined && where.id !== row.id)
            return false;
        if (where.membershipId !== undefined &&
            where.membershipId !== row.membershipId)
            return false;
        if (where.status !== undefined) {
            const expected = where.status;
            if (Array.isArray(expected.in)) {
                if (!expected.in.includes(row.status))
                    return false;
            }
            else if (row.status !== where.status)
                return false;
        }
        if (where.editVersion !== undefined && where.editVersion !== row.editVersion)
            return false;
        if (where.cancelledAt !== undefined && row.cancelledAt !== where.cancelledAt)
            return false;
        if (where.supersededAt !== undefined &&
            row.supersededAt !== where.supersededAt)
            return false;
        if (where.activeMembershipKey !== undefined) {
            const expected = where.activeMembershipKey;
            if (expected?.not === null) {
                if (row.activeMembershipKey === null)
                    return false;
            }
            else if (row.activeMembershipKey !== where.activeMembershipKey)
                return false;
        }
        return true;
    };
    const tx = {
        /*
         * Satu `$queryRaw` melayani dua lock yang berbeda: `Period ... FOR UPDATE`
         * oleh guard lifecycle, dan `Membership ... FOR UPDATE` saat memuat baris
         * induk usulan. SQL-nya dibedakan di sini supaya lock Membership tidak
         * "mengembalikan" baris Periode — kalau tertukar, guard membandingkan
         * `periodId` Membership terhadap id Periode dan menolak dengan 403
         * "di luar periode penugasan" padahal scope-nya benar.
         */
        $queryRaw: async (strings) => {
            const sql = Array.isArray(strings) ? strings.join('?') : String(strings);
            if (sql.includes('FROM Membership'))
                return [{ ...rows.membership }];
            return [
                {
                    id: PERIOD_ID,
                    label: '2025/2026',
                    commissariatId: COMMISSARIAT_ID,
                    lifecycleStatus: state.lifecycleStatus,
                },
            ];
        },
        membership: {
            findUnique: async () => ({ ...rows.membership }),
            findUniqueOrThrow: async () => ({ ...rows.membership }),
            findMany: async () => [{ ...rows.membership }],
            count: async () => 0,
            create: async ({ data }) => {
                membershipWrites += 1;
                Object.assign(rows.membership, data);
                return { ...rows.membership };
            },
            update: async ({ data }) => {
                membershipWrites += 1;
                Object.assign(rows.membership, data);
                return { ...rows.membership };
            },
            updateMany: async ({ where, data, }) => {
                if (where.id !== undefined &&
                    where.id !== rows.membership.id)
                    return { count: 0 };
                if (where.contentVersion !== undefined &&
                    where.contentVersion !== rows.membership.contentVersion)
                    return { count: 0 };
                membershipWrites += 1;
                for (const [key, value] of Object.entries(data)) {
                    if (value &&
                        typeof value === 'object' &&
                        'increment' in value) {
                        const current = rows.membership[key];
                        rows.membership[key] =
                            current + value.increment;
                    }
                    else {
                        rows.membership[key] = value;
                    }
                }
                return { count: 1 };
            },
        },
        membershipChange: {
            findUnique: async ({ where }) => {
                if (!rows.change)
                    return null;
                if (where.id && where.id !== rows.change.id)
                    return null;
                return { ...rows.change };
            },
            findUniqueOrThrow: async () => {
                if (!rows.change)
                    throw new Error('change missing');
                return { ...rows.change };
            },
            findFirst: async ({ where, }) => {
                if (!rows.change)
                    return null;
                return matchesChange(rows.change, where) ? { ...rows.change } : null;
            },
            /*
             * `findMany` dipakai dua cara: daftar usulan biasa, dan inventaris
             * penutupan yang memilih relasi `membership { publicationStatus, name }`.
             * Relasi itu harus ikut dikembalikan, kalau tidak inventaris membaca
             * `undefined.publicationStatus` dan gagal dengan TypeError alih-alih
             * melaporkan hitungan yang benar.
             */
            findMany: async (args) => rows.change
                ? [
                    args?.select && 'membership' in args.select
                        ? {
                            ...rows.change,
                            membership: {
                                publicationStatus: rows.membership.publicationStatus,
                                name: rows.membership.name,
                            },
                        }
                        : { ...rows.change },
                ]
                : [],
            count: async () => (rows.change ? 1 : 0),
            create: async ({ data }) => {
                changeWrites += 1;
                rows.change = {
                    ...makeChange(),
                    ...data,
                    id: data.id ?? CHANGE_ID,
                };
                return { ...rows.change };
            },
            updateMany: async ({ where, data, }) => {
                if (!rows.change || !matchesChange(rows.change, where))
                    return { count: 0 };
                changeWrites += 1;
                for (const [key, value] of Object.entries(data)) {
                    if (value &&
                        typeof value === 'object' &&
                        'increment' in value) {
                        const current = rows.change[key];
                        rows.change[key] =
                            current + value.increment;
                    }
                    else {
                        rows.change[key] = value;
                    }
                }
                return { count: 1 };
            },
        },
        division: {
            findFirst: async () => ({ id: DIVISION_ID, name: 'Media Komunikasi' }),
            findMany: async () => [{ id: DIVISION_ID, name: 'Media Komunikasi' }],
        },
        period: {
            findUnique: async () => ({
                id: PERIOD_ID,
                label: '2025/2026',
                lifecycleStatus: state.lifecycleStatus,
            }),
            findMany: async () => [
                {
                    id: PERIOD_ID,
                    label: '2025/2026',
                    lifecycleStatus: state.lifecycleStatus,
                },
            ],
        },
        commissariat: {
            findUnique: async () => ({ id: COMMISSARIAT_ID, name: 'UPN Veteran Jatim' }),
        },
        auditEvent: {
            create: async ({ data }) => {
                audits.push(data);
                return data;
            },
            createMany: async () => ({ count: 0 }),
        },
    };
    return {
        tx,
        rows,
        audits,
        /** Ubah lifecycle di tengah uji untuk meniru penutupan periode. */
        setLifecycle: (value) => {
            state.lifecycleStatus = value;
        },
        get lifecycleStatus() {
            return state.lifecycleStatus;
        },
        get membershipWrites() {
            return membershipWrites;
        },
        get changeWrites() {
            return changeWrites;
        },
    };
};
const responses = () => ({
    locals: { requestId: 'test' },
    setHeader: () => undefined,
    json: (value) => value,
});
void responses;
/**
 * Ambil delegate Prisma dengan pesan yang jelas bila belum ter-generate.
 *
 * Model `MembershipChange` dan kolom `Membership.contentVersion` ada di
 * `schema.prisma` tetapi belum tentu ada di klien yang ter-generate. Tanpa
 * penjaga ini, kegagalannya muncul sebagai `TypeError` di dalam penyiapan uji
 * dan menyamarkan sebab sebenarnya.
 */
const delegate = (model) => {
    const value = prisma_1.prisma[model];
    if (!value)
        throw new Error(`Prisma delegate "${model}" belum tersedia. Jalankan \`npx prisma generate\` sebelum uji T07.`);
    return value;
};
/** Jalankan `body` dengan `prisma.$transaction` dan pembacaan diganti ganda. */
const withHarness = async (built, body, options = {}) => {
    const membershipDelegate = delegate('membership');
    const changeDelegate = delegate('membershipChange');
    const periodDelegate = delegate('period');
    const divisionDelegate = delegate('division');
    const commissariatDelegate = delegate('commissariat');
    const original = {
        transaction: prisma_1.prisma.$transaction,
        membershipFindUnique: membershipDelegate.findUnique,
        membershipFindMany: membershipDelegate.findMany,
        changeFindMany: changeDelegate.findMany,
        changeFindUnique: changeDelegate.findUnique,
        changeCount: changeDelegate.count,
        divisionFindMany: divisionDelegate.findMany,
        periodFindUnique: periodDelegate.findUnique,
        periodFindMany: periodDelegate.findMany,
        commissariatFindMany: commissariatDelegate.findMany,
    };
    const liveRow = options.prismaMembership ?? built.rows.membership;
    const changeRow = options.prismaChange === undefined ? built.rows.change : options.prismaChange;
    prisma_1.prisma.$transaction = async (callback) => callback(built.tx);
    membershipDelegate.findUnique = async () => ({
        ...liveRow,
        division: { name: 'Media Komunikasi' },
    });
    membershipDelegate.findMany = async () => [
        {
            ...liveRow,
            division: { name: 'Media Komunikasi' },
            period: { label: '2025/2026', lifecycleStatus: built.lifecycleStatus },
            commissariat: { name: 'UPN Veteran Jatim' },
            changes: changeRow ? [{ ...changeRow }] : [],
        },
    ];
    /*
     * Relasi `membership` disertakan LENGKAP seperti baris live: review queue
     * memakainya untuk `detectBaselineDrift` (versi konten + snapshot field) dan
     * provider inventaris membacanya untuk memutuskan apakah usulan ini sudah
     * terwakili hitungan Membership biasa atau belum.
     */
    const nestedMembership = () => ({
        ...liveRow,
        commissariatName: 'UPN Veteran Jatim',
        periodLabel: '2025/2026',
        periodLifecycleStatus: built.lifecycleStatus,
        divisionName: liveRow.divisionId ? 'Media Komunikasi' : null,
    });
    changeDelegate.findMany = async () => changeRow
        ? [
            {
                ...changeRow,
                membership: nestedMembership(),
                division: changeRow.divisionId
                    ? { name: 'Media Komunikasi' }
                    : null,
            },
        ]
        : [];
    changeDelegate.findUnique = async () => changeRow ? { ...changeRow } : null;
    changeDelegate.count = async () => (changeRow ? 1 : 0);
    changeDelegate.findFirst = async () => changeRow
        ? {
            ...changeRow,
            membership: { publicationStatus: liveRow.publicationStatus },
        }
        : null;
    divisionDelegate.findMany = async () => [
        { id: DIVISION_ID, name: 'Media Komunikasi' },
    ];
    /*
     * `findUnique` sadar-ID: permintaan untuk periode lain harus mengembalikan
     * periode ITU (atau null), bukan selalu periode penugasan. Ganda yang selalu
     * mengembalikan periode penugasan membuat konteks histori tampak seperti
     * penugasan, sehingga uji "histori tidak dapat ditulisi" lulus/ gagal karena
     * kebetulan, bukan karena kebijakan.
     */
    periodDelegate.findUnique = async ({ where } = {}) => {
        const id = where?.id;
        if (id && id !== PERIOD_ID && id !== OTHER_PERIOD_ID)
            return null;
        const isOther = id === OTHER_PERIOD_ID;
        return {
            id: isOther ? OTHER_PERIOD_ID : PERIOD_ID,
            label: isOther ? '2024/2025' : '2025/2026',
            lifecycleStatus: built.lifecycleStatus,
            commissariatId: options.periodCommissariatId ?? COMMISSARIAT_ID,
            commissariat: { id: COMMISSARIAT_ID, name: 'UPN Veteran Jatim' },
        };
    };
    periodDelegate.findMany = async () => [
        {
            id: PERIOD_ID,
            label: '2025/2026',
            lifecycleStatus: built.lifecycleStatus,
            commissariatId: COMMISSARIAT_ID,
            commissariatName: 'UPN Veteran Jatim',
            divisionCount: 1,
            commissariat: { name: 'UPN Veteran Jatim' },
            _count: { divisions: 1 },
        },
    ];
    prisma_1.prisma.commissariat.findMany = async () => [
        { id: COMMISSARIAT_ID, name: 'UPN Veteran Jatim' },
    ];
    try {
        return await body();
    }
    finally {
        prisma_1.prisma.$transaction =
            original.transaction;
        membershipDelegate.findUnique = original.membershipFindUnique;
        membershipDelegate.findMany = original.membershipFindMany;
        changeDelegate.findMany = original.changeFindMany;
        changeDelegate.findUnique = original.changeFindUnique;
        changeDelegate.count = original.changeCount;
        divisionDelegate.findMany = original.divisionFindMany;
        periodDelegate.findUnique = original.periodFindUnique;
        periodDelegate.findMany = original.periodFindMany;
        commissariatDelegate.findMany = original.commissariatFindMany;
    }
};
/**
 * Harness dengan lifecycle awal tertentu.
 *
 * `harness({ lifecycle: 'CLOSED' })` lebih ringkas daripada memutasi state
 * setelah pembuatan, dan lifecycle tetap dapat diubah di tengah uji lewat
 * `setLifecycle` untuk meniru periode yang ditutup saat formulir terbuka.
 */
const build = (lifecycle = 'OPEN', more = {}) => harness({ lifecycle, ...more });
const main = async () => {
    /* ---------------------------------------------------------------- *
     * 1. Menyimpan usulan atas entri TERBIT tidak pernah men-DRAFT-kan
     * ---------------------------------------------------------------- */
    {
        /*
         * `change: null` menandai Membership yang BELUM punya usulan: uji ini
         * memang tentang membuat usulan baru. Default harness (usulan SUBMITTED
         * yang sudah ada) akan ditolak lebih dulu oleh aturan "satu usulan aktif",
         * sehingga yang teruji justru aturan lain.
         */
        const built = build('OPEN', { change: null });
        const saved = await withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(secretarySession(), {
            membershipId: MEMBERSHIP_ID,
            fields: {
                name: 'Andi Pratama, S.Kom.',
                position: 'Kepala Divisi',
                studyProgram: 'Teknik Informatika',
                divisionId: DIVISION_ID,
            },
            baselineContentVersion: 2,
        }));
        strict_1.default.equal(saved.status, client_1.MembershipChangeStatus.DRAFT);
        strict_1.default.equal(saved.membershipId, MEMBERSHIP_ID);
        strict_1.default.equal(built.rows.membership.publicationStatus, client_1.PublicationStatus.PUBLISHED, 'baris terbit TIDAK PERNAH berubah status publikasinya karena draft');
        strict_1.default.equal(built.rows.membership.contentVersion, 2, 'menyimpan draft tidak menaikkan versi konten terbit');
        strict_1.default.equal(built.rows.membership.name, 'Andi Pratama', 'field live tidak tersentuh oleh usulan');
        strict_1.default.equal(built.rows.change?.activeMembershipKey, MEMBERSHIP_ID);
        strict_1.default.equal(built.audits.length, 1);
        strict_1.default.equal(built.audits[0].entity, 'MEMBERSHIP_CHANGE');
    }
    /* ---------------------------------------------------------------- *
     * 2. Baseline usang ditolak, bukan ditimpa
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN', { membership: makeLive({ contentVersion: 5 }) });
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(secretarySession(), {
            membershipId: MEMBERSHIP_ID,
            fields: { name: 'X', position: 'Y', studyProgram: 'Z' },
            baselineContentVersion: 2,
        })), /sudah berubah/);
        strict_1.default.equal(built.membershipWrites, 0, 'tidak ada penulisan baris live');
    }
    /* ---------------------------------------------------------------- *
     * 3. Satu usulan aktif per Membership
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(secretarySession(), {
            membershipId: MEMBERSHIP_ID,
            fields: { name: 'X', position: 'Y', studyProgram: 'Z' },
            baselineContentVersion: 2,
        })), /usulan aktif/);
        strict_1.default.equal(built.changeWrites, 0);
    }
    /* ---------------------------------------------------------------- *
     * 4. Hanya Sekretaris umum; Admin dan Sekretaris divisi ditolak
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        for (const role of ['SEKRETARIS_DIVISI', 'ADMIN_GLOBAL']) {
            await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(secretarySession(role), {
                membershipId: MEMBERSHIP_ID,
                fields: { name: 'X', position: 'Y', studyProgram: 'Z' },
            })), /Sekretaris umum/);
        }
        strict_1.default.equal(built.membershipWrites, 0);
        strict_1.default.equal(built.changeWrites, 0);
    }
    /* ---------------------------------------------------------------- *
     * 5. Periode tertutup menolak SEMUA mutasi sekretaris
     * ---------------------------------------------------------------- */
    {
        const built = build('CLOSED');
        const session = secretarySession();
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(session, {
            membershipId: MEMBERSHIP_ID,
            fields: { name: 'X', position: 'Y', studyProgram: 'Z' },
        })), /hanya-baca/);
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.submitMembershipChange)(session, {
            changeId: CHANGE_ID,
            expectedEditVersion: 3,
        })), /hanya-baca/);
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.cancelMembershipChange)(session, {
            changeId: CHANGE_ID,
            reason: 'berhenti',
        })), /hanya-baca/);
        strict_1.default.equal(built.membershipWrites, 0, 'formulir yang sudah terbuka tetap tidak dapat menulis setelah periode ditutup');
        strict_1.default.equal(built.changeWrites, 0);
        /*
         * Admin global juga ditolak oleh lifecycle yang sama untuk review BIASA.
         * Menyetujui pengajuan yang menggantung setelah periode ditutup adalah
         * koreksi periode tertutup (T14), yang merupakan tindakan beralasan
         * terpisah dan tidak boleh terjadi lewat jalur review ini. Ini juga alasan
         * jaminan "penutupan memblokir setiap jalur tulis sekretaris" berlaku
         * untuk keputusan reviewer, bukan hanya untuk penulis.
         */
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.approveMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
        })), /hanya-baca/);
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.rejectMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
            reason: 'Ditolak setelah penutupan.',
        })), /hanya-baca/);
        strict_1.default.equal(built.membershipWrites, 0, 'keputusan reviewer pada periode tertutup tidak boleh mempromosikan apa pun');
        strict_1.default.equal(built.changeWrites, 0);
    }
    /* ---------------------------------------------------------------- *
     * 6. Pengajuan memerlukan versi & field lengkap
     * ---------------------------------------------------------------- */
    {
        /*
         * Pengajuan hanya sah dari usulan berstatus DRAFT; harness default memakai
         * usulan SUBMITTED (untuk menguji aturan "satu usulan aktif"), jadi di sini
         * statusnya dibuat eksplisit agar yang diuji adalah jalur pengajuan.
         */
        const built = build('OPEN', {
            change: makeChange({ status: client_1.MembershipChangeStatus.DRAFT }),
        });
        const session = secretarySession();
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.submitMembershipChange)(session, { changeId: CHANGE_ID })), /expectedEditVersion/);
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.submitMembershipChange)(session, {
            changeId: CHANGE_ID,
            expectedEditVersion: 99,
        })), /sudah berubah/);
        const submitted = await withHarness(built, () => (0, membership_change_service_1.submitMembershipChange)(session, {
            changeId: CHANGE_ID,
            expectedEditVersion: 3,
        }));
        strict_1.default.equal(submitted.status, client_1.MembershipChangeStatus.SUBMITTED);
        strict_1.default.equal(built.rows.membership.publicationStatus, client_1.PublicationStatus.PUBLISHED, 'mengajukan tidak menerbitkan');
    }
    /* ---------------------------------------------------------------- *
     * 7. Persetujuan mempromosikan sekaligus, sekali saja
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const approved = await withHarness(built, () => (0, membership_change_service_1.approveMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
            expectedEditVersion: 3,
        }));
        strict_1.default.equal(approved.change.status, client_1.MembershipChangeStatus.APPROVED);
        strict_1.default.equal(approved.change.activeMembershipKey, null);
        strict_1.default.equal(built.rows.membership.publicationStatus, client_1.PublicationStatus.PUBLISHED);
        strict_1.default.equal(built.rows.membership.name, 'Andi Pratama, S.Kom.');
        strict_1.default.equal(built.rows.membership.position, 'Kepala Divisi');
        strict_1.default.equal(built.rows.membership.contentVersion, 3, 'penerbitan menaikkan contentVersion sebagai jam usang');
        // Klik kedua: usulan sudah terminal, jadi 409 bukan penerbitan kedua.
        const writesAfterFirst = built.membershipWrites;
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.approveMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
            expectedEditVersion: 3,
        })), /tidak dapat disetujui|sudah berubah/);
        strict_1.default.equal(built.membershipWrites, writesAfterFirst, 'klik ganda tidak boleh mempromosikan dua kali');
    }
    /* ---------------------------------------------------------------- *
     * 8. Baseline usang di meja reviewer: 409, tanpa promosi
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN', {
            membership: makeLive({ contentVersion: 9 }),
        });
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.approveMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
        })), /sudah berubah/);
        strict_1.default.equal(built.membershipWrites, 0, 'persetujuan yang usang tidak boleh menulis apa pun');
        strict_1.default.equal(built.rows.change?.status, client_1.MembershipChangeStatus.SUBMITTED);
    }
    /* ---------------------------------------------------------------- *
     * 9. Penolakan TIDAK PERNAH menyentuh baris live
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const liveBefore = JSON.stringify(built.rows.membership);
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.rejectMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
            reason: '   ',
        })), /wajib diisi/);
        const rejected = await withHarness(built, () => (0, membership_change_service_1.rejectMembershipChange)(secretarySession('ADMIN_GLOBAL'), {
            changeId: CHANGE_ID,
            reason: 'Prodi salah tulis.',
        }));
        strict_1.default.equal(rejected.change.status, client_1.MembershipChangeStatus.REJECTED);
        strict_1.default.equal(rejected.change.rejectionReason, 'Prodi salah tulis.');
        strict_1.default.equal(JSON.stringify(built.rows.membership), liveBefore, 'penolakan tidak mengubah, menghapus, atau men-DRAFT-kan entri terbit');
        strict_1.default.equal(built.rows.change?.activeMembershipKey, MEMBERSHIP_ID, 'usulan yang ditolak tetap memegang klaim sampai diperbaiki/dibatalkan');
    }
    /* ---------------------------------------------------------------- *
     * 10. Pembatalan melepas klaim tanpa menyentuh baris live
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN', {
            change: makeChange({ status: client_1.MembershipChangeStatus.DRAFT }),
        });
        const liveBefore = JSON.stringify(built.rows.membership);
        const cancelled = await withHarness(built, () => (0, membership_change_service_1.cancelMembershipChange)(secretarySession(), {
            changeId: CHANGE_ID,
            reason: 'Tidak dilanjutkan.',
        }));
        strict_1.default.equal(cancelled.change.status, client_1.MembershipChangeStatus.CANCELLED);
        strict_1.default.equal(cancelled.change.activeMembershipKey, null);
        strict_1.default.equal(JSON.stringify(built.rows.membership), liveBefore);
        // Usulan SUBMITTED tidak dapat dibatalkan diam-diam oleh pengaju.
        const submitted = build('OPEN');
        await strict_1.default.rejects(() => withHarness(submitted, () => (0, membership_change_service_1.cancelMembershipChange)(secretarySession(), {
            changeId: CHANGE_ID,
            reason: 'membatalkan',
        })), /persetujuan atau penolakan/);
    }
    /* ---------------------------------------------------------------- *
     * 11. Usulan milik akun lain pada Komisariat sama
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN', {
            change: makeChange({
                status: client_1.MembershipChangeStatus.DRAFT,
                authorAccountId: 'account-9',
            }),
        });
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.cancelMembershipChange)(secretarySession(), {
            changeId: CHANGE_ID,
            reason: 'mencoba membatalkan milik orang lain',
        })), /akun lain/);
        strict_1.default.equal(built.changeWrites, 0);
    }
    /* ---------------------------------------------------------------- *
     * 12. Daftar: histori Komisariat sendiri, tulis hanya penugasan
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const openList = await withHarness(built, () => (0, membership_change_service_1.listMembershipChangesCms)(secretarySession(), { periodId: PERIOD_ID }));
        strict_1.default.equal(openList.scope.canWrite, true);
        strict_1.default.equal(openList.scope.readOnlyReason, null);
        strict_1.default.equal(openList.items.length, 1);
        strict_1.default.equal(openList.items[0].activeChange?.status, client_1.MembershipChangeStatus.SUBMITTED);
        // Periode histori: terbaca, tidak dapat ditulisi, alasan dijelaskan.
        const historical = await withHarness(built, () => (0, membership_change_service_1.listMembershipChangesCms)(secretarySession(), {
            periodId: OTHER_PERIOD_ID,
        }));
        strict_1.default.equal(historical.scope.canWrite, false);
        strict_1.default.match(String(historical.scope.readOnlyReason), /histori/);
    }
    {
        const built = build('CLOSED');
        const closedList = await withHarness(built, () => (0, membership_change_service_1.listMembershipChangesCms)(secretarySession(), { periodId: PERIOD_ID }));
        strict_1.default.equal(closedList.scope.canWrite, false);
        strict_1.default.match(String(closedList.scope.readOnlyReason), /ditutup/);
        strict_1.default.equal(closedList.items.length, 1, 'periode ditutup tetap dapat dibaca');
    }
    /* ---------------------------------------------------------------- *
     * 13. Antrean review berisi USULAN, bukan baris live
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const queue = await withHarness(built, () => (0, membership_change_service_1.listMembershipChangeReviewQueue)(), {
            prismaMembership: makeLive(),
        });
        strict_1.default.equal(queue.length, 1);
        strict_1.default.equal(queue[0].id, CHANGE_ID);
        strict_1.default.equal(queue[0].membershipId, MEMBERSHIP_ID);
        strict_1.default.equal(queue[0].membership.publicationStatus, client_1.PublicationStatus.PUBLISHED);
        strict_1.default.equal(queue[0].baselineStale, false, 'usulan sehat tidak ditandai usang hanya karena updatedAt bergerak');
    }
    /* ---------------------------------------------------------------- *
     * 14. Pratinjau: scope benar, draft privat tidak bocor
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const preview = await withHarness(built, () => (0, membership_change_service_1.readMembershipDirectoryPreview)(secretarySession(), {
            periodId: PERIOD_ID,
        }));
        strict_1.default.equal(preview.scope.commissariatId, COMMISSARIAT_ID);
        strict_1.default.equal(preview.scope.periodId, PERIOD_ID);
        strict_1.default.equal(preview.rows.length, 1);
        strict_1.default.equal(preview.rows[0].name, 'Andi Pratama, S.Kom.');
        strict_1.default.equal(preview.rows[0].proposed, true);
        strict_1.default.equal(preview.counts.proposedIncluded, 1);
        strict_1.default.equal(preview.selection.policy, 'ALL_OWN_SCOPE_ACTIVE_CHANGES');
        /*
         * Batas lintas-Kom: Periode milik Komisariat LAIN tidak dapat dipratinjau
         * oleh sekretaris umum, walaupun ID-nya diketahui. Jawabannya sama dengan
         * "tidak ada", sehingga keberadaan scope lain tidak bocor.
         */
        const foreign = build('OPEN');
        await strict_1.default.rejects(() => withHarness(foreign, () => (0, membership_change_service_1.readMembershipDirectoryPreview)(secretarySession(), {
            periodId: PERIOD_ID,
        }), { periodCommissariatId: 'kom-lain' }), /tidak ditemukan/);
    }
    /* ---------------------------------------------------------------- *
     * 15. Periode ditutup saat formulir sudah terbuka
     * ---------------------------------------------------------------- */
    {
        const built = build('OPEN');
        const session = secretarySession();
        // Formulir berhasil dimuat saat periode masih terbuka.
        const preview = await withHarness(built, () => (0, membership_change_service_1.readMembershipDirectoryPreview)(session, { periodId: PERIOD_ID }));
        strict_1.default.equal(preview.rows.length, 1);
        // Periode ditutup; mutasi berikutnya ditolak walaupun formulir masih ada.
        built.setLifecycle('CLOSED');
        await strict_1.default.rejects(() => withHarness(built, () => (0, membership_change_service_1.saveMembershipChange)(session, {
            membershipId: MEMBERSHIP_ID,
            fields: { name: 'X', position: 'Y', studyProgram: 'Z' },
        })), /hanya-baca/);
        // Membaca tetap diizinkan setelah penutupan.
        const afterClose = await withHarness(built, () => (0, membership_change_service_1.readMembershipDirectoryPreview)(session, { periodId: PERIOD_ID }));
        strict_1.default.equal(afterClose.rows.length, 1);
    }
    /* ---------------------------------------------------------------- *
     * 16. Inventaris penutupan: hitungan dan rincian dari satu sumber
     * ---------------------------------------------------------------- */
    {
        /*
         * Usulan atas baris TERBIT tidak terwakili oleh hitungan Membership biasa
         * (barisnya sudah PUBLISHED), jadi provider ini yang harus melaporkannya.
         * `periodClosureInventory` menolak provider yang jumlahnya berbeda dari
         * rinciannya, jadi keduanya wajib berasal dari satu pembacaan.
         */
        const built = build('OPEN');
        const items = await (0, membership_change_service_1.membershipChangeClosureInventory)(built.tx, PERIOD_ID);
        strict_1.default.equal(items.length, 1);
        const item = items[0];
        strict_1.default.equal(item.key, 'membershipChanges');
        strict_1.default.equal(item.kind, membership_change_service_1.MEMBERSHIP_CHANGE_WORK_KIND);
        strict_1.default.equal(item.count, 1);
        strict_1.default.equal(item.records.length, item.count, 'jumlah dan rincian harus konsisten atau penutupan akan menolak provider');
        strict_1.default.equal(item.records[0].id, CHANGE_ID);
        strict_1.default.equal(item.records[0].status, client_1.MembershipChangeStatus.SUBMITTED);
        strict_1.default.equal(item.records[0].label, 'Andi Pratama, S.Kom.');
        /*
         * Usulan atas baris yang BELUM terbit tidak dihitung dua kali: baris
         * penampungnya sudah masuk hitungan Membership draft biasa.
         */
        const draftShell = build('OPEN', {
            membership: makeLive({ publicationStatus: client_1.PublicationStatus.DRAFT }),
        });
        const draftItems = await (0, membership_change_service_1.membershipChangeClosureInventory)(draftShell.tx, PERIOD_ID);
        strict_1.default.equal(draftItems[0].count, 0, 'usulan atas baris non-terbit tidak dihitung ganda');
        strict_1.default.equal(draftItems[0].records.length, 0);
    }
    console.log('membership-change-service: ok');
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
