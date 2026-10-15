"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.disclosureLimits = exports.replacePasswordWithVersionBump = exports.verifyLoginCredentials = exports.changeOwnPassword = exports.setAccountStatus = exports.resetAccountCredential = exports.provisionSecretaryAccount = exports.createFingerprintParts = exports.provisionSecretaryAccountTx = exports.assertNoClientSecrets = exports.releaseAccountScopeKey = exports.assertUsernameShape = exports.hashPassword = exports.assertPasswordEffectivelyChanged = exports.assertPasswordShape = exports.resolveAccountScope = exports.computeActiveScopeKey = exports.isUniqueViolation = exports.OPERATION_KIND = exports.PROVISIONABLE_ROLES = exports.MIN_PASSWORD_LENGTH = exports.MAX_PASSWORD_BYTES = void 0;
const bcrypt_1 = __importDefault(require("bcrypt"));
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const period_lifecycle_service_1 = require("./period-lifecycle.service");
const account_scope_1 = require("../domain/account-scope");
Object.defineProperty(exports, "MAX_PASSWORD_BYTES", { enumerable: true, get: function () { return account_scope_1.MAX_PASSWORD_BYTES; } });
Object.defineProperty(exports, "MIN_PASSWORD_LENGTH", { enumerable: true, get: function () { return account_scope_1.MIN_PASSWORD_LENGTH; } });
Object.defineProperty(exports, "computeActiveScopeKey", { enumerable: true, get: function () { return account_scope_1.computeActiveScopeKey; } });
const credential_delivery_service_1 = require("./credential-delivery.service");
exports.PROVISIONABLE_ROLES = [
    client_1.CmsRole.SEKRETARIS_UMUM,
    client_1.CmsRole.SEKRETARIS_DIVISI,
];
exports.OPERATION_KIND = {
    createAccount: "CMS_ACCOUNT_CREATE",
    resetCredential: "CMS_ACCOUNT_CREDENTIAL_RESET",
};
const text = (value) => (typeof value === "string" ? value.trim() : "");
const validationError = (message, fields) => new api_error_1.ApiError("VALIDATION_ERROR", message, 400, fields);
const isUniqueViolation = (error, target) => {
    if (typeof error !== "object" || error === null)
        return false;
    const candidate = error;
    if (candidate.code !== "P2002")
        return false;
    if (!target)
        return true;
    const raw = candidate.meta?.target;
    const fields = Array.isArray(raw) ? raw.map(String) : [String(raw ?? "")];
    return fields.some((field) => field.includes(target));
};
exports.isUniqueViolation = isUniqueViolation;
const scopeConflict = (role, labels) => new api_error_1.ApiError("CONFLICT", role === client_1.CmsRole.SEKRETARIS_UMUM
    ? `Sudah ada akun Sekretaris umum aktif untuk ${labels.commissariatName} periode ${labels.periodLabel}. Nonaktifkan atau pakai akun itu alih-alih membuat yang baru.`
    : `Sudah ada akun Sekretaris divisi aktif untuk ${labels.divisionName ?? "divisi tersebut"} pada ${labels.commissariatName} periode ${labels.periodLabel}. Nonaktifkan atau pakai akun itu alih-alih membuat yang baru.`, 409);
/**
 * Validasi relasi Komisariat–Periode–Divisi di server. Client tidak boleh
 * menentukan scope yang bertentangan dengan data master.
 */
