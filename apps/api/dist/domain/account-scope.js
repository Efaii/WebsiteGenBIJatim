"use strict";
/*
 * Kebijakan scope akun operator — murni, tanpa ketergantungan Prisma.
 *
 * Dipisahkan dari layanan transaksi supaya aturan "satu akun peran aktif per
 * scope operasional" dapat diuji dan dipakai ulang oleh skrip inventaris tanpa
 * menyentuh database. Layanan `cms-account-provisioning.service` adalah penulis
 * tunggal kolom `CmsAssignment.activeScopeKey`; modul ini hanya menghitung
 * nilainya.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.findClientSuppliedSecret = exports.CLIENT_SUPPLIED_SECRET_FIELDS = exports.isValidAccountUsername = exports.passwordShapeIssue = exports.BCRYPT_COST = exports.MAX_PASSWORD_BYTES = exports.MIN_PASSWORD_LENGTH = exports.planScopeKeyBackfill = exports.analyzeScopeAssignments = exports.expectedScopeKey = exports.computeActiveScopeKey = void 0;
/**
 * Kunci kanonik dari tuple scope yang sudah tervalidasi:
 *   Sekretaris umum   -> `SU:<commissariatId>:<periodId>`
 *   Sekretaris divisi -> `SD:<commissariatId>:<periodId>:<divisionId>`
 * ADMIN_GLOBAL tidak berscope, sehingga tidak pernah memegang kunci.
 */
const computeActiveScopeKey = (role, scope) => {
    if (role === "SEKRETARIS_UMUM")
        return scope.commissariatId && scope.periodId
            ? `SU:${scope.commissariatId}:${scope.periodId}`
            : null;
    if (role === "SEKRETARIS_DIVISI")
        return scope.commissariatId && scope.periodId && scope.divisionId
            ? `SD:${scope.commissariatId}:${scope.periodId}:${scope.divisionId}`
            : null;
    return null;
};
exports.computeActiveScopeKey = computeActiveScopeKey;
/** Kunci yang SEHARUSNYA terpasang, atau null bila baris tidak memenuhi syarat. */
const expectedScopeKey = (row) => row.active && row.accountStatus === "ACTIVE"
    ? (0, exports.computeActiveScopeKey)(row.role, {
        commissariatId: row.commissariatId,
        periodId: row.periodId,
        divisionId: row.divisionId,
    })
    : null;
exports.expectedScopeKey = expectedScopeKey;
/**
 * Analisis tabrakan scope dari baris penugasan. Skrip inventaris memakainya
 * sebelum constraint diberlakukan; tidak ada keputusan otomatis di sini.
 */
const analyzeScopeAssignments = (rows) => {
    const findings = [];
    const expectedScopeKeys = new Map();
    const byScopeKey = new Map();
    const activeByAccount = new Map();
    for (const row of rows) {
        const expected = (0, exports.expectedScopeKey)(row);
        if (expected) {
            expectedScopeKeys.set(row.assignmentId, expected);
            const bucket = byScopeKey.get(expected) ?? [];
            bucket.push(row);
            byScopeKey.set(expected, bucket);
        }
        if (row.active) {
            const bucket = activeByAccount.get(row.cmsAccountId) ?? [];
            bucket.push(row);
            activeByAccount.set(row.cmsAccountId, bucket);
        }
        if (row.role !== "ADMIN_GLOBAL" && row.active && !expected)
            findings.push({
                code: "MALFORMED_SCOPE",
                severity: "blocker",
                message: `Penugasan aktif akun ${row.username} (${row.role}) tidak punya scope lengkap, sehingga tidak dapat diberi kunci.`,
                assignmentIds: [row.assignmentId],
                accountIds: [row.cmsAccountId],
            });
        if (row.role === "ADMIN_GLOBAL" && row.activeScopeKey)
            findings.push({
                code: "ROLE_SCOPE_MISMATCH",
                severity: "blocker",
                message: `Akun ADMIN_GLOBAL ${row.username} memegang kunci scope; akun global tidak boleh berscope.`,
                assignmentIds: [row.assignmentId],
                accountIds: [row.cmsAccountId],
            });
        if (row.activeScopeKey !== expected)
            findings.push({
                code: "SCOPE_KEY_DRIFT",
                severity: row.activeScopeKey && !expected ? "blocker" : "warning",
                message: row.activeScopeKey && !expected
                    ? `Kunci ${row.activeScopeKey} masih terpasang pada penugasan akun ${row.username} yang tidak lagi memenuhi syarat (status ${row.accountStatus}, active=${row.active}).`
                    : `Penugasan akun ${row.username} belum memegang kunci scope yang diharapkan (${expected ?? "-"}).`,
                assignmentIds: [row.assignmentId],
                accountIds: [row.cmsAccountId],
            });
    }
    const collisions = [];
    for (const [scopeKey, bucket] of byScopeKey)
        if (bucket.length > 1)
            collisions.push({
                scopeKey,
                accountIds: bucket.map((row) => row.cmsAccountId),
                usernames: bucket.map((row) => row.username),
            });
    for (const [accountId, bucket] of activeByAccount)
        if (bucket.length > 1)
            findings.push({
                code: "MULTIPLE_ACTIVE_ASSIGNMENTS",
                severity: "blocker",
                message: `Akun ${bucket[0].username} punya ${bucket.length} penugasan aktif; invariant satu penugasan aktif per akun sudah dilanggar sebelum perubahan ini.`,
                assignmentIds: bucket.map((row) => row.assignmentId),
                accountIds: [accountId],
            });
    return { collisions, findings, expectedScopeKeys };
};
exports.analyzeScopeAssignments = analyzeScopeAssignments;
/**
 * Rencana backfill: mengisi kunci yang sah dan membersihkan kunci basi.
 * Tidak pernah menonaktifkan, menghapus, menggabungkan, atau memindahkan akun.
 */
