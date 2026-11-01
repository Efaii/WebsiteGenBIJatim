"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.blocksPeriodClosure = exports.accountRequestCancellableStatuses = exports.registerAccountRequestHooks = exports.accountRequestReadinessFacts = exports.resolveAccountRequestWork = exports.accountRequestClosureInventory = exports.decideAccountRequest = exports.readRequest = exports.lockRequestRow = exports.listAccountRequestQueue = exports.listOwnAccountRequests = exports.submitDivisionAccountRequest = exports.rehydrate = exports.deliveryFactsFor = exports.viewOf = exports.factOf = exports.requestDb = exports.ACCOUNT_REQUEST_WORK_KIND = exports.ACCOUNT_REQUEST_INVENTORY_KEY = exports.PENDING_ACCOUNT_REQUEST_STATUSES = exports.OPERATION_KIND = exports.REQUEST_VIEW_INCLUDE = exports.REQUEST_SELECT = exports.accountRequestDelegate = void 0;
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
const credential_delivery_service_1 = require("./credential-delivery.service");
const cms_account_provisioning_service_1 = require("./cms-account-provisioning.service");
const account_scope_1 = require("../domain/account-scope");
const account_request_1 = require("../domain/account-request");
Object.defineProperty(exports, "blocksPeriodClosure", { enumerable: true, get: function () { return account_request_1.blocksPeriodClosure; } });
const period_lifecycle_service_1 = require("./period-lifecycle.service");
const division_master_service_1 = require("./division-master.service");
const accountRequestDelegate = (db) => db.accountRequest;
exports.accountRequestDelegate = accountRequestDelegate;
/**
 * Bentuk `select` bersama baris pengajuan. Diekspor supaya modul lain membaca
 * kolom yang sama (termasuk `targetAccountId` milik kind reset) dan tidak ada
 * dua bentuk seleksi yang dapat menyimpang.
 */
exports.REQUEST_SELECT = {
    id: true,
    kind: true,
    status: true,
    requesterAccountId: true,
    /*
     * Akun yang direset; hanya terisi untuk kind reset.
     *
     * Kolom ini WAJIB ada di sini: `listOwnResetTargets` mengelompokkan riwayat
     * per akun target lewat `row.targetAccountId`, dan melewati baris yang
     * kosong. Tanpa kolom ini setiap baris dilewati, sehingga panel pengaju
     * selalu menampilkan "Belum pernah diminta" dan tidak pernah menawarkan
     * penyerahan kredensial — walau barisnya ada dan sudah disetujui.
     */
    targetAccountId: true,
    commissariatId: true,
    periodId: true,
    divisionId: true,
    requestedRole: true,
    reviewedByAccountId: true,
    reviewedAt: true,
    rejectionReason: true,
    cancellationReason: true,
    cancelledAt: true,
    activeRequestKey: true,
    requestKey: true,
    resultingAccountId: true,
    submittedAt: true,
    createdAt: true,
    updatedAt: true,
};
exports.REQUEST_VIEW_INCLUDE = {
    commissariat: { select: { id: true, name: true, slug: true } },
    period: { select: { id: true, label: true, lifecycleStatus: true, closedAt: true } },
    division: { select: { id: true, name: true } },
    requester: { select: { id: true, user: { select: { username: true, name: true } } } },
    reviewer: { select: { id: true, user: { select: { username: true, name: true } } } },
    resultingAccount: {
        select: {
            id: true,
            status: true,
            mustChangePassword: true,
            passwordChangedAt: true,
            user: { select: { username: true } },
        },
    },
};
exports.OPERATION_KIND = {
    requestAccount: 'ACCOUNT_REQUEST_CREATE',
    approveRequest: 'ACCOUNT_REQUEST_APPROVE',
    rejectRequest: 'ACCOUNT_REQUEST_REJECT',
};
/** Status pengajuan yang masih menahan penutupan Periode. */
exports.PENDING_ACCOUNT_REQUEST_STATUSES = [account_request_1.ACCOUNT_REQUEST_STATUS.pending];
/** Kunci inventaris penutupan; milik tiket ini dan tidak boleh dipakai ulang. */
exports.ACCOUNT_REQUEST_INVENTORY_KEY = 'account-requests';
/** Kind resolver untuk `POST /periods/:id/resolve-work`. */
exports.ACCOUNT_REQUEST_WORK_KIND = 'accountRequest';
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const validationError = (message, fields) => new api_error_1.ApiError('VALIDATION_ERROR', message, 400, fields);
const isUniqueViolation = (error, target) => {
    if (typeof error !== 'object' || error === null)
        return false;
    const candidate = error;
    if (candidate.code !== 'P2002')
        return false;
    if (!target)
        return true;
    const raw = candidate.meta?.target;
    const fields = Array.isArray(raw) ? raw.map(String) : [String(raw ?? '')];
    return fields.some((field) => field.includes(target));
};
/* ------------------------------------------------------------------------- *
 * Pembacaan bersama
 * ------------------------------------------------------------------------- */
