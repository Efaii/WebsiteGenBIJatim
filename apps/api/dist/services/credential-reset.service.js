"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resetOperationKeyHash = exports.RESET_REASON_MAX_LENGTH = exports.credentialResetCancellableStatuses = exports.registerCredentialResetHooks = exports.resolveCredentialResetWork = exports.credentialResetClosureInventory = exports.decideCredentialReset = exports.listCredentialResetQueue = exports.listOwnResetTargets = exports.RESET_PERIOD_CLOSED_NOTICE = exports.submitCredentialResetRequest = exports.normalizeResetRequestNote = exports.RESET_REQUEST_NOTE_MAX_LENGTH = exports.CREDENTIAL_RESET_CANCELLED_ACTION = exports.CREDENTIAL_RESET_REJECTED_ACTION = exports.CREDENTIAL_RESET_APPROVED_ACTION = exports.CREDENTIAL_RESET_REQUESTED_ACTION = exports.CREDENTIAL_RESET_WORK_KIND = exports.CREDENTIAL_RESET_INVENTORY_KEY = exports.CREDENTIAL_RESET_KIND = void 0;
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const credential_delivery_config_1 = require("../lib/credential-delivery-config");
const cms_session_service_1 = require("./cms-session.service");
const credential_delivery_service_1 = require("./credential-delivery.service");
const cms_account_provisioning_service_1 = require("./cms-account-provisioning.service");
const account_request_1 = require("../domain/account-request");
const credential_reset_1 = require("../domain/credential-reset");
const period_lifecycle_service_1 = require("./period-lifecycle.service");
const account_request_service_1 = require("./account-request.service");
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const validationError = (message, fields) => new api_error_1.ApiError('VALIDATION_ERROR', message, 400, fields);
const resetDelegate = (db) => db.accountRequest;
/**
 * Bentuk pembacaan permintaan reset: kolom bersama T05 (termasuk
 * `targetAccountId`) + relasi akun target + relasi scope yang sudah dipakai
 * `resetViewOf` dan antrean Admin.
 */
const REQUEST_SELECT_WITH_TARGET = {
    ...account_request_service_1.REQUEST_SELECT,
    ...account_request_service_1.REQUEST_VIEW_INCLUDE,
    /** Akun yang akan direset; inilah target sesungguhnya kind ini (T05 tidak memakainya). */
    targetAccount: {
        select: {
            id: true,
            status: true,
            role: true,
            mustChangePassword: true,
            passwordChangedAt: true,
            user: { select: { username: true, name: true } },
            assignments: {
                where: { active: true },
                select: {
                    commissariatId: true,
                    periodId: true,
                    divisionId: true,
                    division: { select: { id: true, name: true } },
                },
            },
        },
    },
};
const resetContextDb = (db) => db;
/* ------------------------------------------------------------------------- *
 * Nilai bersama
 * ------------------------------------------------------------------------- */
exports.CREDENTIAL_RESET_KIND = account_request_1.ACCOUNT_REQUEST_KIND.credentialReset;
/**
 * Kunci inventaris penutupan MILIK IRISAN INI. Sengaja BUKAN `account-requests`:
 * registri T02 menolak kunci ganda, dan T05 sudah memegang kunci itu dengan
 * aturan yang berbeda (hanya pengajuan akun baru yang dihitung di sana).
 */
exports.CREDENTIAL_RESET_INVENTORY_KEY = 'credential-resets';
/** Kind resolver `POST /periods/:id/resolve-work` milik irisan ini. */
exports.CREDENTIAL_RESET_WORK_KIND = 'credentialReset';
/** Aksi audit pengajuan; juga tempat catatan pengaju disimpan (lihat di bawah). */
exports.CREDENTIAL_RESET_REQUESTED_ACTION = 'CREDENTIAL_RESET_REQUESTED';
exports.CREDENTIAL_RESET_APPROVED_ACTION = 'CREDENTIAL_RESET_APPROVED';
exports.CREDENTIAL_RESET_REJECTED_ACTION = 'CREDENTIAL_RESET_REJECTED';
exports.CREDENTIAL_RESET_CANCELLED_ACTION = 'CREDENTIAL_RESET_CANCELLED';
/**
 * Batas panjang catatan pengaju. Catatan disimpan pada metadata `AuditEvent`
 * (lihat `requestNotesFor`) karena model `AccountRequest` T05 bersifat sealed
 * untuk irisan ini: menambah kolom di sana akan menyentuh grup schema milik
 * tiket lain. Metadata audit sudah menjadi tempat resmi untuk alasan/alasan
 * penolakan, sehingga catatan pengaju ikut di sana — append-only dan tidak
 * pernah ditimpa keputusan.
 */
exports.RESET_REQUEST_NOTE_MAX_LENGTH = 500;
/** Nilai `purpose` pada audit; bukan rahasia. */
const RESET_PURPOSE = 'RESET';
/** Catatan pengaju dinormalkan: dipangkas, tanpa karakter kendali, dibatasi. */
const normalizeResetRequestNote = (raw) => typeof raw === 'string'
    ? raw
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
        .trim()
        .slice(0, exports.RESET_REQUEST_NOTE_MAX_LENGTH)
    : '';