const resolveAccountScope = async (db, role, raw) => {
    if (!exports.PROVISIONABLE_ROLES.includes(role))
        throw validationError("Alur ini hanya membuat akun Sekretaris umum atau Sekretaris divisi.", { role: ["INVALID_ROLE"] });
    const commissariatId = text(raw.commissariatId);
    const periodId = text(raw.periodId);
    if (!commissariatId || !periodId)
        throw validationError("Komisariat dan periode wajib dipilih.", {
            commissariatId: commissariatId ? [] : ["REQUIRED"],
            periodId: periodId ? [] : ["REQUIRED"],
            scope: ["REQUIRED"],
        });
    const [commissariat, period] = await Promise.all([
        db.commissariat.findUnique({
            where: { id: commissariatId },
            select: { id: true, name: true },
        }),
        db.period.findUnique({
            where: { id: periodId },
            select: { id: true, label: true, commissariatId: true, lifecycleStatus: true },
        }),
    ]);
    if (!commissariat)
        throw validationError("Komisariat tidak ditemukan.", {
            commissariatId: ["NOT_FOUND"],
        });
    if (!period || period.commissariatId !== commissariatId)
        throw validationError("Periode tersebut bukan milik komisariat yang dipilih.", {
            periodId: ["INVALID_SCOPE"],
        });
    if (role === client_1.CmsRole.SEKRETARIS_UMUM)
        return {
            commissariatId,
            periodId,
            divisionId: null,
            commissariatName: commissariat.name,
            periodLabel: period.label,
            periodLifecycleStatus: period.lifecycleStatus,
            divisionName: null,
        };
    const divisionId = text(raw.divisionId);
    if (!divisionId)
        throw validationError("Divisi wajib dipilih.", { divisionId: ["REQUIRED"] });
    const division = await db.division.findFirst({
        where: { id: divisionId, commissariatId, periodId },
        select: { id: true, name: true },
    });
    if (!division)
        throw validationError("Divisi tidak termasuk komisariat dan periode yang dipilih.", {
            divisionId: ["INVALID_DIVISION"],
        });
    return {
        commissariatId,
        periodId,
        divisionId: division.id,
        commissariatName: commissariat.name,
        periodLabel: period.label,
        periodLifecycleStatus: period.lifecycleStatus,
        divisionName: division.name,
    };
};
exports.resolveAccountScope = resolveAccountScope;
/** Validasi format password baru; menolak input yang tidak dapat dibedakan bcrypt. */
const assertPasswordShape = (password, field) => {
    const issue = (0, account_scope_1.passwordShapeIssue)(password);
    if (issue === "MIN_LENGTH")
        throw validationError(`Password minimal ${account_scope_1.MIN_PASSWORD_LENGTH} karakter.`, { [field]: ["MIN_LENGTH"] });
    if (issue === "TOO_LONG")
        throw validationError(`Password maksimal ${account_scope_1.MAX_PASSWORD_BYTES} byte agar tidak dipotong oleh penyimpanan hash.`, { [field]: ["TOO_LONG"] });
};
exports.assertPasswordShape = assertPasswordShape;
/**
 * Password sementara tidak boleh bertahan sebagai password permanen. Perbandingan
 * memakai bcrypt, bukan kesamaan string: "TempPass123" dan "TempPass123xxxx"
 * (di luar 72 byte bcrypt) harus sama-sama ditolak.
 */
const assertPasswordEffectivelyChanged = async (newPassword, currentHash) => {
    // bcrypt.compare sudah menangani pemotongan 72 byte: password baru yang
    // hanya berbeda setelah byte ke-72 tetap dianggap sama dan ditolak. Input
    // yang lebih panjang dari 72 byte sendiri sudah ditolak `assertPasswordShape`.
    if (await bcrypt_1.default.compare(newPassword, currentHash))
        throw validationError("Password baru harus berbeda dari password saat ini.", { newPassword: ["SAME_AS_CURRENT"] });
};
exports.assertPasswordEffectivelyChanged = assertPasswordEffectivelyChanged;
const hashPassword = (password) => bcrypt_1.default.hash(password, account_scope_1.BCRYPT_COST);
exports.hashPassword = hashPassword;
/** Kunci baris akun; dipakai semua jalur yang mengubah kredensial/status. */
const lockAccount = async (db, cmsAccountId) => {
    const rows = await db.$queryRaw `SELECT id, role, status, mustChangePassword, passwordVersion, userId FROM CmsAccount WHERE id = ${cmsAccountId} FOR UPDATE`;
    const account = rows[0];
    if (!account)
        throw new api_error_1.ApiError("NOT_FOUND", "Akun tidak ditemukan.", 404);
    return {
        ...account,
        mustChangePassword: Boolean(account.mustChangePassword),
        passwordVersion: Number(account.passwordVersion ?? 0),
    };
};
const audit = async (db, actorAccountId, data) => {
    await db.auditEvent.create({
        data: {
            cmsAccountId: actorAccountId,
            action: data.action,
            entity: "CMS_ACCOUNT",
            entityId: data.entityId,
            oldStatus: data.oldStatus ?? null,
            newStatus: data.newStatus ?? null,
            commissariatId: data.scope?.commissariatId ?? null,
            periodId: data.scope?.periodId ?? null,
            divisionId: data.scope?.divisionId ?? null,
            metadata: data.metadata ?? client_1.Prisma.JsonNull,
        },
    });
};
const readOperation = async (db, input) => db.accountOperation.findUnique({
    where: {
        authenticatedSessionId_operationKind_operationKeyHash: {
            authenticatedSessionId: input.sessionId,
            operationKind: input.operationKind,
            operationKeyHash: (0, credential_delivery_service_1.hashOperationKey)(input.operationKey),
        },
    },
});
const fingerprintOf = (input) => (0, credential_delivery_service_1.hashRequestFingerprint)([input.operationKind, ...input.fingerprintParts]);
const replayOrConflict = (record, fingerprint) => {
    if (record.requestFingerprint !== fingerprint)
        throw new api_error_1.ApiError("CONFLICT", "Kunci operasi ini sudah dipakai untuk permintaan yang berbeda. Muat ulang halaman lalu ulangi dengan kunci operasi baru.", 409);
    return {
        state: "replay",
        resultingAccountId: record.resultingAccountId,
        resultingDeliveryId: record.resultingDeliveryId,
        responseSnapshot: record.responseSnapshot,
    };
};
/**
 * Klaim idempotensi di dalam transaksi. Kunci unik
 * `[authenticatedSessionId, operationKind, operationKeyHash]` adalah penengah
 * balapan; pre-check hanya membuat pesan lebih ramah.
 */
