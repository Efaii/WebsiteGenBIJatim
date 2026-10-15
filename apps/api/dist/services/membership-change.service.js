"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMembershipChangeInventoryRegistered = exports.registerMembershipChangeInventory = exports.listActiveMembershipChangesForPeriod = exports.membershipChangeWorkResolver = exports.membershipChangeClosureInventory = exports.MEMBERSHIP_CHANGE_WORK_KIND = exports.cancelMembershipChangesTx = exports.approveMembershipChangesTx = exports.submitMembershipChangesTx = exports.saveMembershipChangeTx = exports.readMembershipDirectoryPreview = exports.cancelMembershipChange = exports.rejectMembershipChange = exports.approveMembershipChange = exports.submitMembershipChange = exports.saveMembershipChange = exports.listMembershipChangeReviewQueue = exports.listMembershipChangeHistory = exports.adminScopeOptions = exports.getMembershipChangeOptions = exports.listMembershipChangesCms = void 0;
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const period_lifecycle_service_1 = require("./period-lifecycle.service");
const membership_change_1 = require("../domain/membership-change");
/*
 * Bentuk baris live yang selalu dibaca bersama usulan. Proyeksi eksplisit
 * (bukan `SELECT *`) supaya payload mentah dan payload Prisma memakai kolom
 * yang sama persis dan baseline tidak pernah memuat data di luar kebutuhan.
 */
const MEMBERSHIP_LIVE_SELECT = client_1.Prisma.validator()({
    id: true,
    commissariatId: true,
    periodId: true,
    divisionId: true,
    name: true,
    position: true,
    studyProgram: true,
    publicationStatus: true,
    membershipStatus: true,
    contentVersion: true,
    updatedAt: true,
});
const CHANGE_SELECT = client_1.Prisma.validator()({
    id: true,
    membershipId: true,
    kind: true,
    source: true,
    status: true,
    sourceImportRowId: true,
    activeMembershipKey: true,
    requestKey: true,
    authorAccountId: true,
    reviewerAccountId: true,
    baselineContentVersion: true,
    baselineSnapshot: true,
    editVersion: true,
    name: true,
    position: true,
    studyProgram: true,
    divisionId: true,
    rejectionReason: true,
    cancellationReason: true,
    submittedAt: true,
    reviewedAt: true,
    appliedAt: true,
    cancelledAt: true,
    supersedesId: true,
    supersededAt: true,
    createdAt: true,
    updatedAt: true,
});
/** Kolom live yang dibaca lewat locking read; HARUS sama dengan select di atas. */
const MEMBERSHIP_LIVE_COLUMNS = 'id, commissariatId, periodId, divisionId, name, position, studyProgram, publicationStatus, membershipStatus, contentVersion, updatedAt';
const scopeOf = (session) => {
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.commissariatId || !assignment.periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'No active CMS assignment.', 403);
    return {
        commissariatId: assignment.commissariatId,
        periodId: assignment.periodId,
    };
};
/** Manual write is reserved to the Sekretaris umum of the assigned scope. */
const assertManualWriter = (session) => {
    if (session.cmsAccount.role !== membership_change_1.MANUAL_WRITER_ROLE)
        throw new api_error_1.ApiError('FORBIDDEN', 'Hanya Sekretaris umum pada periode penugasannya yang dapat mengelola Awardee manual.', 403);
};
const assertAdminReviewer = (session) => {
    if (session.cmsAccount.role !== client_1.CmsRole.ADMIN_GLOBAL)
        throw new api_error_1.ApiError('FORBIDDEN', 'Hanya Admin Global yang dapat memutuskan pengajuan Awardee.', 403);
};
/**
 * Divisi harus milik Komisariat–Periode Membership. Divisi fiktif untuk
 * anggota tanpa divisi tidak pernah dibuat; `null` adalah nilai yang sah.
 */
const resolveDivisionTx = async (tx, input) => {
    if (!input.divisionId)
        return null;
    const division = await tx.division.findFirst({
        where: {
            id: input.divisionId,
            commissariatId: input.commissariatId,
            periodId: input.periodId,
        },
        select: { id: true },
    });
    if (!division)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Divisi tidak termasuk Komisariat–Periode Awardee ini.', 400, { divisionId: ['INVALID_SCOPE'] });
    return division.id;
};
const decorateChange = (change, input = {}) => {
    const baseline = (0, membership_change_1.parseMembershipBaselineSnapshot)(change.baselineSnapshot);
    return {
        ...change,
        kindLabel: change.kind === client_1.MembershipChangeKind.CREATE ? 'Entri baru' : 'Perubahan data',
        statusLabel: statusToLabel(change.status),
        baseline,
        diff: (0, membership_change_1.buildMembershipChangeDiff)({
            baseline: change.baselineSnapshot,
            proposed: {
                name: change.name,
                position: change.position,
                studyProgram: change.studyProgram,
                divisionId: change.divisionId,
            },
            baselineDivisionName: input.baselineDivisionName ?? null,
            proposedDivisionName: input.proposedDivisionName ?? null,
        }),
    };
};
const statusToLabel = (status) => {
    switch (status) {
        case client_1.MembershipChangeStatus.DRAFT:
            return 'Draft';
        case client_1.MembershipChangeStatus.SUBMITTED:
            return 'Menunggu persetujuan';
        case client_1.MembershipChangeStatus.APPROVED:
            return 'Diterbitkan';
        case client_1.MembershipChangeStatus.REJECTED:
            return 'Ditolak';
        case client_1.MembershipChangeStatus.CANCELLED:
            return 'Dibatalkan';
        default:
            return status;
    }
};
/**
 * Baca usulan beserta baris live-nya di dalam `tx`.
 *
 * Locking read pada baris live dipakai untuk mutasi: baseline tidak boleh
 * dibaca dari snapshot repeatable-read yang terbentuk sebelum lock Periode.
 */
const loadChangeForMutationTx = async (tx, changeId, options = {}) => {
    const change = await tx.membershipChange.findUnique({
        where: { id: changeId },
        select: CHANGE_SELECT,
    });
    if (!change)
        throw (0, membership_change_1.changeNotFound)();
    const membership = options.lockMembership
        ? (await tx.$queryRaw `SELECT id, commissariatId, periodId, divisionId, name, position, studyProgram, publicationStatus, membershipStatus, contentVersion, updatedAt FROM Membership WHERE id = ${change.membershipId} FOR UPDATE`)[0]
        : await tx.membership.findUnique({
            where: { id: change.membershipId },
            select: MEMBERSHIP_LIVE_SELECT,
        });
    if (!membership)
        throw new api_error_1.ApiError('NOT_FOUND', 'Awardee induk usulan ini tidak ditemukan.', 404);
    return { change, membership };
};
const lockMembershipRowTx = async (tx, membershipId) => (await tx.$queryRaw `SELECT id, commissariatId, periodId, divisionId, name, position, studyProgram, publicationStatus, membershipStatus, contentVersion, updatedAt FROM Membership WHERE id = ${membershipId} FOR UPDATE`)[0] ?? null;
/**
 * Terjemahkan pelanggaran unique `activeMembershipKey` menjadi konflik yang
 * dapat dipulihkan. Klaim aktif tetap dijaga constraint database, bukan hanya
 * pemeriksaan aplikasi, sehingga dua permintaan paralel tidak dapat
 * menghasilkan dua usulan aktif.
 */
const isUniqueViolation = (error, target) => {
    const code = error.code;
    if (code !== 'P2002')
        return false;
    if (!target)
        return true;
    const meta = error.meta?.target;
    const fields = Array.isArray(meta) ? meta.join(',') : String(meta ?? '');
    return fields.includes(target);
};
/**
 * Daftar Awardee Data (read).
 *
 * Sekretaris umum membaca seluruh periode Komisariatnya yang masih tersimpan —
 * tanpa batas dua tahun — tetapi `permissions.canWrite` hanya benar untuk
 * periode penugasan yang benar-benar terbuka. Filter periode adalah konteks
 * baca, bukan pengalih penugasan.
 */