const requestDb = (db) => db;
exports.requestDb = requestDb;
const factOf = (row, delivery) => ({
    requestId: row.id,
    kind: row.kind,
    status: row.status,
    statusLabel: (0, account_request_1.accountRequestStatusLabel)(row.status),
    // Fakta terpisah: approval tidak pernah berarti kredensial sudah tersedia.
    credentialStatus: delivery?.status ?? 'NONE',
    firstLogin: row.resultingAccount
        ? {
            mustChangePassword: row.resultingAccount.mustChangePassword,
            passwordChangedAt: row.resultingAccount.passwordChangedAt?.toISOString() ?? null,
        }
        : null,
    rejectionReason: row.rejectionReason,
    cancellationReason: row.cancellationReason,
    submittedAt: row.submittedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    resultingAccount: row.resultingAccount
        ? {
            id: row.resultingAccount.id,
            username: row.resultingAccount.user.username,
            status: row.resultingAccount.status,
        }
        : null,
    deliveryId: delivery?.id ?? null,
    deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
    disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
    retriesRemaining: delivery
        ? Math.max(0, credential_delivery_service_1.MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
        : null,
    /*
     * Boleh dibuka SEKARANG oleh pengaju: statusnya masih dapat ditampilkan DAN
     * delivery ini memang menamai pengaju — sebagai penerima, atau sebagai
     * pembuatnya (Admin yang juga menyetujui sendiri pengajuannya).
     *
     * Sebelumnya flag ini HANYA melihat status, sehingga tombol "Serahkan
     * kredensial" ditawarkan ke pengaju untuk delivery yang penerimanya Admin
     * penyetuju — dan setiap klik dijawab 403 FORBIDDEN.
     */
    disclosable: (delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING') &&
        (delivery?.recipientAccountId === row.requesterAccountId ||
            delivery?.createdByAccountId === row.requesterAccountId),
});
exports.factOf = factOf;
const viewOf = (row, delivery) => ({
    ...(0, exports.factOf)(row, delivery),
    scope: {
        commissariat: row.commissariat,
        period: {
            id: row.period.id,
            label: row.period.label,
            lifecycleStatus: row.period.lifecycleStatus,
            closedAt: row.period.closedAt?.toISOString() ?? null,
        },
        division: row.division,
    },
    requester: row.requester
        ? {
            accountId: row.requester.id,
            username: row.requester.user.username,
            name: row.requester.user.name,
        }
        : null,
    reviewer: row.reviewer
        ? {
            accountId: row.reviewer.id,
            username: row.reviewer.user.username,
            name: row.reviewer.user.name,
        }
        : null,
    requestedRole: row.requestedRole,
    ageHours: Math.max(0, Math.floor((Date.now() - row.submittedAt.getTime()) / 3600000)),
});
exports.viewOf = viewOf;
/**
 * Metadata delivery terbaru untuk akun hasil sekumpulan pengajuan.
 *
 * Angka batas retry diambil dari T04 (`MAX_SAME_SESSION_DISCLOSURES`), tidak
 * disalin, sehingga tidak ada dua sumber kebenaran untuk batas yang sama.
 */
const deliveryFactsFor = async (db, rows) => {
    const map = new Map();
    const targetIds = rows
        .map((row) => row.resultingAccountId)
        .filter((id) => typeof id === 'string' && id.length > 0);
    if (targetIds.length === 0)
        return map;
    const latest = await (0, credential_delivery_service_1.latestDeliveryStatusByTarget)(db, targetIds);
    for (const row of rows) {
        if (!row.resultingAccountId)
            continue;
        const delivery = latest.get(row.resultingAccountId);
        if (!delivery)
            continue;
        map.set(row.id, {
            id: delivery.id,
            status: delivery.status,
            expiresAt: delivery.expiresAt,
            disclosureExpiresAt: delivery.disclosureExpiresAt,
            retryCount: delivery.retryCount,
            recipientAccountId: delivery.recipientAccountId,
            createdByAccountId: delivery.createdByAccountId,
        });
    }
    return map;
};
exports.deliveryFactsFor = deliveryFactsFor;
/** Baca ulang satu pengajuan sebagai tampilan lengkap. */
const rehydrate = async (db, requestId) => {
    const row = await (0, exports.requestDb)(db).accountRequest.findUnique({
        where: { id: requestId },
        select: { ...exports.REQUEST_SELECT, ...exports.REQUEST_VIEW_INCLUDE },
    });
    if (!row)
        throw new api_error_1.ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
    const facts = await (0, exports.deliveryFactsFor)(db, [row]);
    return (0, exports.viewOf)(row, facts.get(row.id) ?? null);
};
exports.rehydrate = rehydrate;
const readStoredPayload = async (db, requestKey) => (await (0, exports.requestDb)(db).accountRequest.findUnique({
    where: { requestKey },
    select: {
        id: true,
        kind: true,
        commissariatId: true,
        periodId: true,
        divisionId: true,
        requestedRole: true,
        targetAccountId: true,
    },
}));
/** Pemetaan masalah pengajuan ke kode HTTP, pesan, dan field yang dapat ditindak. */
const SUBMISSION_OUTCOME = {
    REQUESTER_ROLE: { code: 'FORBIDDEN', status: 403, field: 'role' },
    REQUESTED_ROLE_NOT_REQUESTABLE: { code: 'VALIDATION_ERROR', status: 400, field: 'requestedRole' },
    REQUESTED_ROLE_ESCALATION: { code: 'FORBIDDEN', status: 403, field: 'requestedRole' },
    SELF_REQUEST: { code: 'FORBIDDEN', status: 403, field: 'divisionId' },
    SCOPE_OUTSIDE_ASSIGNMENT: { code: 'FORBIDDEN', status: 403, field: 'scope' },
    DIVISION_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'divisionId' },
    OPERATION_KEY_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'operationKey' },
};
/**
 * Ajukan akun Sekretaris divisi untuk satu Divisi.
 *
 * Idempotensi: `requestKey` (hash kunci operasi dari client) unik, jadi
 * percobaan ulang setelah koneksi ambigu mengembalikan pengajuan yang SAMA.
 * Duplikasi: `activeRequestKey` unik adalah arbitrase "satu pengajuan menunggu
 * per scope"; pre-check hanya membuat pesannya lebih ramah.
 */