const claimOperation = async (db, input) => {
    const operationKey = text(input.operationKey);
    if (!operationKey || operationKey.length > 200)
        throw validationError("Kunci operasi wajib dikirim agar percobaan ulang tidak membuat akun atau kredensial kedua.", { operationKey: ["REQUIRED"] });
    const fingerprint = fingerprintOf(input);
    const existing = await readOperation(db, input);
    if (existing)
        return replayOrConflict(existing, fingerprint);
    const created = await db.accountOperation.create({
        data: {
            actorAccountId: input.actorAccountId,
            authenticatedSessionId: input.sessionId,
            operationKind: input.operationKind,
            operationKeyHash: (0, credential_delivery_service_1.hashOperationKey)(operationKey),
            requestFingerprint: fingerprint,
        },
    });
    return { state: "claimed", id: created.id };
};
const completeOperation = async (db, operationId, result) => {
    await db.accountOperation.update({
        where: { id: operationId },
        data: {
            resultingAccountId: result.resultingAccountId,
            resultingDeliveryId: result.resultingDeliveryId,
            responseSnapshot: result.responseSnapshot,
        },
    });
};
/**
 * Snapshot idempoten harus JSON-safe. Tanggal disimpan sebagai ISO-8601 supaya
 * bentuk yang diputar ulang sama dengan yang dilihat client lewat `res.json()`
 * (Date selalu diserialisasi menjadi string pada respons HTTP).
 */
const toJsonSnapshot = (value) => JSON.parse(JSON.stringify(value, (_key, item) => item instanceof Date ? item.toISOString() : item));
/**
 * Tandai snapshot tersimpan sebagai pemutaran ulang.
 *
 * Snapshot dibangun saat operasi BENAR-BENAR berjalan, jadi ia selalu memuat
 * `replayed: false`. Mengembalikannya apa adanya membuat pemutaran ulang
 * mengaku sebagai pembuatan baru: UI memberi tahu admin bahwa akun "dibuat"
 * padahal tidak ada baris yang ditulis. Flag-nya dibalik di sini, satu tempat
 * untuk keempat jalur pemutaran ulang.
 */
const asReplay = (snapshot) => ({
    ...snapshot,
    replayed: true,
});
const assertUsernameShape = (username) => {
    if (!(0, account_scope_1.isValidAccountUsername)(username))
        throw validationError("Username hanya boleh huruf kecil, angka, titik, garis bawah, atau strip (3 sampai 31 karakter).", { username: ["INVALID_FORMAT"] });
};
exports.assertUsernameShape = assertUsernameShape;
/** Kunci scope dilepas saat pemiliknya tidak lagi aktif; histori tetap utuh. */
const releaseAccountScopeKey = async (db, cmsAccountId) => {
    await db.cmsAssignment.updateMany({
        where: { cmsAccountId, activeScopeKey: { not: null } },
        data: { activeScopeKey: null },
    });
};
exports.releaseAccountScopeKey = releaseAccountScopeKey;
/**
 * Cari akun AKTIF lain yang sudah memegang scope operasional yang sama.
 *
 * Dua bentuk pemeriksaan, keduanya diperlukan:
 *  1. lewat `activeScopeKey` (jalur cepat, menghasilkan pesan ramah);
 *  2. lewat tuple scope + role akun pemilik (menangkap baris warisan yang belum
 *     di-backfill, sehingga aturan tetap berlaku sebelum backfill dijalankan).
 *
 * Index unik tetap penengah balapan yang sebenarnya; pre-check hanya membuat
 * pesan lebih ramah dan menutup celah sebelum backfill.
 */