const listMembershipChangesCms = async (session, query) => {
    const where = {};
    if (session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL) {
        if (query.periodId)
            where.periodId = query.periodId;
    }
    else {
        const scope = scopeOf(session);
        // Histori Komisariat sendiri: seluruh periode yang tersimpan.
        where.commissariatId = scope.commissariatId;
        if (query.periodId)
            where.periodId = query.periodId;
    }
    const items = await prisma_1.prisma.membership.findMany({
        where,
        select: {
            ...MEMBERSHIP_LIVE_SELECT,
            division: { select: { name: true } },
            period: { select: { label: true, lifecycleStatus: true } },
            commissariat: { select: { name: true } },
            changes: {
                where: {
                    status: { in: [...membership_change_1.ACTIVE_CHANGE_STATUSES] },
                    cancelledAt: null,
                    supersededAt: null,
                    activeMembershipKey: { not: null },
                },
                select: CHANGE_SELECT,
                orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
                take: 1,
            },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const selectedPeriodId = query.periodId ?? null;
    const assignment = session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL
        ? null
        : session.cmsAccount.assignments[0];
    const selectedPeriod = selectedPeriodId
        ? await prisma_1.prisma.period.findUnique({
            where: { id: selectedPeriodId },
            select: { id: true, lifecycleStatus: true, commissariatId: true },
        })
        : null;
    /*
     * Periode di luar Komisariat akun tidak pernah menjadi konteks tulis, bahkan
     * bila ID-nya ditebak. Daftar tetap dibatasi Komisariat sendiri di atas, jadi
     * permintaan seperti itu menghasilkan histori kosong, bukan kebocoran.
     */
    const inAssignment = Boolean(assignment) &&
        Boolean(selectedPeriod) &&
        assignment?.periodId === selectedPeriod?.id &&
        assignment?.commissariatId === selectedPeriod?.commissariatId;
    const canWrite = session.cmsAccount.role === membership_change_1.MANUAL_WRITER_ROLE &&
        inAssignment &&
        selectedPeriod?.lifecycleStatus === 'OPEN';
    const readOnlyReason = session.cmsAccount.role !== membership_change_1.MANUAL_WRITER_ROLE
        ? 'Hanya Sekretaris umum yang dapat mengubah Awardee.'
        : !selectedPeriodId
            ? 'Pilih periode penugasan yang terbuka untuk mengubah data.'
            : !selectedPeriod
                ? 'Periode tidak ditemukan pada Komisariat Anda.'
                : !inAssignment
                    ? 'Periode ini adalah konteks histori; penugasan tulis Anda tidak berpindah.'
                    : selectedPeriod.lifecycleStatus !== 'OPEN'
                        ? 'Periode sudah ditutup: histori hanya-baca.'
                        : null;
    return {
        items: items.map((item) => {
            const { changes, period, ...rest } = item;
            return {
                ...rest,
                period,
                activeChange: changes[0] ? decorateChange(changes[0]) : null,
            };
        }),
        scope: {
            commissariatId: assignment?.commissariatId ?? null,
            assignedPeriodId: assignment?.periodId ?? null,
            selectedPeriodId,
            canWrite,
            readOnlyReason,
        },
    };
};
exports.listMembershipChangesCms = listMembershipChangesCms;
/**
 * Opsi scope untuk form manual: seluruh periode Komisariat sendiri (histori
 * lengkap), Divisi periode penugasan untuk pilihan tulis, dan penanda
 * `canWrite`/`readOnlyReason`. Prasyarat "harus punya Divisi" milik impor
 * TIDAK dipakai di sini: anggota tanpa Divisi sah diinput manual.
 */
const getMembershipChangeOptions = async (session) => {
    const scope = scopeOf(session);
    const [divisions, assignedPeriod, commissariat, historyPeriods] = await Promise.all([
        prisma_1.prisma.division.findMany({
            where: {
                commissariatId: scope.commissariatId,
                periodId: scope.periodId,
            },
            orderBy: { name: 'asc' },
            select: { id: true, name: true },
        }),
        prisma_1.prisma.period.findUnique({
            where: { id: scope.periodId },
            select: { id: true, label: true, lifecycleStatus: true },
        }),
        prisma_1.prisma.commissariat.findUnique({
            where: { id: scope.commissariatId },
            select: { id: true, name: true },
        }),
        // Tanpa batas dua tahun: semua periode Komisariat ini yang masih tersimpan.
        prisma_1.prisma.period.findMany({
            where: { commissariatId: scope.commissariatId },
            orderBy: { label: 'desc' },
            select: { id: true, label: true, lifecycleStatus: true },
        }),
    ]);
    return {
        period: assignedPeriod,
        commissariat,
        divisions,
        periods: historyPeriods.map((item) => ({
            ...item,
            commissariatId: scope.commissariatId,
            commissariatName: commissariat?.name ?? '',
            // Periode histori tetap dapat dibaca, tetapi tidak dapat ditulisi.
            canWrite: item.id === scope.periodId && item.lifecycleStatus === 'OPEN',
        })),
        assignedPeriodId: scope.periodId,
    };
};
exports.getMembershipChangeOptions = getMembershipChangeOptions;
/**
 * Opsi scope untuk ADMIN_GLOBAL pada permukaan Awardee.
 *
 * Admin global tidak punya penugasan, jadi ia memilih Komisariat–Periode
 * secara eksplisit. Bentuk respons dipertahankan persis seperti kontrak yang
 * sudah dipakai halaman impor dan pengelolaan akun (`commissariats`,
 * `periods[].divisionCount`, `periods[].lifecycleStatus`) supaya penyatuan ke
 * satu service tidak memutus pemanggil yang sudah ada.
 *
 * Divisi yang kosong tetap dilaporkan sebagai `PERIOD_NOT_READY` untuk jalur
 * impor (setiap baris pasti gagal dipetakan). Itu prasyarat impor, bukan
 * prasyarat entri manual: input manual tanpa Divisi tetap sah.
 */
const adminScopeOptions = async (input = {}) => {
    const allPeriods = await prisma_1.prisma.period.findMany({
        select: {
            id: true,
            label: true,
            commissariatId: true,
            lifecycleStatus: true,
            commissariat: { select: { name: true } },
            _count: { select: { divisions: true } },
        },
        orderBy: [{ label: 'desc' }, { commissariatId: 'asc' }],
    });
    const periods = allPeriods.map((item) => ({
        id: item.id,
        label: item.label,
        commissariatId: item.commissariatId,
        commissariatName: item.commissariat.name,
        divisionCount: item._count.divisions,
        lifecycleStatus: item.lifecycleStatus,
    }));
    const commissariats = [
        ...new Map(periods.map((item) => [
            item.commissariatId,
            { id: item.commissariatId, name: item.commissariatName },
        ])).values(),
    ];
    const commissariatId = input.commissariatId?.trim() ?? '';
    const periodId = input.periodId?.trim() ?? '';
    if (!commissariatId)
        return {
            period: null,
            commissariat: null,
            divisions: [],
            periods,
            commissariats,
        };
    const commissariat = await prisma_1.prisma.commissariat.findUnique({
        where: { id: commissariatId },
        select: { id: true, name: true },
    });
    if (!commissariat)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Scope tidak valid.', 400, {
            scope: ['INVALID_SCOPE'],
        });
    const scopedPeriods = periods.filter((item) => item.commissariatId === commissariatId);
    if (!periodId)
        return {
            period: null,
            commissariat,
            divisions: [],
            periods: scopedPeriods,
            commissariats,
        };
    const period = scopedPeriods.find((item) => item.id === periodId);
    if (!period)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Scope tidak valid.', 400, {
            scope: ['INVALID_SCOPE'],
        });
    const divisions = await prisma_1.prisma.division.findMany({
        where: { commissariatId, periodId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
    });
    if (divisions.length === 0)
        throw new api_error_1.ApiError('VALIDATION_ERROR', `Periode ${period.label} belum memiliki Divisi, jadi impor Awardee belum dapat dipakai pada periode ini. Tambahkan Divisi untuk periode tersebut lebih dulu.`, 400, { scope: ['PERIOD_NOT_READY'] });
    return {
        period: { id: period.id, label: period.label },
        commissariat,
        divisions,
        periods: scopedPeriods,
        commissariats,
    };
};
exports.adminScopeOptions = adminScopeOptions;
/** Riwayat usulan satu Membership (read-only, scope-checked). */
const listMembershipChangeHistory = async (session, membershipId) => {
    const membership = await prisma_1.prisma.membership.findUnique({
        where: { id: membershipId },
        select: {
            id: true,
            commissariatId: true,
            periodId: true,
            division: { select: { name: true } },
        },
    });
    if (!membership)
        throw new api_error_1.ApiError('NOT_FOUND', 'Awardee tidak ditemukan.', 404);
    if (session.cmsAccount.role !== client_1.CmsRole.ADMIN_GLOBAL) {
        const scope = scopeOf(session);
        // Histori hanya untuk Komisariat sendiri; draft privat Komisariat lain
        // tidak pernah bocor lewat pencarian ID.
        if (membership.commissariatId !== scope.commissariatId)
            throw new api_error_1.ApiError('NOT_FOUND', 'Awardee tidak ditemukan.', 404);
    }
    const changes = await prisma_1.prisma.membershipChange.findMany({
        where: { membershipId },
        select: CHANGE_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const divisionIds = [
        ...new Set(changes.flatMap((change) => {
            const baseline = (0, membership_change_1.parseMembershipBaselineSnapshot)(change.baselineSnapshot);
            return [change.divisionId, baseline?.divisionId ?? null].filter((value) => Boolean(value));
        })),
    ];
    const divisionNames = new Map(divisionIds.length
        ? (await prisma_1.prisma.division.findMany({
            where: { id: { in: divisionIds } },
            select: { id: true, name: true },
        })).map((division) => [division.id, division.name])
        : []);
    return changes.map((change) => decorateChange(change, {
        baselineDivisionName: (() => {
            const baseline = (0, membership_change_1.parseMembershipBaselineSnapshot)(change.baselineSnapshot);
            return baseline?.divisionId
                ? (divisionNames.get(baseline.divisionId) ?? null)
                : null;
        })(),
        proposedDivisionName: change.divisionId
            ? (divisionNames.get(change.divisionId) ?? null)
            : null,
    }));
};
exports.listMembershipChangeHistory = listMembershipChangeHistory;
/** Antrean review manual: usulan MANUAL berstatus SUBMITTED, bukan baris live. */
const listMembershipChangeReviewQueue = async () => {
    const changes = await prisma_1.prisma.membershipChange.findMany({
        where: {
            status: client_1.MembershipChangeStatus.SUBMITTED,
            source: client_1.MembershipChangeSource.MANUAL,
            cancelledAt: null,
        },
        select: {
            ...CHANGE_SELECT,
            membership: { select: MEMBERSHIP_LIVE_SELECT },
            division: { select: { name: true } },
        },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    const liveDivisionIds = [
        ...new Set(changes
            .map((change) => change.membership.divisionId)
            .filter((value) => Boolean(value))),
    ];
    const [commissariats, periods, divisions] = await Promise.all([
        prisma_1.prisma.commissariat.findMany({
            where: {
                id: { in: [...new Set(changes.map((c) => c.membership.commissariatId))] },
            },
            select: { id: true, name: true },
        }),
        prisma_1.prisma.period.findMany({
            where: { id: { in: [...new Set(changes.map((c) => c.membership.periodId))] } },
            select: { id: true, label: true, lifecycleStatus: true },
        }),
        liveDivisionIds.length
            ? prisma_1.prisma.division.findMany({
                where: { id: { in: liveDivisionIds } },
                select: { id: true, name: true },
            })
            : Promise.resolve([]),
    ]);
    const commissariatNames = new Map(commissariats.map((c) => [c.id, c.name]));
    const periodLabels = new Map(periods.map((p) => [p.id, p.label]));
    const divisionNames = new Map(divisions.map((d) => [d.id, d.name]));
    return changes.map((change) => {
        const { membership, division, ...rest } = change;
        /*
         * Drift dihitung dari nilai live yang benar-benar dibaca sekarang, bukan
         * dari `updatedAt`: setiap simpan draft menaikkan `updatedAt`, jadi
         * memakainya akan menandai usulan yang sehat sebagai usang.
         */
        const drift = (0, membership_change_1.detectBaselineDrift)({
            change: rest,
            current: membership,
        });
        return {
            ...decorateChange(rest, {
                baselineDivisionName: membership.divisionId
                    ? (divisionNames.get(membership.divisionId) ?? null)
                    : null,
                proposedDivisionName: division?.name ?? null,
            }),
            membership: {
                id: membership.id,
                commissariatId: membership.commissariatId,
                periodId: membership.periodId,
                publicationStatus: membership.publicationStatus,
                membershipStatus: membership.membershipStatus,
                contentVersion: membership.contentVersion,
                name: membership.name,
                position: membership.position,
                studyProgram: membership.studyProgram,
                divisionId: membership.divisionId,
                commissariatName: commissariatNames.get(membership.commissariatId) ?? null,
                periodLabel: periodLabels.get(membership.periodId) ?? null,
                periodLifecycleStatus: periods.find((p) => p.id === membership.periodId)?.lifecycleStatus ??
                    null,
                divisionName: membership.divisionId
                    ? (divisionNames.get(membership.divisionId) ?? null)
                    : null,
            },
            proposedDivisionName: division?.name ?? null,
            baselineDivisionName: membership.divisionId
                ? (divisionNames.get(membership.divisionId) ?? null)
                : null,
            /**
             * Baris live induk sudah berubah sejak usulan dibuat: reviewer melihat
             * peringatan, dan persetujuan mengembalikan 409 BASELINE_STALE alih-alih
             * menimpa perubahan yang lebih baru.
             */
            baselineStale: drift.stale,
            baselineStaleReasons: drift.reasons,
        };
    });
};
exports.listMembershipChangeReviewQueue = listMembershipChangeReviewQueue;
/** Bentuk ID canonical; ditegakkan sebelum menyentuh database. */
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const assertCanonicalId = (value, field) => {
    if (!value || !CANONICAL_UUID.test(value))
        throw new api_error_1.ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
            [field]: ['INVALID_ID'],
        });
    return value;
};
/**
 * Simpan draft usulan (create atau update).
 *
 * Seluruhnya berjalan di dalam satu transaksi di bawah row lock Periode.
 * Entri terbit TIDAK PERNAH dikembalikan ke DRAFT: field live hanya berubah
 * saat persetujuan.
 */
const saveMembershipChange = async (session, input) => {
    assertManualWriter(session);
    const scope = scopeOf(session);
    return prisma_1.prisma.$transaction(async (tx) => {
        /*
         * Row lock Periode yang sama dengan seluruh penulis lain, dan DIPERIKSA
         * LEBIH DULU sebelum bentuk payload dinilai: mutasi pada periode tertutup
         * harus ditolak sebagai hanya-baca (403) dengan alasan yang sebenarnya,
         * bukan sebagai kesalahan validasi yang menyamarkan sebabnya.
         */
        await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, scope, tx);
        const membershipId = input.membershipId
            ? assertCanonicalId(input.membershipId, 'membershipId')
            : undefined;
        const requestedChangeId = input.changeId
            ? assertCanonicalId(input.changeId, 'changeId')
            : undefined;
        const operationId = (0, membership_change_1.normalizeRequestKey)(input.operationId);
        const requestKey = operationId
            ? (0, membership_change_1.buildRequestKey)(session.cmsAccount.id, operationId)
            : null;
        /* --- Idempotensi pembuatan ------------------------------------- */
        if (requestKey && !requestedChangeId) {
            const existing = await tx.membershipChange.findUnique({
                where: { requestKey },
                select: CHANGE_SELECT,
            });
            if (existing)
                return decorateChange(existing);
        }
        /* --- Menyimpan ulang usulan yang sudah ada --------------------- */
        if (requestedChangeId) {
            const expectedEditVersion = (0, membership_change_1.normalizeExpectedEditVersion)(input.expectedEditVersion);
            if (expectedEditVersion === undefined)
                throw new api_error_1.ApiError('VALIDATION_ERROR', 'Sertakan expectedEditVersion saat menyimpan usulan yang sudah ada.', 400, { expectedEditVersion: ['REQUIRED'] });
            const { change, membership } = await loadChangeForMutationTx(tx, requestedChangeId, { lockMembership: true });
            if (membership.commissariatId !== scope.commissariatId)
                throw new api_error_1.ApiError('NOT_FOUND', 'Usulan Awardee tidak ditemukan.', 404);
            const reject = change.status === client_1.MembershipChangeStatus.REJECTED ? 'reopen' : 'edit';
            if (change.status !== client_1.MembershipChangeStatus.DRAFT &&
                change.status !== client_1.MembershipChangeStatus.REJECTED)
                throw (0, membership_change_1.staleEditConflict)();
            const fields = (0, membership_change_1.normalizeMembershipChangeFields)(input.fields);
            const divisionId = await resolveDivisionTx(tx, {
                divisionId: fields.divisionId,
                commissariatId: membership.commissariatId,
                periodId: membership.periodId,
            });
            const claimData = {
                name: fields.name,
                position: fields.position,
                studyProgram: fields.studyProgram,
                divisionId,
            };
            let claimedId = change.id;
            const action = input.correction === 'newSubmission'
                ? 'MEMBERSHIP_CHANGE_CORRECTED'
                : reject === 'reopen'
                    ? 'MEMBERSHIP_CHANGE_REOPENED'
                    : 'MEMBERSHIP_CHANGE_SAVED';
            let claimedCount = 0;
            if (input.correction === 'newSubmission') {
                /*
                 * Perbaikan sebagai pengajuan BARU: usulan lama (REJECTED atau DRAFT)
                 * tidak dihapus dan tidak ditimpa. Baris lama ditandai `supersededAt`
                 * dan melepas klaim aktifnya, lalu usulan baru memakai `supersedesId`
                 * untuk menunjuk hasil penolakan yang digantikannya. Kedua penulisan
                 * berada di transaksi yang sama, jadi klaim tidak pernah menganggur.
                 */
                if (change.status !== client_1.MembershipChangeStatus.REJECTED &&
                    change.status !== client_1.MembershipChangeStatus.DRAFT)
                    throw (0, membership_change_1.staleEditConflict)();
                const previousClaim = await tx.membershipChange.updateMany({
                    where: {
                        id: change.id,
                        editVersion: expectedEditVersion,
                        status: change.status,
                    },
                    data: { supersededAt: new Date(), activeMembershipKey: null },
                });
                if (previousClaim.count !== 1)
                    throw (0, membership_change_1.staleEditConflict)();
                const created = await tx.membershipChange.create({
                    data: {
                        membershipId: membership.id,
                        kind: change.kind,
                        source: client_1.MembershipChangeSource.MANUAL,
                        status: client_1.MembershipChangeStatus.DRAFT,
                        activeMembershipKey: (0, membership_change_1.buildActiveMembershipKey)(membership.id),
                        authorAccountId: session.cmsAccount.id,
                        baselineContentVersion: change.baselineContentVersion,
                        baselineSnapshot: change.baselineSnapshot,
                        name: fields.name,
                        position: fields.position,
                        studyProgram: fields.studyProgram,
                        divisionId,
                        supersedesId: change.id,
                    },
                    select: CHANGE_SELECT,
                });
                claimedId = created.id;
                claimedCount = 1;
            }
            else if (reject === 'reopen') {
                const reopened = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeReopenClaim)({
                    changeId: change.id,
                    expectedEditVersion,
                    fields: claimData,
                }));
                claimedCount = reopened.count;
            }
            else {
                const saved = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeSaveClaim)({
                    changeId: change.id,
                    expectedEditVersion,
                    fields: claimData,
                    expectedStatus: client_1.MembershipChangeStatus.DRAFT,
                }));
                claimedCount = saved.count;
            }
            if (claimedCount !== 1)
                throw (0, membership_change_1.staleEditConflict)();
            await writeChangeAuditTx(tx, {
                session,
                membershipId: membership.id,
                membership,
                changeId: claimedId,
                action,
                oldStatus: change.status,
                newStatus: client_1.MembershipChangeStatus.DRAFT,
                extra: {
                    // Tanpa identitas pribadi dan tanpa kredensial.
                    editVersion: expectedEditVersion + 1,
                    ...(claimedId === change.id ? {} : { supersedesId: change.id }),
                },
            });
            const saved = await tx.membershipChange.findUniqueOrThrow({
                where: { id: claimedId },
                select: CHANGE_SELECT,
            });
            return decorateChange(saved);
        }
        /* --- Membuat usulan baru --------------------------------------- */
        const fields = (0, membership_change_1.normalizeMembershipChangeFields)(input.fields);
        if (membershipId) {
            const membership = await lockMembershipRowTx(tx, membershipId);
            if (!membership || membership.commissariatId !== scope.commissariatId)
                throw new api_error_1.ApiError('NOT_FOUND', 'Awardee tidak ditemukan.', 404);
            // Periode Membership sendiri yang menentukan lifecycle, bukan penugasan.
            if (membership.periodId !== scope.periodId)
                throw new api_error_1.ApiError('FORBIDDEN', 'Awardee ini berada di luar periode penugasan Anda: histori hanya-baca.', 403);
            const divisionId = await resolveDivisionTx(tx, {
                divisionId: fields.divisionId,
                commissariatId: membership.commissariatId,
                periodId: membership.periodId,
            });
            const expectedBaseline = (0, membership_change_1.normalizeExpectedEditVersion)(input.baselineContentVersion, 'baselineContentVersion');
            /*
             * Usulan atas entri TERBIT wajib menyertakan versi konten yang dibaca
             * saat form dimuat. Ini yang membuat dua tab editor tidak saling
             * menimpa dan membuat penerbitan tidak pernah menimpa perubahan lebih
             * baru tanpa terdeteksi.
             */
            if (membership.publicationStatus === client_1.PublicationStatus.PUBLISHED &&
                expectedBaseline !== membership.contentVersion)
                throw (0, membership_change_1.baselineStaleConflict)(['BASELINE_VERSION_MISMATCH']);
            const active = await tx.membershipChange.findFirst({
                where: {
                    membershipId: membership.id,
                    activeMembershipKey: { not: null },
                    cancelledAt: null,
                    supersededAt: null,
                },
                select: { id: true, status: true, source: true },
            });
            if (active)
                throw (0, membership_change_1.activeChangeConflict)(active.source === client_1.MembershipChangeSource.IMPORT ? 'import' : 'manual');
            try {
                const created = await tx.membershipChange.create({
                    data: {
                        membershipId: membership.id,
                        kind: client_1.MembershipChangeKind.UPDATE,
                        source: client_1.MembershipChangeSource.MANUAL,
                        status: client_1.MembershipChangeStatus.DRAFT,
                        activeMembershipKey: (0, membership_change_1.buildActiveMembershipKey)(membership.id),
                        requestKey,
                        authorAccountId: session.cmsAccount.id,
                        baselineContentVersion: membership.contentVersion,
                        baselineSnapshot: (0, membership_change_1.buildMembershipBaselineSnapshot)(membership),
                        name: fields.name,
                        position: fields.position,
                        studyProgram: fields.studyProgram,
                        divisionId,
                    },
                    select: CHANGE_SELECT,
                });
                await writeChangeAuditTx(tx, {
                    session,
                    membershipId: membership.id,
                    membership,
                    changeId: created.id,
                    action: 'MEMBERSHIP_CHANGE_SAVED',
                    newStatus: client_1.MembershipChangeStatus.DRAFT,
                    extra: { kind: 'UPDATE' },
                });
                return decorateChange(created);
            }
            catch (error) {
                // Constraint unik `activeMembershipKey` adalah penjaga terakhir klaim.
                if (isUniqueViolation(error, 'activeMembershipKey'))
                    throw (0, membership_change_1.activeChangeConflict)('manual');
                throw error;
            }
        }
        /* --- Entri baru: shell + usulan CREATE dalam transaksi yang sama - */
        const divisionId = await resolveDivisionTx(tx, {
            divisionId: fields.divisionId,
            commissariatId: scope.commissariatId,
            periodId: scope.periodId,
        });
        /*
         * Shell dibuat dengan draf konten. Identitas orang TIDAK pernah disimpulkan
         * dari nama atau nama+prodi: entri baru selalu Membership baru.
         */
        const shell = await tx.membership.create({
            data: {
                commissariatId: scope.commissariatId,
                periodId: scope.periodId,
                divisionId,
                name: fields.name,
                position: fields.position,
                studyProgram: fields.studyProgram,
                publicationStatus: client_1.PublicationStatus.DRAFT,
                membershipStatus: client_1.MembershipStatus.ACTIVE,
            },
            select: MEMBERSHIP_LIVE_SELECT,
        });
        try {
            const created = await tx.membershipChange.create({
                data: {
                    membershipId: shell.id,
                    kind: client_1.MembershipChangeKind.CREATE,
                    source: client_1.MembershipChangeSource.MANUAL,
                    status: client_1.MembershipChangeStatus.DRAFT,
                    activeMembershipKey: (0, membership_change_1.buildActiveMembershipKey)(shell.id),
                    requestKey,
                    authorAccountId: session.cmsAccount.id,
                    baselineContentVersion: shell.contentVersion,
                    baselineSnapshot: (0, membership_change_1.buildMembershipBaselineSnapshot)(shell),
                    name: fields.name,
                    position: fields.position,
                    studyProgram: fields.studyProgram,
                    divisionId,
                },
                select: CHANGE_SELECT,
            });
            await writeChangeAuditTx(tx, {
                session,
                membershipId: shell.id,
                membership: shell,
                changeId: created.id,
                action: 'MEMBERSHIP_CHANGE_SAVED',
                newStatus: client_1.MembershipChangeStatus.DRAFT,
                extra: { kind: 'CREATE' },
            });
            return decorateChange(created);
        }
        catch (error) {
            // Shell ikut digulung: tidak ada Awardee yatim tanpa usulan.
            if (isUniqueViolation(error, 'activeMembershipKey'))
                throw (0, membership_change_1.activeChangeConflict)('manual');
            throw error;
        }
    });
};
exports.saveMembershipChange = saveMembershipChange;
const writeChangeAuditTx = async (tx, input) => tx.auditEvent.create({
    data: {
        cmsAccountId: input.session.cmsAccount.id,
        action: input.action,
        entity: 'MEMBERSHIP_CHANGE',
        entityId: input.changeId,
        commissariatId: input.membership.commissariatId,
        periodId: input.membership.periodId,
        divisionId: input.membership.divisionId,
        oldStatus: input.oldStatus ?? null,
        newStatus: input.newStatus,
        metadata: {
            membershipId: input.membershipId,
            // Audit keputusan: hanya metadata, tanpa kredensial/identitas pribadi.
            ...(input.extra ?? {}),
        },
    },
});
/* ------------------------------------------------------------------ *
 * Tulis: ajukan
 * ------------------------------------------------------------------ */