const submitDivisionAccountRequest = async (session, body) => {
    const operationKey = text(body.operationKey);
    const requestedRole = text(body.requestedRole) || client_1.CmsRole.SEKRETARIS_DIVISI;
    const assignment = session.cmsAccount.assignments[0] ?? null;
    const inspection = (0, account_request_1.inspectAccountRequestSubmission)({
        requesterRole: session.cmsAccount.role,
        requestedRole,
        assignment: assignment?.commissariatId && assignment.periodId
            ? {
                commissariatId: assignment.commissariatId,
                periodId: assignment.periodId,
                divisionId: assignment.divisionId ?? null,
            }
            : null,
        requested: {
            commissariatId: typeof body.commissariatId === 'string' ? body.commissariatId : null,
            periodId: typeof body.periodId === 'string' ? body.periodId : null,
            divisionId: typeof body.divisionId === 'string' ? body.divisionId : null,
        },
        requesterScopeKey: assignment?.commissariatId && assignment.periodId
            ? (0, account_scope_1.computeActiveScopeKey)(session.cmsAccount.role, {
                commissariatId: assignment.commissariatId,
                periodId: assignment.periodId,
                divisionId: assignment.divisionId ?? null,
            })
            : null,
        operationKey,
    });
    if (inspection.problem) {
        const outcome = SUBMISSION_OUTCOME[inspection.problem];
        throw new api_error_1.ApiError(outcome.code, account_request_1.ACCOUNT_REQUEST_SUBMISSION_MESSAGES[inspection.problem], outcome.status, { [outcome.field]: [inspection.problem] });
    }
    const scope = inspection.scope;
    const requestKey = (0, credential_delivery_service_1.hashOperationKey)(operationKey);
    const activeRequestKey = (0, account_request_1.computeActiveRequestKey)({
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        ...scope,
        requestedRole,
    });
    /** Payload yang diminta SEKARANG; dibandingkan dengan baris tersimpan. */
    const payload = {
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        divisionId: scope.divisionId,
        requestedRole,
        targetAccountId: null,
    };
    const pendingConflict = (divisionName) => new api_error_1.ApiError('CONFLICT', `Sudah ada pengajuan akun yang belum diputuskan untuk Divisi "${divisionName}" pada periode ini. Tunggu keputusan Admin atau gunakan pengajuan yang ada; pengajuan ganda tidak dibuat.`, 409, { divisionId: ['REQUEST_ALREADY_PENDING'] });
    /**
     * Kunci operasi yang sama untuk PAYLOAD BERBEDA adalah konflik nyata, bukan
     * replay. Kunci operasi identik dengan payload identik tetap replay 200.
     */
    const payloadConflict = () => new api_error_1.ApiError('CONFLICT', 'Kunci operasi ini sudah dipakai untuk permintaan yang berbeda. Muat ulang halaman lalu ulangi dengan kunci operasi baru.', 409, { operationKey: ['OPERATION_KEY_REUSED'] });
    /** Replay hanya sah bila baris tersimpan memuat permintaan yang identik. */
    const replayOrConflict = async (db, stored) => {
        if (!(0, account_request_1.isSameAccountRequestPayload)(payload, stored))
            throw payloadConflict();
        return { request: await (0, exports.rehydrate)(db, stored.id), replayed: true };
    };
    try {
        return await prisma_1.prisma.$transaction(async (tx) => {
            /*
             * Kunci baris Periode diambil di transaksi yang sama dengan pembuatan
             * pengajuan: pengajuan tidak boleh lahir pada periode yang baru saja
             * ditutup. Guard T02 dipakai apa adanya, bukan disalin.
             */
            const period = await (0, period_lifecycle_service_1.assertPeriodOpen)(scope.periodId, tx);
            if (period.commissariatId !== scope.commissariatId)
                throw validationError('Periode tersebut bukan milik Komisariat penugasan akun ini.', {
                    periodId: ['INVALID_SCOPE'],
                });
            const division = await tx.division.findFirst({
                where: {
                    id: scope.divisionId,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                },
                select: { id: true, name: true },
            });
            if (!division)
                throw validationError('Divisi tidak termasuk Komisariat–Periode penugasan akun ini.', {
                    divisionId: ['INVALID_DIVISION'],
                });
            // Pemutaran ulang kunci operasi: kembalikan pengajuan yang SAMA.
            const replay = await readStoredPayload(tx, requestKey);
            if (replay)
                return replayOrConflict(tx, replay);
            const pending = await (0, exports.requestDb)(tx).accountRequest.findUnique({
                where: { activeRequestKey },
                select: { id: true },
            });
            if (pending)
                throw pendingConflict(division.name);
            const created = (await (0, exports.accountRequestDelegate)(tx).create({
                data: {
                    kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
                    status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    requesterAccountId: session.cmsAccount.id,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                    divisionId: scope.divisionId,
                    requestedRole,
                    activeRequestKey,
                    requestKey,
                },
                select: { id: true },
            }));
            await tx.auditEvent.create({
                data: {
                    cmsAccountId: session.cmsAccount.id,
                    action: 'ACCOUNT_REQUEST_SUBMITTED',
                    entity: 'ACCOUNT_REQUEST',
                    entityId: created.id,
                    newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                    divisionId: scope.divisionId,
                    metadata: {
                        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
                        requestedRole,
                        divisionName: division.name,
                        // Rahasia tidak pernah masuk audit; hanya hash identitas permintaan.
                        operationKeyHash: requestKey,
                    },
                },
            });
            return { request: await (0, exports.rehydrate)(tx, created.id), replayed: false };
        });
    }
    catch (error) {
        /*
         * Balapan: dua permintaan paralel dengan kunci operasi yang sama, atau dua
         * pengajuan menunggu untuk scope yang sama. Pemenang ditentukan index unik;
         * yang kalah membaca ulang hasilnya dan tidak pernah membuat baris kedua.
         *
         * URUTAN PEMERIKSAAN PENTING. Constraint mana yang ditabrak pelari kedua
         * bergantung pada urutan pemeriksaan di MySQL, bukan pada jenis balapannya:
         * pada submit PERTAMA untuk sebuah scope, dua permintaan identik dapat
         * menabrak `activeRequestKey` lebih dulu. Karena itu `requestKey` diperiksa
         * di kedua cabang sebelum melaporkan konflik: kunci operasi yang sama dengan
         * payload identik harus SELALU menjadi replay `200` — itulah arti
         * idempotensi, dan percobaan ulang jaringan yang sah tidak boleh menerima
         * 409.
         */
        if (isUniqueViolation(error, 'requestKey')) {
            const existing = await readStoredPayload(prisma_1.prisma, requestKey);
            if (existing)
                return replayOrConflict(prisma_1.prisma, existing);
        }
        if (isUniqueViolation(error, 'activeRequestKey')) {
            const sameOperation = await readStoredPayload(prisma_1.prisma, requestKey);
            if (sameOperation)
                return replayOrConflict(prisma_1.prisma, sameOperation);
            const existing = await (0, exports.requestDb)(prisma_1.prisma).accountRequest.findUnique({
                where: { activeRequestKey },
                select: { id: true, division: { select: { name: true } } },
            });
            if (existing)
                throw pendingConflict(existing.division.name);
        }
        throw error;
    }
};
exports.submitDivisionAccountRequest = submitDivisionAccountRequest;
/* ------------------------------------------------------------------------- *
 * 2. Daftar milik Sekretaris umum
 * ------------------------------------------------------------------------- */