const findScopeHolder = async (db, input) => {
    const byKey = await db.cmsAssignment.findFirst({
        where: { activeScopeKey: input.scopeKey, NOT: { id: input.assignmentId } },
        select: { id: true, cmsAccountId: true },
    });
    if (byKey)
        return byKey;
    return db.cmsAssignment.findFirst({
        where: {
            NOT: { id: input.assignmentId },
            active: true,
            commissariatId: input.labels.commissariatId,
            periodId: input.labels.periodId,
            divisionId: input.role === client_1.CmsRole.SEKRETARIS_DIVISI ? input.labels.divisionId : null,
            cmsAccount: { role: input.role, status: "ACTIVE" },
        },
        select: { id: true, cmsAccountId: true },
    });
};
/** Satu klaim scope per akun aktif; index unik yang memutuskan balapan. */
const claimScopeKey = async (db, input) => {
    const key = (0, account_scope_1.computeActiveScopeKey)(input.role, input.labels);
    if (!key)
        return;
    const conflicting = await findScopeHolder(db, {
        assignmentId: input.assignmentId,
        role: input.role,
        scopeKey: key,
        labels: input.labels,
    });
    if (conflicting)
        throw scopeConflict(input.role, input.labels);
    try {
        await db.cmsAssignment.update({
            where: { id: input.assignmentId },
            data: { activeScopeKey: key },
        });
    }
    catch (error) {
        if ((0, exports.isUniqueViolation)(error, "activeScopeKey"))
            throw scopeConflict(input.role, input.labels);
        throw error;
    }
};
const assertNoClientSecrets = (body) => {
    const field = (0, account_scope_1.findClientSuppliedSecret)(body);
    if (field)
        throw validationError("Password tidak boleh dikirim dari client; sistem membuat password sementara acak.", { [field]: ["NOT_ALLOWED"] });
};
exports.assertNoClientSecrets = assertNoClientSecrets;
/**
 * Komposisi provisioning di dalam transaksi milik PEMANGGIL.
 *
 * Diekspor untuk tiket yang harus menyatukan keputusan dan pembuatan akun dalam
 * satu transaksi (mis. persetujuan pengajuan akun T05). Pemanggil bertanggung
 * jawab menyediakan `db` sebagai `TransactionClient` yang sedang aktif dan
 * memakai `db` itu untuk seluruh penulisan lain di transaksi yang sama.
 *
 * Jalur ini TIDAK menutup transaksi sendiri: kalau pemanggil menggulung
 * transaksinya, akun, penugasan, dan delivery ikut tergulung — itulah alasan
 * ekspornya ada, supaya "pengajuan disetujui" dan "akun dibuat" tidak dapat
 * terpisah.
 */
const provisionSecretaryAccountTx = async (db, input) => {
    const role = text(input.role);
    const username = text(input.username).toLowerCase();
    const name = text(input.name);
    (0, exports.assertUsernameShape)(username);
    if (!name || name.length > 120)
        throw validationError("Nama operator wajib diisi (maksimal 120 karakter).", {
            name: ["REQUIRED"],
        });
    const claim = await claimOperation(db, provisionClaimInput(input));
    if (claim.state === "replay") {
        if (claim.responseSnapshot)
            return asReplay(claim.responseSnapshot);
        throw new api_error_1.ApiError("CONFLICT", "Permintaan ini sudah diproses; muat ulang daftar akun untuk melihat hasilnya.", 409);
    }
    const scope = await (0, exports.resolveAccountScope)(db, role, {
        commissariatId: input.commissariatId,
        periodId: input.periodId,
        divisionId: input.divisionId,
    });
    // Provisioning akun BARU selalu butuh periode terbuka; lock Periode diambil
    // di transaksi yang sama dengan pembuatan akun.
    await (0, period_lifecycle_service_1.assertPeriodOpen)(scope.periodId, db);
    const existingUser = await db.user.findUnique({
        where: { username },
        select: { id: true, cmsAccount: { select: { id: true, role: true } } },
    });
    if (existingUser)
        throw new api_error_1.ApiError("CONFLICT", existingUser.cmsAccount
            ? "Username sudah dipakai akun operator lain."
            : "Username sudah dipakai.", 409, { username: ["TAKEN"] });
    const temporaryPassword = (0, credential_delivery_service_1.generateTemporaryPassword)();
    const hashed = await (0, exports.hashPassword)(temporaryPassword);
    const now = new Date();
    const user = await db.user.create({
        // `User.role` menyimpan peran untuk kompatibilitas; otorisasi CMS selalu
        // memakai `CmsAccount.role` (lihat cms-session/cms-scope).
        data: { username, name, password: hashed, role },
        select: { id: true },
    });
    const account = await db.cmsAccount.create({
        data: {
            userId: user.id,
            role,
            status: "ACTIVE",
            mustChangePassword: true,
            passwordVersion: 1,
            passwordChangedAt: now,
        },
        select: { id: true },
    });
    const assignment = await db.cmsAssignment.create({
        data: {
            cmsAccountId: account.id,
            commissariatId: scope.commissariatId,
            periodId: scope.periodId,
            divisionId: scope.divisionId,
            active: true,
        },
        select: { id: true },
    });
    await claimScopeKey(db, { assignmentId: assignment.id, role, labels: scope });
    const delivery = await (0, credential_delivery_service_1.createCredentialDelivery)(db, {
        purpose: "CREATE",
        targetAccountId: account.id,
        recipientAccountId: input.recipientAccountId ?? input.actorAccountId,
        createdByAccountId: input.actorAccountId,
        passwordVersion: 1,
        temporaryPassword,
    });
    const scopePayment = {
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        divisionId: scope.divisionId,
    };
    const response = {
        id: account.id,
        username,
        name,
        role,
        status: "ACTIVE",
        mustChangePassword: true,
        scope: scopePayment,
        scopeLabels: {
            commissariat: scope.commissariatName,
            period: scope.periodLabel,
            periodLifecycleStatus: scope.periodLifecycleStatus,
            division: scope.divisionName,
        },
        delivery: (0, credential_delivery_service_1.toDeliveryMetadata)(delivery),
        loginUrl: null,
        replayed: false,
    };
    await completeOperation(db, claim.id, {
        resultingAccountId: account.id,
        resultingDeliveryId: delivery.id,
        responseSnapshot: toJsonSnapshot(response),
    });
    await audit(db, input.actorAccountId, {
        action: "CREATED",
        entityId: account.id,
        scope: scopePayment,
        newStatus: "ACTIVE",
        metadata: {
            role,
            username,
            purpose: "CREATE",
            deliveryId: delivery.id,
            recipientAccountId: input.recipientAccountId ?? input.actorAccountId,
            passwordVersion: 1,
            deliveryExpiresAt: delivery.expiresAt.toISOString(),
            mustChangePassword: true,
            operationId: claim.id,
        },
    });
    return response;
};
exports.provisionSecretaryAccountTx = provisionSecretaryAccountTx;
/**
 * Bagian fingerprint create yang dinormalkan sekali dan dipakai baik oleh
 * transaksi maupun jalur pemulihan balapan, sehingga nilai keduanya identik.
 *
 * Diekspor supaya pemanggil yang menyusun `ProvisionInput` sendiri (mis.
 * persetujuan pengajuan akun T05) menghasilkan fingerprint yang sama dengan
 * jalur HTTP: kalau normalisasinya berbeda, percobaan ulang yang sah akan
 * dianggap permintaan berbeda dan berujung konflik palsu.
 */