const submitMembershipChange = async (session, input) => {
    assertManualWriter(session);
    const scope = scopeOf(session);
    const expectedEditVersion = (0, membership_change_1.normalizeExpectedEditVersion)(input.expectedEditVersion);
    return prisma_1.prisma.$transaction(async (tx) => {
        /*
         * Otorisasi lifecycle lebih dulu, sebelum bentuk payload dinilai: percobaan
         * pada periode tertutup harus ditolak sebagai hanya-baca, bukan sebagai
         * kesalahan validasi yang menyamarkan alasan sebenarnya.
         */
        await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, scope, tx);
        if (!input.changeId)
            throw new api_error_1.ApiError('VALIDATION_ERROR', 'Pilih usulan yang diajukan (changeId wajib diisi).', 400, { changeId: ['REQUIRED'] });
        if (expectedEditVersion === undefined)
            throw new api_error_1.ApiError('VALIDATION_ERROR', 'Sertakan expectedEditVersion saat mengajukan usulan.', 400, { expectedEditVersion: ['REQUIRED'] });
        const { change, membership } = await loadChangeForMutationTx(tx, input.changeId, { lockMembership: true });
        if (membership.commissariatId !== scope.commissariatId)
            throw new api_error_1.ApiError('NOT_FOUND', 'Usulan Awardee tidak ditemukan.', 404);
        // Histori tidak pernah dapat diajukan ulang dari periode lain.
        if (membership.periodId !== scope.periodId)
            throw new api_error_1.ApiError('FORBIDDEN', 'Usulan ini berada di luar periode penugasan Anda.', 403);
        if (change.authorAccountId && change.authorAccountId !== session.cmsAccount.id)
            throw new api_error_1.ApiError('FORBIDDEN', 'Usulan ini dibuat akun lain pada Komisariat yang sama.', 403);
        (0, membership_change_1.assertSubmittableFields)({
            name: change.name,
            position: change.position,
            studyProgram: change.studyProgram,
        });
        /*
         * Baseline diperiksa SEBELUM pengajuan supaya pengaju tidak mengirim
         * pekerjaan yang pasti gugur di meja reviewer. Perubahan yang lebih baru
         * tetap dilaporkan sebagai konflik, bukan ditimpa diam-diam.
         */
        if (change.kind === client_1.MembershipChangeKind.UPDATE) {
            const drift = (0, membership_change_1.detectBaselineDrift)({ change, current: membership });
            if (drift.stale)
                throw (0, membership_change_1.baselineStaleConflict)(drift.reasons);
        }
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeSubmitClaim)({
            changeId: change.id,
            expectedEditVersion,
        }));
        if (claimed.count !== 1)
            throw (0, membership_change_1.staleEditConflict)();
        await writeChangeAuditTx(tx, {
            session,
            membershipId: membership.id,
            membership,
            changeId: change.id,
            action: 'MEMBERSHIP_CHANGE_SUBMITTED',
            oldStatus: change.status,
            newStatus: client_1.MembershipChangeStatus.SUBMITTED,
        });
        const submitted = await tx.membershipChange.findUniqueOrThrow({
            where: { id: change.id },
            select: CHANGE_SELECT,
        });
        return decorateChange(submitted);
    });
};
exports.submitMembershipChange = submitMembershipChange;
/* ------------------------------------------------------------------ *
 * Tulis: keputusan reviewer
 * ------------------------------------------------------------------ */