exports.normalizeResetRequestNote = normalizeResetRequestNote;
const lockResetRequestRow = async (db, requestId) => {
    const rows = await db.$queryRaw `
    SELECT id, kind, status, requesterAccountId, commissariatId, periodId, divisionId,
           requestedRole, activeRequestKey, requestKey, targetAccountId
      FROM account_request
     WHERE id = ${requestId}
     FOR UPDATE
  `;
    const row = rows[0];
    if (!row)
        throw new api_error_1.ApiError('NOT_FOUND', 'Permintaan reset tidak ditemukan.', 404);
    return row;
};
const accountFacts = async (db, accountId) => {
    const account = await db.cmsAccount.findUnique({
        where: { id: accountId },
        select: {
            id: true,
            role: true,
            status: true,
            assignments: {
                where: { active: true },
                select: { commissariatId: true, periodId: true, divisionId: true },
            },
        },
    });
    if (!account)
        return null;
    return {
        id: account.id,
        role: account.role,
        status: account.status,
        assignments: account.assignments
            .filter((assignment) => typeof assignment.commissariatId === 'string' && typeof assignment.periodId === 'string')
            .map((assignment) => ({
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
        })),
    };
};
/**
 * Catatan pengaju untuk sekumpulan permintaan.
 *
 * Satu query batch (index `AuditEvent.[entity, entityId]` sudah ada); tidak ada
 * N+1 pada antrean Admin.
 */
const requestNotesFor = async (db, requestIds) => {
    const map = new Map();
    if (requestIds.length === 0)
        return map;
    const rows = await db.auditEvent.findMany({
        where: {
            action: exports.CREDENTIAL_RESET_REQUESTED_ACTION,
            entity: 'ACCOUNT_REQUEST',
            entityId: { in: requestIds },
        },
        select: { entityId: true, metadata: true },
    });
    for (const row of rows) {
        if (!row.entityId || map.has(row.entityId))
            continue;
        const metadata = row.metadata;
        const note = metadata?.requestNote;
        if (typeof note === 'string' && note.trim())
            map.set(row.entityId, note);
    }
    return map;
};
const resetFactOf = (row, delivery, note) => {
    const target = row.targetAccount;
    return {
        requestId: row.id,
        kind: 'CREDENTIAL_RESET',
        status: row.status,
        statusLabel: (0, account_request_1.accountRequestStatusLabel)(row.status),
        targetAccount: target
            ? {
                id: target.id,
                username: target.user.username,
                name: target.user.name,
                status: target.status,
                role: target.role,
            }
            : null,
        targetDivision: target?.assignments[0]?.division ?? null,
        requestNote: note,
        credentialStatus: (delivery?.status ?? 'NONE'),
        firstLogin: target
            ? {
                mustChangePassword: target.mustChangePassword,
                passwordChangedAt: target.passwordChangedAt?.toISOString() ?? null,
            }
            : null,
        rejectionReason: row.rejectionReason,
        cancellationReason: row.cancellationReason,
        reviewer: row.reviewer
            ? {
                accountId: row.reviewer.id,
                username: row.reviewer.user.username,
                name: row.reviewer.user.name,
            }
            : null,
        submittedAt: row.submittedAt.toISOString(),
        reviewedAt: row.reviewedAt?.toISOString() ?? null,
        deliveryId: delivery?.id ?? null,
        deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
        disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
        retriesRemaining: delivery
            ? Math.max(0, credential_delivery_service_1.MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
            : null,
        disclosable: delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING',
        accountRecreated: false,
    };
};
/**
 * Metadata delivery terbaru per AKUN TARGET (bukan per akun hasil seperti T05):
 * pada kind reset akun sudah ada sebelum permintaan dibuat.
 */
const deliveryFactsForTargets = async (db, rows) => {
    const map = new Map();
    const targetIds = rows
        .map((row) => row.targetAccountId)
        .filter((id) => typeof id === 'string' && id.length > 0);
    if (targetIds.length === 0)
        return map;
    const latest = await (0, credential_delivery_service_1.latestDeliveryStatusByTarget)(db, targetIds);
    for (const row of rows) {
        if (!row.targetAccountId)
            continue;
        const delivery = latest.get(row.targetAccountId);
        if (!delivery)
            continue;
        map.set(row.id, {
            id: delivery.id,
            status: delivery.status,
            expiresAt: delivery.expiresAt,
            disclosureExpiresAt: delivery.disclosureExpiresAt,
            retryCount: delivery.retryCount,
        });
    }
    return map;
};
const readResetRequest = async (db, requestId) => {
    const row = await resetContextDb(db).accountRequest.findUnique({
        where: { id: requestId },
        select: { ...REQUEST_SELECT_WITH_TARGET },
    });
    if (!row)
        throw new api_error_1.ApiError('NOT_FOUND', 'Permintaan reset tidak ditemukan.', 404);
    return row;
};
const resetViewOf = async (db, row, delivery) => {
    const notes = await requestNotesFor(db, [row.id]);
    return {
        ...resetFactOf(row, delivery, notes.get(row.id) ?? null),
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
    };
};
const RESET_SUBMISSION_OUTCOME = {
    REQUESTER_ROLE: { code: 'FORBIDDEN', status: 403, field: 'role' },
    TARGET_ACCOUNT_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'targetAccountId' },
    NO_ACTIVE_ASSIGNMENT: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
    TARGET_OUTSIDE_ASSIGNMENT_SCOPE: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
    TARGET_ROLE_NOT_RESETTABLE: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
    SELF_RESET_NOT_ALLOWED: { code: 'FORBIDDEN', status: 403, field: 'targetAccountId' },
    OPERATION_KEY_REQUIRED: { code: 'VALIDATION_ERROR', status: 400, field: 'operationKey' },
};
/**
 * Ajukan reset untuk SATU akun Sekretaris divisi pada penugasan pengaju.
 *
 * Scope TIDAK PERNAH diambil dari client: ia selalu penugasan akun pengaju, dan
 * field scope yang dikirim hanya dapat MENOLAK permintaan. Akun target dibaca
 * dari database, sehingga "akun tidak terkait" tidak dapat ditunjuk.
 *
 * Periode tertutup TIDAK memblokir pengajuan: permintaan pemulihan tetap boleh
 * dibuat (akun aktif masih dipakai untuk Berita), sedangkan PERSETUJUANNYA yang
 * period-bound dan akan ditolak dengan pesan yang menyebut jalur administratif.
 */