const createFingerprintParts = (raw) => [
    text(raw.role),
    text(raw.username).toLowerCase(),
    text(raw.name),
    text(raw.commissariatId),
    text(raw.periodId),
    text(raw.divisionId),
];
exports.createFingerprintParts = createFingerprintParts;
/** Bentuk input klaim dari `ProvisionInput` supaya fingerprint kedua jalur identik. */
const provisionClaimInput = (input) => ({
    actorAccountId: input.actorAccountId,
    sessionId: input.actorSessionId,
    operationKind: exports.OPERATION_KIND.createAccount,
    operationKey: text(input.operationKey),
    fingerprintParts: input.fingerprintParts,
});
/**
 * Buat akun sekretaris langsung (tanpa pengajuan) beserta delivery kredensial.
 * Permintaan berulang dengan kunci operasi yang sama mengembalikan hasil yang
 * sama tanpa membuat akun atau kredensial kedua.
 */
const provisionSecretaryAccount = async (session, body) => {
    (0, exports.assertNoClientSecrets)(body);
    const input = {
        actorAccountId: session.cmsAccount.id,
        actorSessionId: session.id,
        role: body.role,
        username: body.username,
        name: body.name,
        commissariatId: body.commissariatId,
        periodId: body.periodId,
        divisionId: body.divisionId,
        operationKey: body.operationKey,
        fingerprintParts: (0, exports.createFingerprintParts)(body),
    };
    try {
        return await prisma_1.prisma.$transaction((tx) => (0, exports.provisionSecretaryAccountTx)(tx, input));
    }
    catch (error) {
        /*
         * Dua permintaan paralel dengan kunci operasi yang sama: yang kalah
         * menabrak index unik `AccountOperation`. Pemulihan di sini hanya membaca
         * ulang klaim yang menang dan memutar hasilnya — tidak pernah membuat akun
         * atau kredensial kedua.
         */
        if ((0, exports.isUniqueViolation)(error, "AccountOperation")) {
            const record = await readOperation(prisma_1.prisma, {
                sessionId: input.actorSessionId,
                operationKind: exports.OPERATION_KIND.createAccount,
                operationKey: text(input.operationKey),
            });
            if (record) {
                const replay = replayOrConflict(record, fingerprintOf(provisionClaimInput(input)));
                if (replay.responseSnapshot)
                    return asReplay(replay.responseSnapshot);
            }
        }
        throw error;
    }
};
exports.provisionSecretaryAccount = provisionSecretaryAccount;
const resetCredentialTx = async (db, input) => {
    const claim = await claimOperation(db, {
        actorAccountId: input.actorAccountId,
        sessionId: input.actorSessionId,
        operationKind: exports.OPERATION_KIND.resetCredential,
        operationKey: text(input.operationKey),
        fingerprintParts: [input.targetAccountId],
    });
    if (claim.state === "replay") {
        if (claim.responseSnapshot)
            return asReplay(claim.responseSnapshot);
        throw new api_error_1.ApiError("CONFLICT", "Permintaan reset ini sudah diproses; muat ulang daftar akun untuk melihat hasilnya.", 409);
    }
    const account = await lockAccount(db, input.targetAccountId);
    if (account.role === client_1.CmsRole.ADMIN_GLOBAL && account.id === input.actorAccountId)
        throw validationError("Akun Admin Global yang sedang dipakai tidak dapat direset dari halaman ini; pakai ganti password mandiri.", { accountId: ["SELF_RESET_NOT_ALLOWED"] });
    const assignment = await db.cmsAssignment.findFirst({
        where: { cmsAccountId: account.id, active: true },
        select: { commissariatId: true, periodId: true, divisionId: true },
    });
    const scope = assignment?.commissariatId && assignment.periodId
        ? {
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
        }
        : null;
    // Pemulihan password akun yang sudah berwenang tetap boleh walau periode
    // ditutup (akses Berita berlanjut): guard periode sengaja TIDAK dipanggil.
    // Akun nonaktif harus diaktifkan lebih dulu secara eksplisit.
    if (account.status !== "ACTIVE")
        throw new api_error_1.ApiError("CONFLICT", "Akun sedang nonaktif. Aktifkan akun lebih dulu, lalu reset kredensialnya.", 409, { accountId: ["DISABLED"] });
    const user = await db.user.findUniqueOrThrow({
        where: { id: account.userId },
        select: { username: true, password: true },
    });
    const nextVersion = account.passwordVersion + 1;
    const temporaryPassword = (0, credential_delivery_service_1.generateTemporaryPassword)();
    const hashed = await (0, exports.hashPassword)(temporaryPassword);
    const now = new Date();
    await db.user.update({ where: { id: account.userId }, data: { password: hashed } });
    await db.cmsAccount.update({
        where: { id: account.id },
        data: { mustChangePassword: true, passwordVersion: nextVersion, passwordChangedAt: now },
    });
    const sessionRevocation = await db.cmsSession.updateMany({
        where: { cmsAccountId: account.id, revokedAt: null },
        data: { revokedAt: now },
    });
    const voidedDeliveries = await (0, credential_delivery_service_1.revokeDeliveriesForTarget)(db, account.id);
    await (0, credential_delivery_service_1.expireStaleDeliveries)(db, now);
    const delivery = await (0, credential_delivery_service_1.createCredentialDelivery)(db, {
        purpose: "RESET",
        targetAccountId: account.id,
        recipientAccountId: input.actorAccountId,
        createdByAccountId: input.actorAccountId,
        passwordVersion: nextVersion,
        temporaryPassword,
    });
    const response = {
        accountId: account.id,
        username: user.username,
        role: account.role,
        status: "ACTIVE",
        mustChangePassword: true,
        scope,
        delivery: (0, credential_delivery_service_1.toDeliveryMetadata)(delivery),
        sessionCount: sessionRevocation.count,
        voidedDeliveries,
        replayed: false,
    };
    await completeOperation(db, claim.id, {
        resultingAccountId: account.id,
        resultingDeliveryId: delivery.id,
        responseSnapshot: toJsonSnapshot(response),
    });
    await audit(db, input.actorAccountId, {
        action: "RESET_PASSWORD",
        entityId: account.id,
        scope: scope ?? undefined,
        metadata: {
            username: user.username,
            role: account.role,
            purpose: "RESET",
            deliveryId: delivery.id,
            passwordVersion: nextVersion,
            revokedSessions: sessionRevocation.count,
            voidedDeliveries,
            operationId: claim.id,
        },
    });
    return response;
};
/**
 * Primitif reset langsung: mengganti password akun yang sudah ada dengan
 * kredensial sementara baru — tanpa membuat ulang akun dan tanpa kehilangan
 * kepemilikan konten. Boleh dipakai pada periode tertutup.
 */