const approveMembershipChange = async (session, input) => {
    assertAdminReviewer(session);
    const expectedEditVersion = (0, membership_change_1.normalizeExpectedEditVersion)(input.expectedEditVersion);
    return prisma_1.prisma.$transaction(async (tx) => {
        const { change, membership } = await loadChangeForMutationTx(tx, input.changeId, { lockMembership: true });
        /*
         * Admin Global tetap tunduk pada lifecycle Periode untuk review biasa.
         * Koreksi periode tertutup (T14) adalah aksi beralasan yang terpisah dan
         * TIDAK memakai jalur ini.
         */
        await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, { commissariatId: membership.commissariatId, periodId: membership.periodId }, tx);
        if (change.status !== client_1.MembershipChangeStatus.SUBMITTED)
            throw new api_error_1.ApiError('CONFLICT', `Pengajuan Awardee tidak dapat disetujui: status terbaru ${statusToLabel(change.status)}. Muat ulang antrean persetujuan.`, 409, { change: ['NOT_SUBMITTED'] });
        if (expectedEditVersion !== undefined &&
            expectedEditVersion !== change.editVersion)
            throw (0, membership_change_1.staleEditConflict)();
        const divisionId = await resolveDivisionTx(tx, {
            divisionId: change.divisionId,
            commissariatId: membership.commissariatId,
            periodId: membership.periodId,
        });
        /* --- Verifikasi baseline sebelum mempromosikan ----------------- */
        const drift = (0, membership_change_1.detectBaselineDrift)({ change, current: membership });
        if (drift.stale)
            throw (0, membership_change_1.baselineStaleConflict)(drift.reasons);
        /* --- Klaim keputusan (CAS) ------------------------------------- */
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeDecisionClaim)({
            changeId: change.id,
            expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
            nextStatus: client_1.MembershipChangeStatus.APPROVED,
            expectedEditVersion,
            reviewerAccountId: session.cmsAccount.id,
        }));
        if (claimed.count !== 1)
            throw (0, membership_change_1.staleEditConflict)();
        /* --- Promosi satu-satunya penulis baris live ------------------- */
        const promoted = await tx.membership.updateMany((0, membership_change_1.buildMembershipPromotionClaim)({
            membershipId: membership.id,
            expectedContentVersion: membership.contentVersion,
            fields: {
                name: change.name,
                position: change.position,
                studyProgram: change.studyProgram,
                divisionId,
            },
        }));
        if (promoted.count !== 1)
            // Predikat contentVersion gagal: seluruh transaksi digulung, termasuk
            // klaim keputusan di atas. Tidak ada penerbitan ganda.
            throw (0, membership_change_1.baselineStaleConflict)(['PROMOTION_CAS_FAILED']);
        await writeChangeAuditTx(tx, {
            session,
            membershipId: membership.id,
            membership,
            changeId: change.id,
            action: 'MEMBERSHIP_CHANGE_APPROVED',
            oldStatus: change.status,
            newStatus: client_1.MembershipChangeStatus.APPROVED,
            extra: {
                before: {
                    name: membership.name,
                    position: membership.position,
                    studyProgram: membership.studyProgram,
                    divisionId: membership.divisionId,
                    publicationStatus: membership.publicationStatus,
                    contentVersion: membership.contentVersion,
                },
                after: {
                    name: change.name,
                    position: change.position,
                    studyProgram: change.studyProgram,
                    divisionId,
                    publicationStatus: client_1.PublicationStatus.PUBLISHED,
                    contentVersion: membership.contentVersion + 1,
                },
            },
        });
        const [approved, live] = await Promise.all([
            tx.membershipChange.findUniqueOrThrow({
                where: { id: change.id },
                select: CHANGE_SELECT,
            }),
            tx.membership.findUniqueOrThrow({
                where: { id: membership.id },
                select: MEMBERSHIP_LIVE_SELECT,
            }),
        ]);
        return { change: decorateChange(approved), membership: live };
    });
};
exports.approveMembershipChange = approveMembershipChange;
const rejectMembershipChange = async (session, input) => {
    assertAdminReviewer(session);
    const reason = (0, membership_change_1.normalizeChangeReason)(input.reason, 'rejectionReason');
    const expectedEditVersion = (0, membership_change_1.normalizeExpectedEditVersion)(input.expectedEditVersion);
    return prisma_1.prisma.$transaction(async (tx) => {
        const { change, membership } = await loadChangeForMutationTx(tx, input.changeId, { lockMembership: true });
        await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, { commissariatId: membership.commissariatId, periodId: membership.periodId }, tx);
        /*
         * Penolakan TIDAK PERNAH menyentuh baris live: versi terbit tetap tampil
         * dan histori pengajuan tetap tersimpan dengan alasan penolakan.
         */
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeDecisionClaim)({
            changeId: change.id,
            expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
            nextStatus: client_1.MembershipChangeStatus.REJECTED,
            expectedEditVersion,
            reviewerAccountId: session.cmsAccount.id,
            rejectionReason: reason,
        }));
        if (claimed.count !== 1)
            throw new api_error_1.ApiError('CONFLICT', `Pengajuan Awardee tidak dapat ditolak: status terbaru ${statusToLabel(change.status)}. Muat ulang antrean persetujuan.`, 409, { change: ['NOT_SUBMITTED'] });
        await writeChangeAuditTx(tx, {
            session,
            membershipId: membership.id,
            membership,
            changeId: change.id,
            action: 'MEMBERSHIP_CHANGE_REJECTED',
            oldStatus: change.status,
            newStatus: client_1.MembershipChangeStatus.REJECTED,
            extra: { reason },
        });
        const rejected = await tx.membershipChange.findUniqueOrThrow({
            where: { id: change.id },
            select: CHANGE_SELECT,
        });
        return { change: decorateChange(rejected), membership };
    });
};
exports.rejectMembershipChange = rejectMembershipChange;
/**
 * Batalkan/arsipkan usulan yang ditinggalkan tanpa menghapus baris live.
 *
 * Dipakai operator (draft sendiri) maupun inventaris penutupan Periode, supaya
 * pekerjaan yang terbengkalai tidak dapat memblokir penutupan selamanya dan
 * tidak pernah diselesaikan dengan menghapus Membership.
 */