const submitCredentialResetRequest = async (session, body) => {
    const operationKey = text(body.operationKey);
    const targetAccountId = text(body.targetAccountId);
    const assignment = session.cmsAccount.assignments[0] ?? null;
    if (!targetAccountId)
        throw new api_error_1.ApiError('VALIDATION_ERROR', credential_reset_1.RESET_TARGET_MESSAGES.TARGET_ACCOUNT_REQUIRED, 400, {
            targetAccountId: ['TARGET_ACCOUNT_REQUIRED'],
        });
    const target = await prisma_1.prisma.cmsAccount.findUnique({
        where: { id: targetAccountId },
        select: {
            id: true,
            role: true,
            status: true,
            assignments: {
                where: { active: true },
                select: { commissariatId: true, periodId: true, divisionId: true },
            },
        },
    });
    const inspection = (0, credential_reset_1.inspectResetTarget)({
        requesterRole: session.cmsAccount.role,
        requesterAccountId: session.cmsAccount.id,
        assignment: assignment?.commissariatId && assignment.periodId
            ? {
                commissariatId: assignment.commissariatId,
                periodId: assignment.periodId,
                divisionId: assignment.divisionId ?? null,
            }
            : null,
        target: target
            ? {
                id: target.id,
                role: target.role,
                status: target.status,
                assignments: target.assignments
                    .filter((item) => typeof item.commissariatId === 'string' && typeof item.periodId === 'string')
                    .map((item) => ({
                    commissariatId: item.commissariatId,
                    periodId: item.periodId,
                    divisionId: item.divisionId ?? null,
                })),
            }
            : null,
        requested: {
            commissariatId: typeof body.commissariatId === 'string' ? body.commissariatId : null,
            periodId: typeof body.periodId === 'string' ? body.periodId : null,
            divisionId: typeof body.divisionId === 'string' ? body.divisionId : null,
        },
        operationKey,
    });
    if (inspection.problem) {
        const outcome = RESET_SUBMISSION_OUTCOME[inspection.problem];
        throw new api_error_1.ApiError(outcome.code, credential_reset_1.RESET_TARGET_MESSAGES[inspection.problem], outcome.status, {
            [outcome.field]: [inspection.problem],
        });
    }
    const scope = inspection.scope;
    const requestKey = (0, credential_delivery_service_1.hashOperationKey)(operationKey);
    const activeRequestKey = (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        targetAccountId: inspection.targetAccountId,
    });
    const note = (0, exports.normalizeResetRequestNote)(body.note);
    /** Payload yang diminta SEKARANG; dibandingkan dengan baris tersimpan. */
    const payload = {
        kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        divisionId: inspection.scope.divisionId ?? '',
        requestedRole: credential_reset_1.RESET_REQUESTED_ROLE,
        targetAccountId: inspection.targetAccountId,
    };
    const pendingConflict = (username) => new api_error_1.ApiError('CONFLICT', `Sudah ada permintaan reset yang belum diputuskan untuk akun "${username}". Tunggu keputusan Admin atau pakai permintaan yang ada; permintaan ganda tidak dibuat.`, 409, { targetAccountId: ['RESET_ALREADY_PENDING'] });
    const operationKeyReused = () => new api_error_1.ApiError('CONFLICT', 'Kunci operasi ini sudah dipakai pada permintaan lain. Muat ulang halaman lalu ulangi dengan kunci operasi baru.', 409, { operationKey: ['OPERATION_KEY_REUSED'] });
    /**
     * Kolom identitas permintaan yang dibaca untuk memverifikasi replay.
     *
     * `requestKey` unik lintas SELURUH tabel pengajuan, jadi baris yang ditemukan
     * bisa saja (a) milik kind lain, atau (b) milik permintaan reset dengan target
     * atau periode BERBEDA. Dua-duanya bukan replay: (a) adalah pemakaian ulang
     * kunci, dan (b) adalah payload berbeda yang harus tetap ditolak 409 — kalau
     * tidak, percobaan ulang yang salah akan menyamar sebagai sukses dan
     * mengembalikan permintaan yang tidak diminta.
     */
    const readStoredResetPayload = async (db) => (await (0, account_request_service_1.requestDb)(db).accountRequest.findUnique({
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
    /** Replay hanya sah bila baris tersimpan memuat permintaan yang identik. */
    const replayStoredReset = async (db, stored) => {
        if (stored.kind !== account_request_1.ACCOUNT_REQUEST_KIND.credentialReset)
            throw operationKeyReused();
        if (!(0, account_request_1.isSameAccountRequestPayload)(payload, stored))
            throw operationKeyReused();
        const row = await readResetRequest(db, stored.id);
        const facts = await deliveryFactsForTargets(db, [row]);
        return {
            request: await resetViewOf(db, row, facts.get(row.id) ?? null),
            replayed: true,
        };
    };
    try {
        return await prisma_1.prisma.$transaction(async (tx) => {
            /*
             * Periode tetap dibaca di dalam transaksi supaya scope tidak basi, tetapi
             * TIDAK dipanggil lewat `assertPeriodOpen`: pemulihan kredensial akun yang
             * sudah ada bukan provisioning baru (lihat aturan periode di
             * `domain/credential-reset`).
             */
            const period = await tx.period.findUnique({
                where: { id: scope.periodId },
                select: { commissariatId: true },
            });
            if (!period)
                throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
            if (period.commissariatId !== scope.commissariatId)
                throw validationError('Periode tersebut bukan milik Komisariat penugasan akun ini.', {
                    periodId: ['INVALID_SCOPE'],
                });
            const division = await tx.division.findFirst({
                where: {
                    id: scope.divisionId ?? '',
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                },
                select: { id: true, name: true },
            });
            if (!division)
                throw validationError('Divisi akun target sudah tidak ada pada Komisariat–Periode tersebut.', { targetAccountId: ['TARGET_DIVISION_INVALID'] });
            /*
             * Pemutaran ulang kunci operasi: permintaan yang SAMA, bukan yang kedua.
             * Kind DAN seluruh kolom identitas dibandingkan dengan payload sekarang.
             */
            const replay = await readStoredResetPayload(tx);
            if (replay)
                return replayStoredReset(tx, replay);
            const pending = await (0, account_request_service_1.requestDb)(tx).accountRequest.findUnique({
                where: { activeRequestKey },
                select: { id: true },
            });
            if (pending)
                throw pendingConflict(target?.id ?? targetAccountId);
            const created = (await resetDelegate(tx).create({
                data: {
                    kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
                    status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    requesterAccountId: session.cmsAccount.id,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                    divisionId: division.id,
                    requestedRole: credential_reset_1.RESET_REQUESTED_ROLE,
                    targetAccountId: inspection.targetAccountId,
                    activeRequestKey,
                    requestKey,
                },
                select: { id: true },
            }));
            await tx.auditEvent.create({
                data: {
                    cmsAccountId: session.cmsAccount.id,
                    action: exports.CREDENTIAL_RESET_REQUESTED_ACTION,
                    entity: 'ACCOUNT_REQUEST',
                    entityId: created.id,
                    newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                    divisionId: division.id,
                    metadata: {
                        kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
                        targetAccountId: inspection.targetAccountId,
                        divisionName: division.name,
                        // Catatan pengaju (alasan/konteks). Bukan rahasia; tidak pernah
                        // memuat password, hash, ciphertext, atau kunci.
                        requestNote: note,
                        // Hanya hash identitas permintaan; kunci operasi mentah tidak disimpan.
                        operationKeyHash: requestKey,
                        accountRecreated: false,
                    },
                },
            });
            const row = await readResetRequest(tx, created.id);
            return { request: await resetViewOf(tx, row, null), replayed: false };
        });
    }
    catch (error) {
        /*
         * Balapan ditengahi index unik: kunci operasi yang sama memutar permintaan
         * yang ada, dan permintaan menunggu kedua untuk akun yang sama ditolak.
         */
        if (isUniqueViolation(error, 'requestKey')) {
            /*
             * `requestKey` unik lintas SELURUH tabel pengajuan, jadi baris yang
             * ditemukan bisa saja milik pengajuan akun BARU (T05) atau permintaan
             * reset dengan payload berbeda. Jalur ini hanya boleh memutar permintaan
             * reset yang identik; selain itu konflik kunci operasi.
             */
            const existing = await readStoredResetPayload(prisma_1.prisma);
            if (existing)
                return replayStoredReset(prisma_1.prisma, existing);
        }
        if (isUniqueViolation(error, 'activeRequestKey')) {
            /*
             * URUTAN PEMERIKSAAN PENTING (AC-4). Pada submit PERTAMA untuk sebuah
             * akun target, dua permintaan identik dapat menabrak `activeRequestKey`
             * lebih dulu daripada `requestKey`; constraint mana yang ditabrak
             * bergantung pada urutan pemeriksaan MySQL, bukan pada jenis balapannya.
             * Karena itu kunci operasi yang sama dengan payload identik diperiksa
             * lebih dulu dan dikembalikan sebagai replay `200`; hanya permintaan
             * menunggu yang benar-benar BERBEDA yang dilaporkan 409.
             */
            const sameOperation = await readStoredResetPayload(prisma_1.prisma);
            if (sameOperation)
                return replayStoredReset(prisma_1.prisma, sameOperation);
            const existing = await (0, account_request_service_1.requestDb)(prisma_1.prisma).accountRequest.findUnique({
                where: { activeRequestKey },
                select: { id: true },
            });
            if (existing)
                throw pendingConflict('akun target');
        }
        throw error;
    }
};
exports.submitCredentialResetRequest = submitCredentialResetRequest;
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
exports.RESET_PERIOD_CLOSED_NOTICE = 'Periode akun ini sudah ditutup. Permintaan reset tetap dapat diajukan, tetapi persetujuannya tidak dijalankan pada periode tertutup karena menerbitkan kredensial baru. Admin Global dapat mereset akun secara langsung dari halaman Akun Operator, dan pemulihan itu tidak dibatasi periode.';
/**
 * Akun Sekretaris divisi pada penugasan pengaju beserta status kredensialnya.
 *
 * Scope diturunkan dari penugasan akun; daftar ini tidak dapat dipakai untuk
 * melihat akun Komisariat atau Periode lain. Akun Admin Global, akun pengaju
 * sendiri, dan akun di luar scope tidak pernah muncul — sehingga client tidak
 * punya cara menamai target di luar kewenangannya, bahkan sebelum server
 * memvalidasi ulang.
 */
const listOwnResetTargets = async (session) => {
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.commissariatId || !assignment.periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);
    const commissariatId = assignment.commissariatId;
    const periodId = assignment.periodId;
    const [commissariat, period, accounts, rows] = await Promise.all([
        prisma_1.prisma.commissariat.findUnique({
            where: { id: commissariatId },
            select: { id: true, name: true, slug: true },
        }),
        prisma_1.prisma.period.findUnique({
            where: { id: periodId },
            select: { id: true, label: true, lifecycleStatus: true, closedAt: true },
        }),
        prisma_1.prisma.cmsAccount.findMany({
            where: {
                role: client_1.CmsRole.SEKRETARIS_DIVISI,
                status: { in: ['ACTIVE', 'DISABLED'] },
                assignments: {
                    some: { active: true, commissariatId, periodId },
                },
            },
            select: {
                id: true,
                status: true,
                mustChangePassword: true,
                passwordChangedAt: true,
                user: { select: { username: true, name: true } },
                assignments: {
                    where: { active: true },
                    select: {
                        commissariatId: true,
                        periodId: true,
                        divisionId: true,
                        division: { select: { id: true, name: true } },
                    },
                },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        resetContextDb(prisma_1.prisma).accountRequest.findMany({
            where: { commissariatId, periodId, kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset },
            select: { ...REQUEST_SELECT_WITH_TARGET },
            orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        }),
    ]);
    if (!commissariat)
        throw new api_error_1.ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
    if (!period)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    const [facts, notes, deliveries] = await Promise.all([
        deliveryFactsForTargets(prisma_1.prisma, rows),
        requestNotesFor(prisma_1.prisma, rows.map((row) => row.id)),
        (0, credential_delivery_service_1.latestDeliveryStatusByTarget)(prisma_1.prisma, accounts.map((account) => account.id)),
    ]);
    const historyByTarget = new Map();
    for (const row of rows) {
        if (!row.targetAccountId)
            continue;
        const list = historyByTarget.get(row.targetAccountId) ?? [];
        list.push(resetFactOf(row, facts.get(row.id) ?? null, notes.get(row.id) ?? null));
        historyByTarget.set(row.targetAccountId, list);
    }
    const scopedAccounts = accounts.filter((account) => account.assignments.some((item) => item.commissariatId === commissariatId && item.periodId === periodId));
    const listRows = scopedAccounts.map((account) => {
        const history = historyByTarget.get(account.id) ?? [];
        const delivery = deliveries.get(account.id) ?? null;
        return {
            account: {
                id: account.id,
                username: account.user.username,
                name: account.user.name,
                status: account.status,
            },
            division: account.assignments[0]?.division ?? null,
            mustChangePassword: account.mustChangePassword,
            passwordChangedAt: account.passwordChangedAt?.toISOString() ?? null,
            credentialStatus: (delivery?.status ?? 'NONE'),
            deliveryId: delivery?.id ?? null,
            deliveryExpiresAt: delivery?.expiresAt.toISOString() ?? null,
            disclosureDeadline: delivery?.disclosureExpiresAt?.toISOString() ?? null,
            retriesRemaining: delivery
                ? Math.max(0, credential_delivery_service_1.MAX_SAME_SESSION_DISCLOSURES - delivery.retryCount)
                : null,
            disclosable: delivery?.status === 'AVAILABLE' || delivery?.status === 'DISCLOSING',
            pending: history.find((item) => item.status === account_request_1.ACCOUNT_REQUEST_STATUS.pending) ?? null,
            history,
        };
    });
    const countOf = (status) => rows.filter((row) => row.status === status).length;
    const canRequestRole = session.cmsAccount.role === client_1.CmsRole.SEKRETARIS_UMUM;
    const closed = period.lifecycleStatus !== 'OPEN';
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
        // Pemulihan kredensial tidak dimatikan oleh penutupan periode.
        canRequest: canRequestRole,
        blockedReason: canRequestRole
            ? null
            : 'Hanya Sekretaris umum yang dapat meminta reset kredensial akun Divisi.',
        periodNotice: closed ? exports.RESET_PERIOD_CLOSED_NOTICE : null,
        loginUrl,
        rows: listRows,
        summary: {
            total: rows.length,
            withoutPending: listRows.filter((row) => !row.pending).length,
            pending: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.pending),
            approved: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.approved),
            rejected: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.rejected),
            cancelled: countOf(account_request_1.ACCOUNT_REQUEST_STATUS.cancelled),
        },
    };
};
exports.listOwnResetTargets = listOwnResetTargets;
/** Antrean lintas scope untuk Admin Global; bukan bulk approve. */
const listCredentialResetQueue = async (query) => {
    const status = text(query.status);
    const commissariatId = text(query.commissariatId);
    const periodId = text(query.periodId);
    if (status &&
        !Object.values(account_request_1.ACCOUNT_REQUEST_STATUS).includes(status))
        throw validationError('Status permintaan reset tidak dikenal.', { status: ['INVALID_STATUS'] });
    const where = { kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset };
    if (status)
        where.status = status;
    if (commissariatId)
        where.commissariatId = commissariatId;
    if (periodId)
        where.periodId = periodId;
    const scopeWhere = { kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset };
    const [rows, pending, approved, rejected, cancelled] = await Promise.all([
        resetContextDb(prisma_1.prisma).accountRequest.findMany({
            where,
            select: { ...REQUEST_SELECT_WITH_TARGET },
            // Paling lama menunggu lebih dulu: antrean review yang adil.
            orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
            take: 500,
        }),
        resetContextDb(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.pending },
        }),
        resetContextDb(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.approved },
        }),
        resetContextDb(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected },
        }),
        resetContextDb(prisma_1.prisma).accountRequest.count({
            where: { ...scopeWhere, status: account_request_1.ACCOUNT_REQUEST_STATUS.cancelled },
        }),
    ]);
    const [facts, notes] = await Promise.all([
        deliveryFactsForTargets(prisma_1.prisma, rows),
        requestNotesFor(prisma_1.prisma, rows.map((row) => row.id)),
    ]);
    return {
        generatedAt: new Date().toISOString(),
        filters: {
            status: status || null,
            commissariatId: commissariatId || null,
            periodId: periodId || null,
        },
        counts: { pending, approved, rejected, cancelled },
        items: rows.map((row) => ({
            ...resetFactOf(row, facts.get(row.id) ?? null, notes.get(row.id) ?? null),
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
            // `reviewer` sudah dibawa `resetFactOf`, jadi tidak diulang di sini:
            // satu sumber membuat kedua bentuk tampilan tidak dapat berbeda.
            requestedRole: row.requestedRole,
            ageHours: Math.max(0, Math.floor((Date.now() - row.submittedAt.getTime()) / 3600000)),
        })),
    };
};
exports.listCredentialResetQueue = listCredentialResetQueue;
const lockCredentialAccount = async (db, cmsAccountId) => {
    const rows = await db.$queryRaw `SELECT id, role, status, mustChangePassword, passwordVersion, userId FROM CmsAccount WHERE id = ${cmsAccountId} FOR UPDATE`;
    const account = rows[0];
    if (!account)
        throw new api_error_1.ApiError('NOT_FOUND', 'Akun target tidak ditemukan.', 404);
    return {
        id: account.id,
        role: account.role,
        status: account.status,
        mustChangePassword: Boolean(account.mustChangePassword),
        passwordVersion: Number(account.passwordVersion ?? 0),
        userId: account.userId,
    };
};
/**
 * Ganti kredensial akun target DI DALAM transaksi pemanggil.
 *
 * Langkahnya sama persis dengan `resetCredentialTx` T04 (yang belum diekspor):
 * kunci baris akun, ganti hash password, kembalikan `mustChangePassword`, naikkan
 * `passwordVersion`, cabut SELURUH sesi lama, hapus material delivery lama,
 * bersihkan delivery kedaluwarsa, lalu buat satu delivery `RESET` baru untuk
 * PENGAJU. Tidak ada akun, penugasan, username, peran, atau scope yang dibuat
 * atau diubah.
 */