const resetAccountCredential = async (session, targetAccountId, operationKey) => {
    const input = {
        actorAccountId: session.cmsAccount.id,
        actorSessionId: session.id,
        targetAccountId,
        operationKey,
    };
    try {
        return await prisma_1.prisma.$transaction((tx) => resetCredentialTx(tx, input));
    }
    catch (error) {
        if ((0, exports.isUniqueViolation)(error, "AccountOperation")) {
            const record = await readOperation(prisma_1.prisma, {
                sessionId: input.actorSessionId,
                operationKind: exports.OPERATION_KIND.resetCredential,
                operationKey: text(input.operationKey),
            });
            if (record?.responseSnapshot)
                return asReplay(record.responseSnapshot);
        }
        throw error;
    }
};
exports.resetAccountCredential = resetAccountCredential;
const setStatusTx = async (db, input) => {
    const account = await lockAccount(db, input.targetAccountId);
    if (input.status === "DISABLED" && account.id === input.actorAccountId)
        throw validationError("Akun yang sedang dipakai tidak dapat dinonaktifkan.", { accountId: ["SELF_DISABLE_NOT_ALLOWED"] });
    if (account.status === input.status)
        return {
            id: account.id,
            status: account.status,
            revokedSessions: 0,
            releasedScopeKey: false,
            reclaimedScopeKey: false,
            voidedDeliveries: 0,
        };
    const now = new Date();
    const assignment = await db.cmsAssignment.findFirst({
        where: { cmsAccountId: account.id, active: true },
        select: { id: true, commissariatId: true, periodId: true, divisionId: true },
    });
    const scope = assignment?.commissariatId && assignment.periodId
        ? {
            commissariatId: assignment.commissariatId,
            periodId: assignment.periodId,
            divisionId: assignment.divisionId ?? null,
        }
        : undefined;
    let revokedSessions = 0;
    let releasedScopeKey = false;
    let reclaimedScopeKey = false;
    let voidedDeliveries = 0;
    if (input.status === "DISABLED") {
        voidedDeliveries =
            (await (0, credential_delivery_service_1.revokeDeliveriesForTarget)(db, account.id)) +
                (await (0, credential_delivery_service_1.revokeDeliveriesForRecipient)(db, account.id));
        await db.cmsAccount.update({ where: { id: account.id }, data: { status: "DISABLED" } });
        releasedScopeKey = Boolean(assignment);
        await (0, exports.releaseAccountScopeKey)(db, account.id);
        revokedSessions = (await db.cmsSession.updateMany({
            where: { cmsAccountId: account.id, revokedAt: null },
            data: { revokedAt: now },
        })).count;
    }
    else {
        /*
         * Enable = pemulihan status, bukan provisioning tahunan: tidak membuka
         * periode dan tidak pernah membuat kredensial baru. Scope tetap divalidasi
         * ulang terhadap data master supaya akun tidak diaktifkan menuju
         * Komisariat/Periode/Divisi yang sudah tidak ada.
         */
        if (assignment?.commissariatId && assignment.periodId) {
            let labels;
            try {
                labels = await (0, exports.resolveAccountScope)(db, account.role, {
                    commissariatId: assignment.commissariatId,
                    periodId: assignment.periodId,
                    divisionId: assignment.divisionId,
                });
            }
            catch (error) {
                if (error instanceof api_error_1.ApiError && error.code === "VALIDATION_ERROR")
                    throw new api_error_1.ApiError("CONFLICT", "Penugasan akun ini menunjuk Komisariat/Periode/Divisi yang sudah tidak valid, jadi akun tidak dapat diaktifkan. Perbaiki scope akun lebih dulu.", 409, { accountId: ["INVALID_SCOPE"] });
                throw error;
            }
            await claimScopeKey(db, { assignmentId: assignment.id, role: account.role, labels });
            reclaimedScopeKey = Boolean((0, account_scope_1.computeActiveScopeKey)(account.role, labels));
        }
        await db.cmsAccount.update({ where: { id: account.id }, data: { status: "ACTIVE" } });
    }
    await audit(db, input.actorAccountId, {
        action: input.status === "DISABLED" ? "DISABLED" : "ENABLED",
        entityId: account.id,
        scope,
        oldStatus: account.status,
        newStatus: input.status,
        metadata: {
            role: account.role,
            revokedSessions,
            releasedScopeKey,
            reclaimedScopeKey,
            voidedDeliveries,
        },
    });
    return {
        id: account.id,
        status: input.status,
        revokedSessions,
        releasedScopeKey,
        reclaimedScopeKey,
        voidedDeliveries,
    };
};
/** Disable terpisah dari penutupan Periode; proteksi self-disable dipertahankan. */
const setAccountStatus = (session, targetAccountId, status) => prisma_1.prisma.$transaction((tx) => setStatusTx(tx, {
    actorAccountId: session.cmsAccount.id,
    targetAccountId,
    status,
}));
exports.setAccountStatus = setAccountStatus;
/**
 * Ganti password mandiri secara atomik: hash baru + mustChangePassword=false +
 * passwordChangedAt/passwordVersion, cabut sesi lain, cabut semua material
 * delivery, lalu audit — semuanya dalam satu transaksi. Sesi yang sedang dipakai
 * tetap hidup supaya admin tunggal tidak terkunci dari sesinya sendiri.
 */