const cancelMembershipChange = async (session, input) => {
    const reason = (0, membership_change_1.normalizeChangeReason)(input.reason, 'cancellationReason');
    const expectedEditVersion = (0, membership_change_1.normalizeExpectedEditVersion)(input.expectedEditVersion);
    return prisma_1.prisma.$transaction(async (tx) => {
        const { change, membership } = await loadChangeForMutationTx(tx, input.changeId, { lockMembership: true });
        const isAdmin = session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL;
        if (!isAdmin) {
            assertManualWriter(session);
            const scope = scopeOf(session);
            // Pembatalan adalah mutasi: tetap di bawah lock dan scope penugasan.
            await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, scope, tx);
            if (membership.commissariatId !== scope.commissariatId)
                throw new api_error_1.ApiError('NOT_FOUND', 'Usulan Awardee tidak ditemukan.', 404);
            if (input.enforceOwnership !== false && change.authorAccountId !== session.cmsAccount.id)
                throw new api_error_1.ApiError('FORBIDDEN', 'Usulan ini dibuat akun lain pada Komisariat yang sama.', 403);
        }
        else {
            await (0, period_lifecycle_service_1.assertPeriodMutationAccess)(session, { commissariatId: membership.commissariatId, periodId: membership.periodId }, tx);
        }
        /*
         * Pengaju hanya boleh membatalkan DRAFT miliknya; mematikan pengajuan yang
         * sedang ditinjau adalah keputusan Admin. Admin tetap boleh mengarsipkan
         * SUBMITTED supaya antrean terbengkalai tidak mengunci penutupan Periode.
         */
        const cancellable = isAdmin
            ? (0, membership_change_1.isCancellableChangeStatus)(change.status)
            : (0, membership_change_1.isOwnerCancellableChangeStatus)(change.status);
        if (!cancellable)
            throw new api_error_1.ApiError('CONFLICT', `Usulan berstatus ${statusToLabel(change.status)} tidak dapat dibatalkan oleh pengaju. Pengajuan yang menunggu diputuskan lewat persetujuan atau penolakan Admin.`, 409, { change: ['NOT_CANCELLABLE'] });
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeCancelClaim)({
            changeId: change.id,
            expectedStatus: change.status,
            expectedEditVersion,
            reason,
        }));
        if (claimed.count !== 1)
            throw (0, membership_change_1.staleEditConflict)();
        await writeChangeAuditTx(tx, {
            session,
            membershipId: membership.id,
            membership,
            changeId: change.id,
            action: 'MEMBERSHIP_CHANGE_CANCELLED',
            oldStatus: change.status,
            newStatus: client_1.MembershipChangeStatus.CANCELLED,
            extra: { reason },
        });
        const cancelled = await tx.membershipChange.findUniqueOrThrow({
            where: { id: change.id },
            select: CHANGE_SELECT,
        });
        return { change: decorateChange(cancelled), membership };
    });
};
exports.cancelMembershipChange = cancelMembershipChange;
/**
 * Pratinjau direktori: presentasi publik yang sama, dengan usulan di-overlay
 * berdasarkan ID Membership yang stabil.
 *
 * Membaca saja (tidak ada klaim/penulisan), tetapi tetap memverifikasi scope
 * dan hanya menyertakan draft milik Komisariat–Periode ini. Draft privat
 * Komisariat lain tidak pernah muncul di sini.
 */