/**
 * Daftar Divisi pada penugasan pengaju beserta status pengajuannya.
 *
 * Scope diturunkan dari penugasan akun, bukan dari query: daftar ini tidak dapat
 * dipakai untuk mengintip Divisi atau pengajuan Komisariat lain.
 */
const listOwnAccountRequests = async (session) => {
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.commissariatId || !assignment.periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);
    const commissariatId = assignment.commissariatId;
    const periodId = assignment.periodId;
    const [commissariat, period, divisions, rows, accountRows] = await Promise.all([
        prisma_1.prisma.commissariat.findUnique({
            where: { id: commissariatId },
            select: { id: true, name: true, slug: true },
        }),
        prisma_1.prisma.period.findUnique({
            where: { id: periodId },
            select: { id: true, label: true, lifecycleStatus: true, closedAt: true },
        }),
        prisma_1.prisma.division.findMany({
            where: { commissariatId, periodId },
            select: { id: true, name: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.findMany({
            where: { commissariatId, periodId, kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount },
            select: { ...exports.REQUEST_SELECT, ...exports.REQUEST_VIEW_INCLUDE },
            orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        }),
        prisma_1.prisma.cmsAssignment.findMany({
            where: {
                commissariatId,
                periodId,
                active: true,
                cmsAccount: { status: 'ACTIVE', role: client_1.CmsRole.SEKRETARIS_DIVISI },
            },
            select: { divisionId: true },
        }),
    ]);
    if (!commissariat)
        throw new api_error_1.ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
    if (!period)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    const facts = await (0, exports.deliveryFactsFor)(prisma_1.prisma, rows);
    const historyByDivision = new Map();
    for (const row of rows) {
        const list = historyByDivision.get(row.divisionId) ?? [];
        list.push((0, exports.factOf)(row, facts.get(row.id) ?? null));
        historyByDivision.set(row.divisionId, list);
    }
    const withAccount = new Set(accountRows.map((row) => row.divisionId).filter((id) => Boolean(id)));
    const listRows = divisions.map((division) => {
        const history = historyByDivision.get(division.id) ?? [];
        return {
            division,
            request: history.find((item) => item.status === account_request_1.ACCOUNT_REQUEST_STATUS.pending) ?? null,
            history,
        };
    });
    const countOf = (status) => rows.filter((row) => row.status === status).length;
    const closed = period.lifecycleStatus !== 'OPEN';
    const canRequestRole = session.cmsAccount.role === client_1.CmsRole.SEKRETARIS_UMUM;
    let loginUrl = null;
    try {
        loginUrl = (0, credential_delivery_config_1.loadCredentialDeliveryConfig)().loginUrl;
    }
    catch {
        // Konfigurasi belum lengkap: URL login hanya tampilan, bukan rahasia.
        loginUrl = null;
    }
    return {
        generatedAt: new Date().toISOString(),
        scope: {
            commissariat,
            period: {
                id: period.id,
                label: period.label,
                lifecycleStatus: period.lifecycleStatus,
                closedAt: period.closedAt?.toISOString() ?? null,
            },
        },
        canRequest: !closed && canRequestRole,
        blockedReason: closed
            ? account_request_1.ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE
            : canRequestRole
                ? null
                : account_request_1.ACCOUNT_REQUEST_SUBMISSION_MESSAGES.REQUESTER_ROLE,
        divisionsWithoutAccount: divisions
            .filter((division) => !withAccount.has(division.id))
            .map((division) => division.name),
        loginUrl,
        rows: listRows,
        summary: {
            total: rows.length,
            withoutRequest: listRows.filter((row) => row.history.length === 0).length,
            pending: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.pending),
            approved: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.approved),
            rejected: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.rejected),
            cancelled: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.cancelled),
        },
    };
};
exports.listOwnAccountRequests = listOwnAccountRequests;
/* ------------------------------------------------------------------------- *
 * 3. Antrean review Admin Global
 * ------------------------------------------------------------------------- */