const applyCredentialResetTx = async (db, input) => {
    const account = await lockCredentialAccount(db, input.targetAccountId);
    // Eskalasi peran: akun Admin Global tidak pernah menjadi target jalur ini.
    if (account.role === client_1.CmsRole.ADMIN_GLOBAL)
        throw new api_error_1.ApiError('FORBIDDEN', 'Akun Admin Global tidak dapat direset lewat permintaan reset akun Divisi; gunakan administrasi akun langsung.', 403, { targetAccountId: ['TARGET_ROLE_NOT_RESETTABLE'] });
    if (account.id === input.actorAccountId)
        throw new api_error_1.ApiError('FORBIDDEN', 'Permintaan reset tidak boleh menunjuk akun pengaju sendiri.', 403, { targetAccountId: ['SELF_RESET_NOT_ALLOWED'] });
    // Reset TIDAK PERNAH mengaktifkan akun; status diperiksa ulang di sini juga.
    if (account.status !== 'ACTIVE')
        throw new api_error_1.ApiError('CONFLICT', 'Akun target sedang nonaktif. Reset tidak mengaktifkan akun kembali; aktifkan lebih dulu lewat administrasi akun, lalu mintakan reset baru.', 409, { targetAccountId: ['TARGET_DISABLED'] });
    const user = await db.user.findUniqueOrThrow({
        where: { id: account.userId },
        select: { username: true },
    });
    const nextVersion = account.passwordVersion + 1;
    const temporaryPassword = (0, credential_delivery_service_1.generateTemporaryPassword)();
    const hashed = await (0, cms_account_provisioning_service_1.hashPassword)(temporaryPassword);
    const now = new Date();
    await db.user.update({ where: { id: account.userId }, data: { password: hashed } });
    await db.cmsAccount.update({
        where: { id: account.id },
        data: {
            mustChangePassword: true,
            passwordVersion: nextVersion,
            passwordChangedAt: now,
        },
    });
    // Sesi lama tidak boleh tetap hidup dengan password lama.
    const revokedSessions = await (0, cms_session_service_1.revokeCmsSessionsForAccount)(account.id, db);
    // Material delivery lama dicabut dan dihapus, bukan dibiarkan terbaca.
    const voidedDeliveries = await (0, credential_delivery_service_1.revokeDeliveriesForTarget)(db, account.id);
    await (0, credential_delivery_service_1.expireStaleDeliveries)(db, now);
    const delivery = await (0, credential_delivery_service_1.createCredentialDelivery)(db, {
        purpose: 'RESET',
        targetAccountId: account.id,
        // Kredensial baru hanya untuk PENGAJU; sekretaris lain ditolak T04.
        recipientAccountId: input.recipientAccountId,
        createdByAccountId: input.actorAccountId,
        passwordVersion: nextVersion,
        temporaryPassword,
    });
    return {
        targetAccountId: account.id,
        username: user.username,
        role: account.role,
        passwordVersion: nextVersion,
        revokedSessions,
        voidedDeliveries,
        delivery: (0, credential_delivery_service_1.toDeliveryMetadata)(delivery),
    };
};
/**
 * Setujui atau tolak satu permintaan reset.
 *
 * SELURUH keputusan berada dalam SATU `prisma.$transaction`: kunci baris
 * permintaan, pembacaan ULANG fakta (periode, akun target, penugasan target, akun
 * pengaju), penggantian kredensial akun target, penulisan keputusan, dan audit.
 * Kegagalan langkah mana pun menggulung semuanya, sehingga tidak pernah ada
 * permintaan `APPROVED` yang kredensialnya belum diganti, dan tidak pernah ada
 * password terganti tanpa keputusan.
 *
 * ATURAN PERIODE (satu-satunya perbedaan dari persetujuan akun baru T05):
 * persetujuan reset DITOLAK 403 pada periode tertutup, karena ia menerbitkan
 * kredensial sementara BARU atas nama akun orang lain — sebuah penulisan
 * period-bound. Penolakan tetap mungkin, dan Admin Global tetap dapat mereset
 * langsung lewat administrasi akun (T04) yang memang tidak dibatasi periode.
 */