const planScopeKeyBackfill = (rows) => {
    const { expectedScopeKeys } = (0, exports.analyzeScopeAssignments)(rows);
    const toAssign = [];
    const toRelease = [];
    let alreadyCorrect = 0;
    for (const row of rows) {
        const expected = expectedScopeKeys.get(row.assignmentId) ?? null;
        if (expected && row.activeScopeKey === expected) {
            alreadyCorrect += 1;
            continue;
        }
        if (expected)
            toAssign.push({ assignmentId: row.assignmentId, scopeKey: expected, username: row.username });
        else if (row.activeScopeKey)
            toRelease.push({
                assignmentId: row.assignmentId,
                scopeKey: row.activeScopeKey,
                username: row.username,
            });
    }
    return { toAssign, alreadyCorrect, toRelease };
};
exports.planScopeKeyBackfill = planScopeKeyBackfill;
/* ------------------------------------------------------------------ *
 * Kebijakan password akun
 * ------------------------------------------------------------------ */
exports.MIN_PASSWORD_LENGTH = 8;
/**
 * bcrypt memotong input setelah 72 byte. Batas inilah yang otoritatif: input
 * yang lebih panjang ditolak, bukan diterima lalu dipotong diam-diam (dua
 * password yang hanya berbeda setelah byte ke-72 akan tampak sama).
 */
exports.MAX_PASSWORD_BYTES = 72;
exports.BCRYPT_COST = 10;
/**
 * Validasi bentuk password. Satu-satunya batas panjang adalah 72 byte, sesuai
 * perilaku bcrypt; tidak ada batas karakter terpisah yang dapat bertentangan
 * dengan aturan byte (mis. password multibyte yang sah).
 */
const passwordShapeIssue = (password) => {
    if (password.length < exports.MIN_PASSWORD_LENGTH)
        return "MIN_LENGTH";
    if (Buffer.byteLength(password, "utf8") > exports.MAX_PASSWORD_BYTES)
        return "TOO_LONG";
    return null;
};
exports.passwordShapeIssue = passwordShapeIssue;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,30}$/;
const isValidAccountUsername = (username) => USERNAME_PATTERN.test(username);
exports.isValidAccountUsername = isValidAccountUsername;
/** Field yang tidak boleh dikirim client pada alur provisioning. */
exports.CLIENT_SUPPLIED_SECRET_FIELDS = [
    "password",
    "newPassword",
    "initialPassword",
    "temporaryPassword",
];
const findClientSuppliedSecret = (body) => {
    for (const field of exports.CLIENT_SUPPLIED_SECRET_FIELDS) {
        const value = body[field];
        if (value !== undefined && value !== null && value !== "")
            return field;
    }
    return null;
};
exports.findClientSuppliedSecret = findClientSuppliedSecret;