/**
 * Antrean review lintas scope untuk Admin Global.
 *
 * Admin Global memang tidak ter-scope, jadi filter di sini benar-benar hanya
 * mempersempit tampilan; keputusan tetap divalidasi ulang di dalam transaksi.
 */
const listAccountRequestQueue = async (query) => {
    const status = text(query.status);
    const commissariatId = text(query.commissariatId);
    const periodId = text(query.periodId);
    if (status &&
        !Object.values(account_request_1.ACCOUNT_REQUEST_STATUS).includes(status))
        throw validationError('Status pengajuan tidak dikenal.', { status: ['INVALID_STATUS'] });
    const where = { kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount };
    if (status)
        where.status = status;
    if (commissariatId)
        where.commissariatId = commissariatId;
    if (periodId)
        where.periodId = periodId;
    const scopeWhere = { kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount };
    const [rows, pending, approved, rejected, cancelled] = await Promise.all([
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.findMany({
            where,
            select: { ...exports.REQUEST_SELECT, ...exports.REQUEST_VIEW_INCLUDE },
            // Paling lama menunggu lebih dulu: antrean review yang adil.
            orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
            take: 500,
        }),
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.pending },
        }),
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.approved },
        }),
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected },
        }),
        (0, exports.requestDb)(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.cancelled },
        }),
    ]);
    const facts = await (0, exports.deliveryFactsFor)(prisma_1.prisma, rows);
    return {
        generatedAt: new Date().toISOString(),
        filters: {
            status: status || null,
            commissariatId: commissariatId || null,
            periodId: periodId || null,
        },
        counts: { pending, approved, rejected, cancelled },
        items: rows.map((row) => (0, exports.viewOf)(row, facts.get(row.id) ?? null)),
    };
};
exports.listAccountRequestQueue = listAccountRequestQueue;
const lockRequestRow = async (db, requestId) => {
    // Kunci baris pengajuan: hanya satu keputusan yang boleh menang.
    const rows = await db.$queryRaw `
    SELECT id FROM account_request WHERE id = ${requestId} FOR UPDATE
  `;
    if (!rows[0])
        throw new api_error_1.ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
};
exports.lockRequestRow = lockRequestRow;
const readRequest = async (db, requestId) => {
    const row = await (0, exports.requestDb)(db).accountRequest.findUnique({
        where: { id: requestId },
        select: { ...exports.REQUEST_SELECT, ...exports.REQUEST_VIEW_INCLUDE },
    });
    if (!row)
        throw new api_error_1.ApiError('NOT_FOUND', 'Pengajuan akun tidak ditemukan.', 404);
    return row;
};
exports.readRequest = readRequest;
/**
 * Kunci scope operasional yang akan dipegang akun hasil persetujuan. Dipakai
 * untuk menolak persetujuan saat scope itu sudah punya akun aktif, dengan pesan
 * yang lebih ramah daripada galat index unik T04 (aturannya sama).
 */
const scopeKeyForRequest = (row) => (0, account_scope_1.computeActiveScopeKey)(client_1.CmsRole.SEKRETARIS_DIVISI, {
    commissariatId: row.commissariatId,
    periodId: row.periodId,
    divisionId: row.divisionId,
});
const findActiveScopeHolder = async (db, scopeKey, row) => {
    const byKey = await db.cmsAssignment.findFirst({
        where: { activeScopeKey: scopeKey },
        select: { cmsAccountId: true },
    });
    if (byKey)
        return byKey;
    // Baris warisan yang belum di-backfill tetap tertangkap lewat tuple scope.
    return db.cmsAssignment.findFirst({
        where: {
            active: true,
            commissariatId: row.commissariatId,
            periodId: row.periodId,
            divisionId: row.divisionId,
            cmsAccount: { role: client_1.CmsRole.SEKRETARIS_DIVISI, status: 'ACTIVE' },
        },
        select: { cmsAccountId: true },
    });
};
/**
 * Username kandidat untuk akun Divisi baru.
 *
 * Deterministik dari slug Komisariat + Divisi + Periode, lalu diperiksa
 * terhadap `User` yang sudah ada. Bentuk akhirnya tetap divalidasi
 * `assertUsernameShape` milik T04 di dalam primitif provisioning.
 */
const nextDivisionUsername = async (db, row) => {
    const slug = (value) => value
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 18) || 'divisi';
    const komSlug = slug(row.commissariat.slug || row.commissariat.name);
    const periodSlug = slug(row.period.label);
    const divisionSlug = slug(row.division.name);
    const base = `${komSlug}-${divisionSlug}-${periodSlug}`.replace(/-+/g, '-').slice(0, 26);
    for (let suffix = 0; suffix < 50; suffix += 1) {
        const candidate = suffix === 0 ? base : `${base}-${suffix + 1}`;
        const taken = await db.user.findUnique({
            where: { username: candidate },
            select: { id: true },
        });
        if (!taken)
            return candidate;
    }
    throw new api_error_1.ApiError('CONFLICT', 'Tidak ada username bebas yang dapat dibentuk untuk akun Divisi ini. Perbaiki nama Divisi, atau minta Admin Global membuat akunnya langsung dari halaman Akun Operator.', 409, { divisionId: ['USERNAME_EXHAUSTED'] });
};
/**
 * Input provisioning untuk satu pengajuan, memakai kontrak `ProvisionInput` T04.
 *
 * Kunci operasi DETERMINISTIK per pengajuan: seluruh percobaan ulang persetujuan
 * memakai klaim `AccountOperation` yang sama, sehingga T04 memutar akun yang
 * sudah dibuat alih-alih membuat akun kedua. `fingerprintParts` dibangun dengan
 * helper T04 yang sama seperti jalur HTTP, supaya fingerprint kedua jalur tidak
 * dapat menyimpang.
 */