const readMembershipDirectoryPreview = async (session, input) => {
    const isAdmin = session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL;
    const scope = isAdmin ? null : scopeOf(session);
    const periodId = input.periodId ?? (scope?.periodId ?? '');
    if (!periodId)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'periodId wajib diisi untuk pratinjau.', 400, { periodId: ['REQUIRED'] });
    const period = await prisma_1.prisma.period.findUnique({
        where: { id: periodId },
        select: {
            id: true,
            label: true,
            lifecycleStatus: true,
            commissariatId: true,
            commissariat: { select: { id: true, name: true } },
        },
    });
    if (!period)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    // Cross-Kom: tidak ada pembocoran keberadaan atau isi draft scope lain.
    if (!isAdmin && period.commissariatId !== scope?.commissariatId)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    /*
     * Baris live diambil SELURUHNYA untuk Komisariat–Periode ini, lalu dibagi
     * berdasarkan kelayakan publik. Ini perbedaan penting dari perilaku lama,
     * yang memetakan semua baris CMS mentah lintas periode dan lintas
     * Komisariat tanpa menjelaskan statusnya. Di sini setiap baris yang tidak
     * akan tampil publik dilaporkan beserta alasannya, dan tidak ada baris dari
     * scope lain yang ikut terbaca.
     */
    const live = await prisma_1.prisma.membership.findMany({
        where: {
            commissariatId: period.commissariatId,
            periodId: period.id,
        },
        select: {
            id: true,
            name: true,
            position: true,
            studyProgram: true,
            divisionId: true,
            membershipStatus: true,
            publicationStatus: true,
        },
    });
    /*
     * Usulan yang di-overlay: hanya milik scope ini dan hanya yang masih
     * prospektif. Bila pemanggil memilih usulan tertentu (kartu review), hanya
     * usulan itu yang di-overlay; usulan lain dilaporkan sebagai peringatan
     * supaya reviewer tahu ada pekerjaan lain yang belum ikut dihitung.
     */
    const changeWhere = {
        membership: { commissariatId: period.commissariatId, periodId: period.id },
        status: { in: [...membership_change_1.ACTIVE_CHANGE_STATUSES] },
        cancelledAt: null,
        supersededAt: null,
    };
    if (input.changeIds?.length)
        changeWhere.id = { in: input.changeIds };
    const changes = await prisma_1.prisma.membershipChange.findMany({
        where: changeWhere,
        select: {
            id: true,
            membershipId: true,
            name: true,
            position: true,
            studyProgram: true,
            divisionId: true,
            status: true,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    /*
     * Satu klaim aktif per Membership dijaga constraint database. Bila data
     * legacy sempat menyimpang, urutan `createdAt asc` membuat iterasi terakhir
     * adalah usulan TERBARU, jadi penimpaan di bawah memang memilih yang terbaru
     * dan menyatakannya sebagai peringatan alih-alih diam-diam.
     */
    const overlayByMembership = new Map();
    const warnings = [];
    let duplicateOverlayCount = 0;
    for (const change of changes) {
        if (overlayByMembership.has(change.membershipId))
            duplicateOverlayCount += 1;
        overlayByMembership.set(change.membershipId, change);
    }
    if (duplicateOverlayCount > 0)
        warnings.push(`${duplicateOverlayCount} Awardee memiliki lebih dari satu usulan aktif. Pratinjau menampilkan usulan terbaru saja; rapikan klaim gandanya.`);
    const otherActiveCount = await prisma_1.prisma.membershipChange.count({
        where: {
            membership: { commissariatId: period.commissariatId, periodId: period.id },
            status: { in: [...membership_change_1.ACTIVE_CHANGE_STATUSES] },
            cancelledAt: null,
            supersededAt: null,
            ...(input.changeIds?.length ? { id: { notIn: input.changeIds } } : {}),
        },
    });
    if (otherActiveCount > 0 && input.changeIds?.length)
        warnings.push(`${otherActiveCount} usulan lain pada periode ini belum ikut dihitung di pratinjau ini.`);
    const overlay = [...overlayByMembership.values()].map((change) => ({
        changeId: change.id,
        membershipId: change.membershipId,
        name: change.name,
        position: change.position,
        studyProgram: change.studyProgram,
        divisionId: change.divisionId,
    }));
    const divisionIds = [
        ...new Set([...live.map((row) => row.divisionId), ...overlay.map((row) => row.divisionId)].filter((value) => Boolean(value))),
    ];
    const divisionNames = new Map(divisionIds.length
        ? (await prisma_1.prisma.division.findMany({
            where: { id: { in: divisionIds } },
            select: { id: true, name: true },
        })).map((division) => [division.id, division.name])
        : []);
    const composed = (0, membership_change_1.composeProspectiveDirectory)({
        live,
        changes: overlay,
        divisionNames,
    });
    const toRow = (row) => ({
        id: row.membershipId,
        name: row.name,
        position: row.position,
        studyProgram: row.studyProgram,
        // Tanpa divisi ditampilkan "-", bukan Divisi fiktif "Non Staff".
        divisionName: row.divisionName ?? '-',
        proposed: row.proposed,
        live: row.live,
    });
    return {
        scope: {
            commissariatId: period.commissariatId,
            commissariatName: period.commissariat.name,
            periodId: period.id,
            periodLabel: period.label,
            lifecycleStatus: period.lifecycleStatus,
        },
        rows: composed.eligibleRows.map(toRow),
        pendingRows: composed.pendingRows.map((row) => ({
            ...toRow(row),
            reason: row.proposed
                ? 'Usulan belum diterbitkan, jadi belum akan muncul di direktori publik.'
                : 'Baris belum memenuhi syarat publik (harus Aktif dan Terbit).',
        })),
        counts: {
            /*
             * `livePublished` adalah jumlah baris yang SUDAH layak publik sekarang;
             * `pending` adalah jumlah baris yang terlihat operator tetapi belum akan
             * tampil. Keduanya dihitung dari komposisi, bukan dari jumlah baris
             * mentah, supaya angka di layar menjelaskan hasil akhir.
             */
            livePublished: composed.eligibleRows.filter((row) => row.live).length,
            proposedIncluded: overlay.length,
            pending: composed.pendingRows.length,
            notEligible: composed.notEligibleCount,
        },
        selection: {
            policy: input.changeIds?.length
                ? 'EXPLICIT_CHANGE_IDS'
                : 'ALL_OWN_SCOPE_ACTIVE_CHANGES',
            changeIds: composed.appliedChangeIds,
            warnings,
        },
    };
};
exports.readMembershipDirectoryPreview = readMembershipDirectoryPreview;
/* ------------------------------------------------------------------ *
 * Seam batch T08 (dipanggil DI DALAM transaksi luar)
 * ------------------------------------------------------------------ */
/**
 * Simpan usulan sebagai bagian dari transaksi batch impor yang sudah berjalan.
 *
 * Menerima `tx` eksplisit supaya T08 tidak perlu membuka transaksi bersarang
 * dan supaya lock Periode, klaim batch, promosi pemetaan, dan usulan anak
 * semuanya commit bersama. Baseline diambil dari baris yang dikunci di dalam
 * `tx` yang sama, bukan dari snapshot yang lebih tua.
 */
const saveMembershipChangeTx = async (tx, session, input) => {
    const membership = await lockMembershipRowTx(tx, input.membershipId);
    if (!membership)
        throw new api_error_1.ApiError('NOT_FOUND', 'Awardee tidak ditemukan.', 404);
    const divisionId = await resolveDivisionTx(tx, {
        divisionId: input.fields.divisionId,
        commissariatId: membership.commissariatId,
        periodId: membership.periodId,
    });
    const active = await tx.membershipChange.findFirst({
        where: {
            membershipId: membership.id,
            activeMembershipKey: { not: null },
            cancelledAt: null,
            supersededAt: null,
        },
        select: { id: true },
    });
    if (active)
        throw (0, membership_change_1.activeChangeConflict)('import');
    try {
        return await tx.membershipChange.create({
            data: {
                membershipId: membership.id,
                kind: input.kind,
                source: input.source,
                status: client_1.MembershipChangeStatus.DRAFT,
                sourceImportRowId: input.sourceImportRowId ?? null,
                activeMembershipKey: (0, membership_change_1.buildActiveMembershipKey)(membership.id),
                authorAccountId: session.cmsAccount.id,
                baselineContentVersion: membership.contentVersion,
                baselineSnapshot: (0, membership_change_1.buildMembershipBaselineSnapshot)(membership),
                name: input.fields.name,
                position: input.fields.position,
                studyProgram: input.fields.studyProgram,
                divisionId,
            },
            select: CHANGE_SELECT,
        });
    }
    catch (error) {
        if (isUniqueViolation(error, 'activeMembershipKey'))
            throw (0, membership_change_1.activeChangeConflict)('import');
        throw error;
    }
};
exports.saveMembershipChangeTx = saveMembershipChangeTx;
/** Ajukan kumpulan usulan batch di dalam transaksi luar. */
const submitMembershipChangesTx = async (tx, session, input) => {
    let submitted = 0;
    for (const changeId of input.changeIds) {
        const change = await tx.membershipChange.findUnique({
            where: { id: changeId },
            select: CHANGE_SELECT,
        });
        if (!change || change.status !== client_1.MembershipChangeStatus.DRAFT)
            throw new api_error_1.ApiError('CONFLICT', 'Batch impor berubah saat diajukan. Buat ulang pratinjau.', 409);
        (0, membership_change_1.assertSubmittableFields)({
            name: change.name,
            position: change.position,
            studyProgram: change.studyProgram,
        });
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeSubmitClaim)({
            changeId,
            expectedEditVersion: change.editVersion,
        }));
        if (claimed.count !== 1)
            throw new api_error_1.ApiError('CONFLICT', 'Batch impor berubah saat diajukan. Buat ulang pratinjau.', 409);
        submitted += 1;
    }
    return { submitted };
};
exports.submitMembershipChangesTx = submitMembershipChangesTx;
/**
 * Promosikan kumpulan usulan batch di dalam transaksi luar.
 *
 * Semua verifikasi baseline dilakukan SEBELUM klaim apa pun, sehingga satu
 * usulan yang usang membatalkan seluruh batch dan tidak ada penerbitan
 * sebagian.
 */