const decideCredentialReset = async (session, requestId, input) => {
    const reason = (0, account_request_1.normalizeAccountRequestReason)(input.reason);
    const actorAccountId = session.cmsAccount.id;
    const outcome = await prisma_1.prisma.$transaction(async (tx) => {
        const locked = await lockResetRequestRow(tx, requestId);
        /*
         * Kind diperiksa dari baris terkunci: jalur reset tidak boleh memutuskan
         * pengajuan akun baru (dan sebaliknya). Pesannya menunjuk antrean yang benar.
         */
        if (locked.kind !== account_request_1.ACCOUNT_REQUEST_KIND.credentialReset)
            throw new api_error_1.ApiError('CONFLICT', 'Permintaan ini bukan permintaan reset kredensial. Keputusannya ada pada antrean pengajuan akun baru.', 409, { kind: ['WRONG_REQUEST_KIND'] });
        const requesterNow = await accountFacts(tx, locked.requesterAccountId);
        const targetNow = locked.targetAccountId
            ? await accountFacts(tx, locked.targetAccountId)
            : null;
        const periodRow = await tx.period.findUnique({
            where: { id: locked.periodId },
            select: { lifecycleStatus: true },
        });
        const targetAssignment = targetNow?.assignments.find((assignment) => assignment.commissariatId === locked.commissariatId &&
            assignment.periodId === locked.periodId);
        const facts = {
            decision: input.decision,
            status: locked.status,
            targetAccountExists: Boolean(targetNow),
            targetAssignmentMatches: Boolean(targetAssignment),
            targetAccountActive: targetNow?.status === 'ACTIVE',
            targetRoleResettable: Boolean(targetNow) && targetNow?.role !== client_1.CmsRole.ADMIN_GLOBAL,
            requesterAccountActive: requesterNow?.status === 'ACTIVE',
            requesterAssignmentMatches: requesterNow?.assignments.some((assignment) => assignment.commissariatId === locked.commissariatId &&
                assignment.periodId === locked.periodId) ?? false,
            periodLifecycleStatus: periodRow?.lifecycleStatus ?? 'CLOSED',
            reason,
        };
        const decision = (0, credential_reset_1.decideResetRequest)(facts);
        if (decision.kind === 'deny')
            throw new api_error_1.ApiError(decision.status === 400
                ? 'VALIDATION_ERROR'
                : decision.status === 403
                    ? 'FORBIDDEN'
                    : 'CONFLICT', decision.message, decision.status, { status: [decision.problem] });
        if (decision.kind === 'replay')
            return { kind: 'replay' };
        if (input.decision === 'REJECT') {
            await resetDelegate(tx).update({
                where: { id: locked.id },
                data: {
                    status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected,
                    reviewedByAccountId: actorAccountId,
                    reviewedAt: new Date(),
                    rejectionReason: reason,
                    // Klaim dilepas: permintaan baru yang eksplisit harus mungkin.
                    activeRequestKey: null,
                },
                select: { id: true },
            });
            await tx.auditEvent.create({
                data: {
                    cmsAccountId: actorAccountId,
                    action: exports.CREDENTIAL_RESET_REJECTED_ACTION,
                    entity: 'ACCOUNT_REQUEST',
                    entityId: locked.id,
                    oldStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                    newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.rejected,
                    commissariatId: locked.commissariatId,
                    periodId: locked.periodId,
                    divisionId: locked.divisionId,
                    metadata: {
                        kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
                        reason,
                        // Nama field sengaja tidak memakai kata "accountId" telanjang supaya
                        // tidak ada yang menyimpulkan reset menautkan akun hasil seperti T05.
                        targetAccountId: locked.targetAccountId,
                        requesterAccountId: locked.requesterAccountId,
                        // Keputusan baru = baris baru; keputusan lama tidak pernah diubah.
                        historyPreserved: true,
                        // Kredensial: tidak ada yang diterbitkan oleh penolakan.
                        credentialIssued: false,
                    },
                },
            });
            return { kind: 'decided' };
        }
        /* -------------------------------- APPROVE ------------------------------- */
        const reset = await applyCredentialResetTx(tx, {
            actorAccountId,
            targetAccountId: locked.targetAccountId ?? '',
            recipientAccountId: locked.requesterAccountId,
        });
        await resetDelegate(tx).update({
            where: { id: locked.id },
            data: {
                status: account_request_1.ACCOUNT_REQUEST_STATUS.approved,
                reviewedByAccountId: actorAccountId,
                reviewedAt: new Date(),
                rejectionReason: null,
                // `resultingAccountId` sengaja TIDAK ditulis: reset tidak melahirkan akun.
                activeRequestKey: null,
            },
            select: { id: true },
        });
        await tx.auditEvent.create({
            data: {
                cmsAccountId: actorAccountId,
                action: exports.CREDENTIAL_RESET_APPROVED_ACTION,
                entity: 'ACCOUNT_REQUEST',
                entityId: locked.id,
                oldStatus: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
                newStatus: account_request_1.ACCOUNT_REQUEST_STATUS.approved,
                commissariatId: locked.commissariatId,
                periodId: locked.periodId,
                divisionId: locked.divisionId,
                metadata: {
                    kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
                    targetAccountId: reset.targetAccountId,
                    targetUsername: reset.username,
                    targetRole: reset.role,
                    requesterAccountId: locked.requesterAccountId,
                    recipientAccountId: locked.requesterAccountId,
                    purpose: RESET_PURPOSE,
                    // UUID delivery: cukup untuk korelasi, tidak dapat dipakai ulang.
                    deliveryId: reset.delivery.id,
                    passwordVersion: reset.passwordVersion,
                    mustChangePassword: true,
                    revokedSessions: reset.revokedSessions,
                    voidedDeliveries: reset.voidedDeliveries,
                    accountRecreated: false,
                    usernameChanged: false,
                    scopeChanged: false,
                },
            },
        });
        /*
         * Kedua fakta tetap ini ditulis DI SINI, bukan hanya di lapisan respons:
         * `Outcome` bertipe penuh, sehingga hasil transaksi sudah memenuhi kontrak
         * `CredentialResetDecisionResult` tanpa penambalan di luar. Reset tidak
         * pernah membuat akun dan selalu memaksa ganti password, jadi nilainya
         * memang konstan — bukan sesuatu yang perlu dihitung.
         */
        return {
            kind: 'reset',
            reset: { ...reset, mustChangePassword: true, accountRecreated: false },
        };
    });
    const row = await readResetRequest(prisma_1.prisma, requestId);
    const facts = await deliveryFactsForTargets(prisma_1.prisma, [row]);
    const request = await resetViewOf(prisma_1.prisma, row, facts.get(row.id) ?? null);
    if (outcome.kind === 'reset')
        return { request, replayed: false, reset: outcome.reset };
    /*
     * `replayed` HANYA benar bila tidak ada keputusan baru yang ditulis. Sebuah
     * penolakan yang baru saja diputuskan adalah keputusan BARU (`replayed: false`)
     * — menyatukannya dengan pemutaran ulang akan membuat UI melaporkan
     * "sudah diputuskan sebelumnya" untuk keputusan yang baru saja diambilnya.
     */
    return { request, replayed: outcome.kind === 'replay', reset: null };
};
exports.decideCredentialReset = decideCredentialReset;
/* ------------------------------------------------------------------------- *
 * 7. Hook penutupan Periode (T02)
 * ------------------------------------------------------------------------- */