const provisionInputFor = (session, row, username) => {
    const fields = {
        role: client_1.CmsRole.SEKRETARIS_DIVISI,
        username,
        name: `Sekretaris Divisi ${row.division.name}`,
        commissariatId: row.commissariatId,
        periodId: row.periodId,
        divisionId: row.divisionId,
        operationKey: `${exports.OPERATION_KIND.approveRequest}:${row.id}`,
    };
    return {
        actorAccountId: session.cmsAccount.id,
        actorSessionId: session.id,
        /*
         * Kredensial hasil persetujuan diserahkan oleh PENGAJU, bukan oleh Admin
         * yang menyetujui: Sekretaris umum pengajulah yang menyerahkan kata sandi
         * sementara ke sekretaris divisi (langkah runbook). Admin penyetuju tetap
         * dapat membukanya karena ia tercatat sebagai pembuat delivery.
         */
        recipientAccountId: row.requesterAccountId,
        ...fields,
        fingerprintParts: (0, cms_account_provisioning_service_1.createFingerprintParts)(fields),
    };
};
/**
 * Setujui atau tolak satu pengajuan.
 *
 * SELURUH keputusan berada dalam SATU transaksi. Pada persetujuan, transaksi itu
 * juga menjalankan primitif provisioning T04 (`provisionSecretaryAccountTx`)
 * sehingga keputusan dan pembuatan akun tidak dapat terpisah: bila salah satu
 * langkah gagal, penggulungan transaksi membatalkan keputusan, akun, penugasan,
 * dan delivery sekaligus. Tidak ada pengajuan APPROVED tanpa akun yang dapat
 * dipulihkan, dan tidak ada akun tanpa pengajuan APPROVED.
 *
 * Fakta scope dibaca ULANG di dalam transaksi: periode ditutup, Divisi berubah,
 * atau pengaju kehilangan penugasan setelah pengajuan dibuat semuanya terlihat di
 * sini — persetujuan tidak pernah memakai snapshot lama.
 *
 * Penolakan memakai jalur transaksi yang sama tanpa langkah provisioning, dan
 * tetap mungkin dilakukan pada periode yang sudah ditutup supaya pengajuan tidak
 * dapat "terdampar" tanpa penyelesaian.
 */