const approveMembershipChangesTx = async (tx, session, input) => {
    const prepared = [];
    for (const changeId of input.changeIds) {
        const { change, membership } = await loadChangeForMutationTx(tx, changeId, {
            lockMembership: true,
        });
        if (change.status !== client_1.MembershipChangeStatus.SUBMITTED)
            throw new api_error_1.ApiError('CONFLICT', 'Batch impor berubah saat disetujui. Muat ulang antrean persetujuan.', 409);
        const drift = (0, membership_change_1.detectBaselineDrift)({ change, current: membership });
        if (drift.stale)
            throw (0, membership_change_1.baselineStaleConflict)(drift.reasons);
        prepared.push({
            change,
            membership,
            divisionId: await resolveDivisionTx(tx, {
                divisionId: change.divisionId,
                commissariatId: membership.commissariatId,
                periodId: membership.periodId,
            }),
        });
    }
    let applied = 0;
    for (const item of prepared) {
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeDecisionClaim)({
            changeId: item.change.id,
            expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
            nextStatus: client_1.MembershipChangeStatus.APPROVED,
            expectedEditVersion: item.change.editVersion,
            reviewerAccountId: session.cmsAccount.id,
        }));
        if (claimed.count !== 1)
            throw new api_error_1.ApiError('CONFLICT', 'Batch impor berubah saat disetujui. Muat ulang antrean persetujuan.', 409);
        const promoted = await tx.membership.updateMany((0, membership_change_1.buildMembershipPromotionClaim)({
            membershipId: item.membership.id,
            expectedContentVersion: item.membership.contentVersion,
            fields: {
                name: item.change.name,
                position: item.change.position,
                studyProgram: item.change.studyProgram,
                divisionId: item.divisionId,
            },
        }));
        if (promoted.count !== 1)
            throw (0, membership_change_1.baselineStaleConflict)(['PROMOTION_CAS_FAILED']);
        applied += 1;
    }
    return { applied };
};
exports.approveMembershipChangesTx = approveMembershipChangesTx;
/**
 * Batalkan kumpulan usulan (mis. batch ditolak/ditinggalkan).
 *
 * Hanya melepas klaim dan menandai batal; baris `Membership` tidak pernah
 * dihapus atau diubah statusnya.
 */