/**
 * Inventaris penutupan untuk permintaan reset yang belum diputuskan.
 *
 * KUNCI SENDIRI (`credential-resets`), bukan `account-requests`: registri T02
 * menolak kunci ganda, dan T05 sudah memegang kunci itu dengan aturan yang
 * berbeda (di sana hanya pengajuan akun BARU yang dihitung). Konsekuensinya
 * kedua item tampil berdampingan di inventaris penutupan, masing-masing dengan
 * resolver-nya sendiri.
 *
 * Invariant T02 dipenuhi secara STRUKTURAL: `count` = `records.length` dari SATU
 * pembacaan, sehingga item ber-`kind` ini tidak mungkin melaporkan jumlah yang
 * berbeda dari rinciannya.
 */
const credentialResetClosureInventory = async (db, periodId) => {
    const rows = await (0, account_request_service_1.requestDb)(db).accountRequest.findMany({
        where: {
            periodId,
            kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
            status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
        },
        select: {
            id: true,
            status: true,
            targetAccountId: true,
            division: { select: { name: true } },
            requester: { select: { user: { select: { name: true } } } },
        },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    return [
        {
            key: exports.CREDENTIAL_RESET_INVENTORY_KEY,
            label: 'Permintaan reset kredensial belum diputuskan',
            count: rows.length,
            kind: exports.CREDENTIAL_RESET_WORK_KIND,
            records: rows.map((item) => ({
                id: item.id,
                label: `Reset kredensial ${item.division.name} (diminta ${item.requester.user.name})`,
                status: item.status,
            })),
        },
    ];
};
exports.credentialResetClosureInventory = credentialResetClosureInventory;
/**
 * Resolver penutupan: membatalkan SATU permintaan reset yang belum diputuskan
 * dengan alasan wajib. Keputusan yang sudah diambil tidak pernah disentuh, dan
 * `changed !== 1` dilaporkan sebagai 409 oleh `master.controller#resolvePeriodWork`.
 *
 * Filter `kind` eksplisit: resolver ini tidak boleh membatalkan pengajuan akun
 * baru milik T05, dan resolver T05 juga sudah memfilter kind-nya sendiri.
 */
const resolveCredentialResetWork = async (input) => {
    const before = await (0, account_request_service_1.requestDb)(input.db).accountRequest.findFirst({
        where: { id: input.id, periodId: input.periodId },
        select: {
            status: true,
            kind: true,
            divisionId: true,
            targetAccountId: true,
            submittedAt: true,
        },
    });
    const changed = (await resetDelegate(input.db).updateMany({
        where: {
            id: input.id,
            periodId: input.periodId,
            kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
            status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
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
exports.resolveCredentialResetWork = resolveCredentialResetWork;
let registered = false;
/**
 * Daftarkan seam downstream satu kali.
 *
 * Idempoten: registri T02 menolak kunci ganda, dan modul dapat dimuat lebih dari
 * sekali (router, controller, pengujian).
 */
const registerCredentialResetHooks = () => {
    if (registered)
        return;
    registered = true;
    (0, period_lifecycle_service_1.registerPeriodInventoryProvider)(exports.CREDENTIAL_RESET_INVENTORY_KEY, exports.credentialResetClosureInventory);
    (0, period_lifecycle_service_1.registerPeriodWorkResolver)(exports.CREDENTIAL_RESET_WORK_KIND, {
        statuses: [account_request_1.ACCOUNT_REQUEST_STATUS.pending],
        entity: 'ACCOUNT_REQUEST',
        resolve: exports.resolveCredentialResetWork,
    });
};
exports.registerCredentialResetHooks = registerCredentialResetHooks;
/** Status yang dapat dibatalkan lewat penutupan Periode (untuk pengujian). */
const credentialResetCancellableStatuses = () => [
    account_request_1.ACCOUNT_REQUEST_STATUS.pending,
];
exports.credentialResetCancellableStatuses = credentialResetCancellableStatuses;
/*
 * Sama seperti T05: pendaftaran terjadi saat modul dimuat supaya inventaris
 * penutupan tidak pernah kehilangan permintaan reset hanya karena urutan impor
 * route. `registerCredentialResetHooks` tetap idempoten.
 */
(0, exports.registerCredentialResetHooks)();
/** Alasan panjang alasan keputusan, dipakai UI untuk validasi awal. */
exports.RESET_REASON_MAX_LENGTH = account_request_1.ACCOUNT_REQUEST_MAX_REASON_LENGTH;
/** Hash kunci operasi pengajuan; diekspor untuk pengujian tanpa kripto. */
const resetOperationKeyHash = (operationKey) => (0, credential_delivery_service_1.hashOperationKey)(operationKey);
exports.resetOperationKeyHash = resetOperationKeyHash;