const changeOwnPassword = async (input) => prisma_1.prisma.$transaction(async (tx) => {
    const account = await lockAccount(tx, input.cmsAccountId);
    if (account.status !== "ACTIVE")
        throw new api_error_1.ApiError("FORBIDDEN", "Akun tidak aktif.", 403);
    const user = await tx.user.findUniqueOrThrow({
        where: { id: account.userId },
        select: { password: true },
    });
    if (!(await bcrypt_1.default.compare(input.currentPassword, user.password)))
        throw validationError("Password lama tidak cocok.", { currentPassword: ["INVALID"] });
    (0, exports.assertPasswordShape)(input.newPassword, "newPassword");
    await (0, exports.assertPasswordEffectivelyChanged)(input.newPassword, user.password);
    const nextVersion = account.passwordVersion + 1;
    const now = new Date();
    await tx.user.update({
        where: { id: account.userId },
        data: { password: await (0, exports.hashPassword)(input.newPassword) },
    });
    await tx.cmsAccount.update({
        where: { id: account.id },
        data: {
            mustChangePassword: false,
            passwordVersion: nextVersion,
            passwordChangedAt: now,
        },
    });
    const revokedSessions = (await tx.cmsSession.updateMany({
        where: { cmsAccountId: account.id, revokedAt: null, NOT: { id: input.currentSessionId } },
        data: { revokedAt: now },
    })).count;
    const voidedDeliveries = await (0, credential_delivery_service_1.revokeDeliveriesForTarget)(tx, account.id);
    await audit(tx, account.id, {
        action: "PASSWORD_CHANGED",
        entityId: account.id,
        metadata: {
            passwordVersion: nextVersion,
            revokedSessions,
            voidedDeliveries,
            // Password sementara tidak pernah bertahan sebagai password permanen.
            temporaryPasswordReplaced: true,
        },
    });
    return {
        accountId: account.id,
        mustChangePassword: false,
        passwordVersion: nextVersion,
        revokedSessions,
        voidedDeliveries,
    };
});
exports.changeOwnPassword = changeOwnPassword;
/**
 * Verifikasi login di bawah kunci akun: hash password dan status ACTIVE
 * divalidasi ulang setelah bcrypt, sehingga login dengan password sementara yang
 * sudah direset/dinonaktifkan tidak menghasilkan sesi.
 *
 * Urutan kunci selalu CmsAccount lalu User, sama dengan reset/ganti password.
 */