const cancelMembershipChangesTx = async (tx, session, input) => {
    const reason = (0, membership_change_1.normalizeChangeReason)(input.reason, 'cancellationReason');
    let cancelled = 0;
    for (const changeId of input.changeIds) {
        const change = await tx.membershipChange.findUnique({
            where: { id: changeId },
            select: CHANGE_SELECT,
        });
        if (!change || !(0, membership_change_1.isCancellableChangeStatus)(change.status))
            continue;
        const claimed = await tx.membershipChange.updateMany((0, membership_change_1.buildMembershipChangeCancelClaim)({
            changeId,
            expectedStatus: change.status,
            reason,
        }));
        cancelled += claimed.count;
    }
    return { cancelled };
};
exports.cancelMembershipChangesTx = cancelMembershipChangesTx;
/* ------------------------------------------------------------------ *
 * Integrasi inventaris & resolusi penutupan Periode
 * ------------------------------------------------------------------ */
/** Kind inventaris/resolusi untuk usulan Awardee. */
exports.MEMBERSHIP_CHANGE_WORK_KIND = 'membershipChange';
/**
 * Hitungan usulan aktif untuk inventaris penutupan.
 *
 * `periodClosureInventory` sudah menghitung Membership berstatus
 * `DRAFT/SUBMITTED/APPROVED/REJECTED`. Usulan atas baris yang BELUM terbit
 * sudah terwakili di hitungan itu (baris penampungnya yang berstatus draft),
 * jadi provider ini sengaja hanya menghitung usulan atas baris yang SUDAH
 * terbit — kalau tidak, satu pekerjaan akan terhitung dua kali dan angka
 * penutupan membengkak.
 *
 * `count` dan `records` dihitung dari SATU pembacaan yang sama, karena
 * `periodClosureInventory` menolak (fail closed) provider yang melaporkan
 * jumlah berbeda dari rinciannya.
 */
const membershipChangeClosureInventory = async (db, periodId) => {
    const activeChanges = await db.membershipChange.findMany({
        where: {
            membership: { periodId },
            status: { in: [...membership_change_1.ACTIVE_CHANGE_STATUSES] },
            cancelledAt: null,
            supersededAt: null,
        },
        select: {
            id: true,
            membershipId: true,
            status: true,
            name: true,
            membership: { select: { publicationStatus: true, name: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const overPublished = activeChanges.filter((change) => change.membership.publicationStatus === client_1.PublicationStatus.PUBLISHED);
    return [
        {
            key: 'membershipChanges',
            label: 'Usulan perubahan Awardee pada entri terbit',
            count: overPublished.length,
            kind: exports.MEMBERSHIP_CHANGE_WORK_KIND,
            records: overPublished.map((change) => ({
                id: change.id,
                label: change.name || change.membership.name,
                status: change.status,
            })),
        },
    ];
};
exports.membershipChangeClosureInventory = membershipChangeClosureInventory;
/**
 * Resolver pembatalan usulan untuk `resolvePeriodWork`.
 *
 * SIAP PAKAI, tetapi **sengaja tidak didaftarkan otomatis** oleh modul ini.
 * Alasannya konkret: uji lifecycle milik T02 (yang sudah terdaftar di runner)
 * menegaskan `membershipChange` masih merupakan kind TIDAK DIKENAL pada titik
 * itu, lalu mendaftarkan resolver berbentuk-T07 sendiri untuk membuktikan seam
 * generiknya bekerja. Pendaftaran otomatis dari sini akan membuat uji itu
 * gagal karena kind-nya sudah terdaftar.
 *
 * Dampak sementara yang harus disadari: sampai resolver ini terdaftar,
 * rincian usulan muncul di inventaris dengan `resolvable: false`. Blocker tetap
 * TERLIHAT dan penutupan tetap ditolak (tidak ada yang hilang diam-diam), tetapi
 * Admin harus menyelesaikannya dari layar modul Awardee (tombol "Batalkan" dan
 * "Arsipkan") alih-alih dari layar penutupan.
 *
 * Penyambungan satu baris (milik koordinator, bukan berkas T07):
 *   registerPeriodWorkResolver(MEMBERSHIP_CHANGE_WORK_KIND, membershipChangeWorkResolver);
 *
 * Resolver ini HANYA membatalkan usulan: baris `Membership` live tidak pernah
 * diubah, diarsipkan, atau dihapus — sesuai aturan bahwa penyelesaian
 * pekerjaan terbengkalai tidak boleh menyentuh data terbit.
 */
exports.membershipChangeWorkResolver = {
    statuses: [
        client_1.MembershipChangeStatus.DRAFT,
        client_1.MembershipChangeStatus.SUBMITTED,
    ],
    entity: 'MEMBERSHIP_CHANGE',
    async resolve(input) {
        const before = await input.db.membershipChange.findFirst({
            where: { id: input.id, membership: { periodId: input.periodId } },
            select: {
                status: true,
                name: true,
                membershipId: true,
                membership: { select: { publicationStatus: true } },
            },
        });
        if (!before)
            return { changed: 0 };
        /*
         * Pembatalan memakai CAS status: dua admin yang membatalkan bersamaan
         * menghasilkan satu perubahan. `activeMembershipKey` dilepas supaya
         * Membership dapat diusulkan lagi sesudahnya.
         */
        const changed = (await input.db.membershipChange.updateMany({
            where: {
                id: input.id,
                status: {
                    in: [
                        client_1.MembershipChangeStatus.DRAFT,
                        client_1.MembershipChangeStatus.SUBMITTED,
                    ],
                },
                membership: { periodId: input.periodId },
            },
            data: {
                status: client_1.MembershipChangeStatus.CANCELLED,
                cancellationReason: input.reason,
                cancelledAt: new Date(),
                activeMembershipKey: null,
            },
        })).count;
        return {
            changed,
            before,
            after: { status: client_1.MembershipChangeStatus.CANCELLED },
            nextStatus: client_1.MembershipChangeStatus.CANCELLED,
        };
    },
};
/**
 * Daftar usulan aktif satu Periode (dipakai laporan dan diagnostik).
 *
 * Setiap baris membawa `id` usulan yang benar-benar dapat ditindaklanjuti,
 * bukan sekadar angka.
 */
const listActiveMembershipChangesForPeriod = async (db, periodId) => db.membershipChange.findMany({
    where: {
        membership: { periodId },
        status: { in: [...membership_change_1.ACTIVE_CHANGE_STATUSES] },
        cancelledAt: null,
        supersededAt: null,
    },
    select: {
        id: true,
        membershipId: true,
        status: true,
        kind: true,
        name: true,
        submittedAt: true,
        updatedAt: true,
        membership: {
            select: {
                publicationStatus: true,
                name: true,
                periodId: true,
            },
        },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
});
exports.listActiveMembershipChangesForPeriod = listActiveMembershipChangesForPeriod;
/**
 * Pasang provider inventaris penutupan.
 *
 * Dipanggil SEKALI saat modul dimuat (lihat pemanggilan di akhir berkas).
 * Tanpa ini, penutupan Periode tidak akan pernah melihat usulan Awardee yang
 * menggantung, sehingga periode dapat ditutup sementara usulan masih hidup.
 * Uji lifecycle T02 bergantung pada pendaftaran saat pemuatan modul ini.
 */
let inventoryRegistered = false;
const registerMembershipChangeInventory = () => {
    if (inventoryRegistered)
        return false;
    inventoryRegistered = true;
    (0, period_lifecycle_service_1.registerPeriodInventoryProvider)('membership-changes', exports.membershipChangeClosureInventory);
    return true;
};
exports.registerMembershipChangeInventory = registerMembershipChangeInventory;
/** Hanya untuk uji: apakah provider sudah terpasang pada proses ini. */
const isMembershipChangeInventoryRegistered = () => inventoryRegistered;
exports.isMembershipChangeInventoryRegistered = isMembershipChangeInventoryRegistered;
// Efek samping pemuatan modul: penutupan Periode selalu melihat usulan Awardee,
// bahkan ketika tidak ada satu pun permintaan HTTP menyentuh modul ini.
(0, exports.registerMembershipChangeInventory)();