const decideAccountRequest = async (session, requestId, input) => {
    const reason = (0, account_request_1.normalizeAccountRequestReason)(input.reason);
    const actorAccountId = session.cmsAccount.id;
    const outcome = await prisma_1.prisma.$transaction(async (tx) => {
        await (0, exports.lockRequestRow)(tx, requestId);
        const row = await (0, exports.readRequest)(tx, requestId);
        const requesterNow = await tx.cmsAccount.findUnique({
            where: { id: row.requesterAccountId },
            select: {
                status: true,
                assignments: {
                    where: { active: true },
                    select: { commissariatId: true, periodId: true },
                },
            },
        });
        const periodRow = await tx.period.findUnique({
            where: { id: row.periodId },
            select: { lifecycleStatus: true },
        });
        const divisionNow = await tx.division.findFirst({
            where: {
                id: row.divisionId,
                commissariatId: row.commissariatId,
                periodId: row.periodId,
            },
            select: { id: true },
        });
        const targetAccount = row.kind === account_request_1.ACCOUNT_REQUEST_KIND.credentialReset && row.targetAccountId
            ? await tx.cmsAccount.findUnique({
                where: { id: row.targetAccountId },
                select: { id: true },
            })
            : null;
        const decision = (0, account_request_1.decideAccountRequestReview)({
            decision: input.decision,
            status: row.status,
            kind: row.kind,
            requestedRole: row.requestedRole,
            periodLifecycleStatus: periodRow?.lifecycleStatus ?? 'CLOSED',
            divisionExistsInScope: Boolean(divisionNow),
            requesterAccountActive: requesterNow?.status === 'ACTIVE',
            requesterAssignmentMatches: requesterNow?.assignments.some((assignment) => assignment.commissariatId === row.commissariatId &&
                assignment.periodId === row.periodId) ?? false,
            targetAccountExists: Boolean(targetAccount),
            reason,
        });
        if (decision.kind === 'deny')
            throw new api_error_1.ApiError(
            /*
             * Kode galat mengikuti sifat masalahnya, bukan selalu konflik: alasan
             * penolakan yang kosong adalah galat validasi (400), sedangkan
             * "sudah diputuskan" adalah konflik yang dapat dipulihkan (409).
             * Periode tertutup dan pengaju tidak berwenang tetap FORBIDDEN.
             */
            decision.status === 400
                ? 'VALIDATION_ERROR'
                : decision.status === 403
                    ? 'FORBIDDEN'
                    : 'CONFLICT', account_request_1.ACCOUNT_REQUEST_REVIEW_MESSAGES[decision.problem], decision.status, { status: [decision.problem] });
        if (decision.kind === 'replay')
            return { kind: 'replay' };
        if (input.decision === 'REJECT') {
            await (0, exports.accountRequestDelegate)(tx).update({
                where: { id: row.id },
                data: {
                    status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected,
                    reviewedByAccountId: actorAccountId,
                    reviewedAt: new Date(),
                    rejectionReason: reason,
                    // Klaim dilepas: pengajuan koreksi yang eksplisit harus mungkin.
                    activeRequestKey: null,
                },
                select: { id: true },
            });
            await tx.auditEvent.create({
                data: {
                    cmsAccountId: actorAccountId,
                    action: 'ACCOUNT_REQUEST_REJECTED',
                    entity: 'ACCOUNT_REQUEST',
                    entityId: row.id,
                    oldStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.rejected,
                    commissariatId: row.commissariatId,
                    periodId: row.periodId,
                    divisionId: row.divisionId,
                    metadata: {
                        reason,
                        requestedRole: row.requestedRole,
                        requesterAccountId: row.requesterAccountId,
                        // Keputusan baru = baris baru; keputusan lama tidak pernah diubah.
                        historyPreserved: true,
                    },
                },
            });
            return { kind: 'decided' };
        }
        /* ------------------------------ APPROVE ------------------------------ */
        /*
         * Tolak lebih awal bila scope sudah punya akun aktif. Aturannya sama dengan
         * `claimScopeKey` T04; pre-check di sini hanya membuat pesannya dapat
         * ditindaklanjuti alih-alih galat index unik. Index unik T04 tetap menjadi
         * penengah balapan yang sebenarnya.
         */
        const scopeKey = scopeKeyForRequest(row);
        if (scopeKey) {
            const holder = await findActiveScopeHolder(tx, scopeKey, row);
            if (holder)
                throw new api_error_1.ApiError('CONFLICT', `Sudah ada akun Sekretaris divisi aktif untuk Divisi "${row.division.name}" pada periode ini. Nonaktifkan atau pakai akun itu; persetujuan ini tidak membuat akun kedua.`, 409, { divisionId: ['ACCOUNT_ALREADY_ACTIVE'] });
        }
        /*
         * Kunci baris Periode diambil di dalam transaksi yang sama sebelum akun
         * dibuat, sehingga penutupan Periode tidak dapat menyelip di antara
         * pemeriksaan dan provisioning. `provisionSecretaryAccountTx` T04 juga
         * memanggilnya; panggilan ganda hanya mengambil lock yang sama.
         */
        await (0, period_lifecycle_service_1.assertPeriodOpen)(row.periodId, tx);
        const username = await nextDivisionUsername(tx, row);
        const provisioned = await (0, cms_account_provisioning_service_1.provisionSecretaryAccountTx)(tx, provisionInputFor(session, row, username));
        await (0, exports.accountRequestDelegate)(tx).update({
            where: { id: row.id },
            data: {
                status: account_request_1.ACCOUNT_REQUEST_STATUS.approved,
                reviewedByAccountId: actorAccountId,
                reviewedAt: new Date(),
                rejectionReason: null,
                resultingAccountId: provisioned.id,
                activeRequestKey: null,
            },
            select: { id: true },
        });
        await tx.auditEvent.create({
            data: {
                cmsAccountId: actorAccountId,
                action: 'ACCOUNT_REQUEST_APPROVED',
                entity: 'ACCOUNT_REQUEST',
                entityId: row.id,
                oldStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.approved,
                commissariatId: row.commissariatId,
                periodId: row.periodId,
                divisionId: row.divisionId,
                metadata: {
                    requestedRole: row.requestedRole,
                    resultingAccountId: provisioned.id,
                    purpose: 'CREATE',
                    // UUID, bukan token: cukup untuk korelasi, tidak dapat dipakai ulang.
                    deliveryId: provisioned.delivery.id,
                    passwordVersion: provisioned.delivery.passwordVersion,
                    mustChangePassword: true,
                    recipientAccountId: row.requesterAccountId,
                },
            },
        });
        return { kind: 'provisioned', account: provisioned };
    });
    if (outcome.kind === 'replay')
        return { request: await (0, exports.rehydrate)(prisma_1.prisma, requestId), replayed: true, account: null };
    if (outcome.kind === 'decided')
        return { request: await (0, exports.rehydrate)(prisma_1.prisma, requestId), replayed: false, account: null };
    const provisioned = outcome.account;
    return {
        request: await (0, exports.rehydrate)(prisma_1.prisma, requestId),
        replayed: provisioned.replayed,
        account: {
            id: provisioned.id,
            username: provisioned.username,
            role: provisioned.role,
            scope: provisioned.scope,
            delivery: provisioned.delivery,
        },
    };
};
exports.decideAccountRequest = decideAccountRequest;
/* ------------------------------------------------------------------------- *
 * 5. Hook penutupan Periode (T02) + kesiapan Divisi (T03)
 * ------------------------------------------------------------------------- */
/**
 * Inventaris penutupan: HANYA pengajuan akun BARU yang belum diputuskan.
 *
 * Permintaan pemulihan kredensial (T06) tidak pernah memblokir penutupan, dan
 * keputusan yang sudah diambil adalah histori yang dipertahankan.
 *
 * Invariant T02 dipenuhi secara STRUKTURAL: `count` diturunkan dari
 * `records.length` pada satu pembacaan yang sama, sehingga item ber-`kind` ini
 * tidak mungkin melaporkan jumlah yang berbeda dari rinciannya.
 */