const verifyLoginCredentials = async (cmsAccountId, password) => prisma_1.prisma.$transaction(async (tx) => {
    const account = await lockAccount(tx, cmsAccountId);
    const user = await tx.user.findUnique({
        where: { id: account.userId },
        select: { password: true },
    });
    if (!user || !(await bcrypt_1.default.compare(password, user.password)))
        return { ok: false };
    if (account.status !== "ACTIVE")
        return { ok: false };
    return {
        ok: true,
        cmsAccountId: account.id,
        role: account.role,
        mustChangePassword: account.mustChangePassword,
    };
});
exports.verifyLoginCredentials = verifyLoginCredentials;
/**
 * Utilitas bersama untuk skrip akun: tetapkan password + naikkan versi + cabut
 * sesi/delivery dalam satu transaksi, tanpa pernah mencetak rahasianya.
 */
const replacePasswordWithVersionBump = async (db, input) => {
    const account = await lockAccount(db, input.cmsAccountId);
    const nextVersion = account.passwordVersion + 1;
    const now = new Date();
    await db.user.update({
        where: { id: account.userId },
        data: { password: input.passwordHash },
    });
    await db.cmsAccount.update({
        where: { id: account.id },
        data: {
            passwordVersion: nextVersion,
            passwordChangedAt: now,
            ...(input.mustChangePassword === undefined
                ? {}
                : { mustChangePassword: input.mustChangePassword }),
        },
    });
    const revokedSessions = (await db.cmsSession.updateMany({
        where: { cmsAccountId: account.id, revokedAt: null },
        data: { revokedAt: now },
    })).count;
    const voidedDeliveries = await (0, credential_delivery_service_1.revokeDeliveriesForTarget)(db, account.id);
    await audit(db, input.actorAccountId, {
        action: input.action,
        entityId: account.id,
        metadata: {
            passwordVersion: nextVersion,
            revokedSessions,
            voidedDeliveries,
            ...(typeof input.extraMetadata === "object" && input.extraMetadata !== null
                ? input.extraMetadata
                : {}),
        },
    });
    return { passwordVersion: nextVersion, revokedSessions, voidedDeliveries };
};
exports.replacePasswordWithVersionBump = replacePasswordWithVersionBump;
exports.disclosureLimits = { maxSameSessionDisclosures: credential_delivery_service_1.MAX_SAME_SESSION_DISCLOSURES };