const accountRequestClosureInventory = async (db, periodId) => {
    const rows = await (0, exports.requestDb)(db).accountRequest.findMany({
        where: {
            periodId,
            kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
            status: { in: [...exports.PENDING_ACCOUNT_REQUEST_STATUSES] },
        },
        select: {
            id: true,
            status: true,
            division: { select: { name: true } },
            requester: { select: { user: { select: { name: true } } } },
        },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    return [
        {
            key: exports.ACCOUNT_REQUEST_INVENTORY_KEY,
            label: 'Permintaan akun Divisi belum diputuskan',
            count: rows.length,
            kind: exports.ACCOUNT_REQUEST_WORK_KIND,
            records: rows.map((item) => ({
                id: item.id,
                label: `Akun Sekretaris Divisi ${item.division.name} (diajukan ${item.requester.user.name})`,
                status: item.status,
            })),
        },
    ];
};
exports.accountRequestClosureInventory = accountRequestClosureInventory;
/**
 * Resolver penutupan: membatalkan SATU pengajuan yang belum diputuskan dengan
 * alasan wajib. Keputusan yang sudah diambil tidak pernah disentuh, dan
 * `changed !== 1` dilaporkan sebagai 409 oleh pemanggil
 * (`master.controller#resolvePeriodWork`).
 */
const resolveAccountRequestWork = async (input) => {
    const before = await (0, exports.requestDb)(input.db).accountRequest.findFirst({
        where: { id: input.id, periodId: input.periodId },
        select: { status: true, kind: true, divisionId: true, submittedAt: true },
    });
    const changed = (await (0, exports.accountRequestDelegate)(input.db).updateMany({
        where: {
            id: input.id,
            periodId: input.periodId,
            status: { in: [...account_request_1.ACCOUNT_REQUEST_CANCELLABLE_STATUSES] },
            kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        },
        data: {
            status: account_request_1.ACCOUNT_REQUEST_STATUS.cancelled,
            cancellationReason: input.reason,
            cancelledAt: new Date(),
            reviewedByAccountId: input.accountId,
            reviewedAt: new Date(),
            activeRequestKey: null,
        },
    })).count;
    return {
        changed,
        before,
        after: { status: account_request_1.ACCOUNT_REQUEST_STATUS.cancelled, reason: input.reason },
        nextStatus: account_request_1.ACCOUNT_REQUEST_STATUS.cancelled,
    };
};
exports.resolveAccountRequestWork = resolveAccountRequestWork;
/**
 * Kesiapan Divisi (T03): jumlah pengajuan yang belum diputuskan pada satu
 * Komisariat–Periode, menggantikan `pendingRequests: null` ("belum tersedia")
 * dengan fakta nyata. Satu pembacaan dipakai untuk jumlah DAN daftar Divisi,
 * sehingga keduanya tidak dapat berbeda.
 *
 * Pembacaan yang gagal tetap dilaporkan sebagai kegagalan: pemanggil T03
 * (`readAccountsReadiness`) menangkap `throw` dan menampilkan `unavailable`,
 * tidak pernah sebagai nol.
 */
const accountRequestReadinessFacts = async (db, scope) => {
    /*
     * `ReadDatabase` milik T03 sengaja sempit dan BELUM memuat delegate model
     * baru ini (model T05 ditambahkan setelah T03 membekukan daftarnya, dan
     * `division-master.service.ts` bukan berkas milik tiket ini). Cast sempit ini
     * adalah satu-satunya cara mendaftarkan provider tanpa mengedit T03; ia hilang
     * sendiri bila T03 menambahkan `accountRequest` ke `Pick`-nya. Tanda tangan
     * fungsi tetap `DivisionAccountRequestProvider` supaya pendaftarannya
     * typecheck — mempersempit parameter akan melanggar kontravarian dan gagal.
     */
    const rows = await db.accountRequest.findMany({
        where: {
            commissariatId: scope.commissariatId,
            periodId: scope.periodId,
            kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
            status: { in: [...exports.PENDING_ACCOUNT_REQUEST_STATUSES] },
        },
        select: { divisionId: true },
    });
    return { pendingRequests: rows.length, divisionIds: rows.map((row) => row.divisionId) };
};
exports.accountRequestReadinessFacts = accountRequestReadinessFacts;
let registered = false;
/**
 * Daftarkan seluruh seam downstream satu kali.
 *
 * Idempoten dengan sengaja: pendaftaran dipanggil saat modul dimuat, dan modul
 * dapat dimuat lebih dari sekali (route, controller, pengujian). Registri T02
 * menolak kunci ganda, jadi tanpa penjaga ini urutan impor akan menentukan
 * berhasil/gagalnya boot.
 */
const registerAccountRequestHooks = () => {
    if (registered)
        return;
    registered = true;
    (0, period_lifecycle_service_1.registerPeriodInventoryProvider)(exports.ACCOUNT_REQUEST_INVENTORY_KEY, exports.accountRequestClosureInventory);
    (0, period_lifecycle_service_1.registerPeriodWorkResolver)(exports.ACCOUNT_REQUEST_WORK_KIND, {
        statuses: [...account_request_1.ACCOUNT_REQUEST_CANCELLABLE_STATUSES],
        entity: 'ACCOUNT_REQUEST',
        resolve: exports.resolveAccountRequestWork,
    });
    (0, division_master_service_1.registerDivisionAccountRequestProvider)(exports.accountRequestReadinessFacts);
};
exports.registerAccountRequestHooks = registerAccountRequestHooks;
/** Status pengajuan yang dapat dibatalkan lewat penutupan Periode (untuk tes). */
const accountRequestCancellableStatuses = () => [
    ...account_request_1.ACCOUNT_REQUEST_CANCELLABLE_STATUSES,
];
exports.accountRequestCancellableStatuses = accountRequestCancellableStatuses;
/*
 * Pendaftaran dilakukan saat modul dimuat, sama seperti modul lain yang memiliki
 * pekerjaan periodik (lihat `registerMembershipChangeInventory`). Dengan begitu
 * inventaris penutupan tidak dapat kehilangan pengajuan akun hanya karena urutan
 * impor route; `registerAccountRequestHooks` tetap idempoten sehingga pemanggilan
 * ulang dari controller/pengujian tidak menggandakan registri.
 */
(0, exports.registerAccountRequestHooks)();
