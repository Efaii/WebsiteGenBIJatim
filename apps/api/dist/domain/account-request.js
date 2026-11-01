"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.blocksPeriodClosure = exports.accountRequestStatusLabel = exports.isSameAccountRequestPayload = exports.accountRequestPayloadFingerprint = exports.normalizeAccountRequestReason = exports.decideAccountRequestReview = exports.ACCOUNT_REQUEST_REVIEW_MESSAGES = exports.inspectAccountRequestSubmission = exports.ACCOUNT_REQUEST_SUBMISSION_MESSAGES = exports.resultingAccountScopeKey = exports.computeActiveRequestKey = exports.ACCOUNT_REQUEST_STATUS_LABELS = exports.ACCOUNT_REQUEST_MAX_REASON_LENGTH = exports.ACCOUNT_REQUEST_CANCELLABLE_STATUSES = exports.ACCOUNT_REQUEST_STATUS = exports.ACCOUNT_REQUEST_KIND = exports.ACCOUNT_REQUEST_REQUESTER_ROLES = exports.REQUESTABLE_ROLES = exports.ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE = void 0;
const account_scope_1 = require("./account-scope");
/*
 * Kebijakan pengajuan akun Sekretaris divisi (T05 / issue #119) — murni, tanpa
 * Prisma, tanpa kripto, tanpa I/O.
 *
 * Modul ini memegang aturan yang tidak boleh berbeda antara transport, layanan,
 * dan pengujian kebijakan:
 *  - siapa yang boleh mengajukan dan peran apa yang boleh diminta;
 *  - scope mana yang sah (selalu penugasan pengaju, tidak pernah pilihan client);
 *  - kunci unik penengah balapan "satu pengajuan menunggu per scope";
 *  - keputusan review yang boleh diambil pada setiap status, termasuk
 *    pemeriksaan ulang server-side sebelum persetujuan.
 *
 * Implementasi transaksi/enkripsi ada di `services/account-request.service.ts`
 * dan sengaja TIDAK menggandakan logika di sini.
 */
/**
 * Pesan penolakan saat periode penugasan sudah ditutup. Dipakai jalur
 * PENGajuan (pesan provisioning T02 yang generik tidak menyebut pengajuan).
 */
exports.ACCOUNT_REQUEST_PERIOD_CLOSED_MESSAGE = 'Periode penugasan sudah ditutup, jadi pengajuan akun baru tidak dapat dibuat. Penutupan periode tidak menghapus pengajuan yang sudah ada; pengajuan yang belum diputuskan dibatalkan Admin lewat inventaris penutupan dengan alasan.';
/** Peran yang boleh diminta lewat jalur pengajuan sekretaris. */
exports.REQUESTABLE_ROLES = ['SEKRETARIS_DIVISI'];
/** Peran yang boleh mengajukan: hanya Sekretaris umum. */
exports.ACCOUNT_REQUEST_REQUESTER_ROLES = ['SEKRETARIS_UMUM'];
exports.ACCOUNT_REQUEST_KIND = {
    newAccount: 'NEW_ACCOUNT',
    credentialReset: 'CREDENTIAL_RESET',
};
exports.ACCOUNT_REQUEST_STATUS = {
    pending: 'PENDING',
    approved: 'APPROVED',
    rejected: 'REJECTED',
    /**
     * Dibatalkan Admin lewat tindakan penutupan Periode yang beralasan. Hanya
     * berlaku dari PENDING dan TIDAK PERNAH dipakai untuk mengubah pengajuan yang
     * sudah diputuskan: histori keputusan tidak boleh ditulis ulang.
     */
    cancelled: 'CANCELLED',
};
/**
 * Status yang boleh ditinggalkan resolver penutupan. Hanya `PENDING`: pengajuan
 * yang sudah disetujui/ditolak adalah keputusan yang dipertahankan untuk audit.
 */
exports.ACCOUNT_REQUEST_CANCELLABLE_STATUSES = [exports.ACCOUNT_REQUEST_STATUS.pending];
exports.ACCOUNT_REQUEST_MAX_REASON_LENGTH = 2000;
exports.ACCOUNT_REQUEST_STATUS_LABELS = {
    PENDING: 'Menunggu keputusan',
    APPROVED: 'Disetujui',
    REJECTED: 'Ditolak',
    CANCELLED: 'Dibatalkan Admin',
};
/* --------------------------- kunci unik & scope --------------------------- */
/**
 * Kunci penengah balapan "satu pengajuan menunggu per kind+scope".
 *
 * Berbeda dari `activeScopeKey` (T04, satu AKUN aktif per scope) dan dari
 * `activeAccountKey` (satu penugasan aktif per akun): kunci ini hanya menjawab
 * "apakah sudah ada pengajuan yang belum diputuskan untuk scope ini". Dilepas
 * (NULL) begitu diputuskan, supaya pengajuan koreksi yang eksplisit dapat
 * diajukan tanpa menyentuh histori lama. Index uniknya adalah arbitrase
 * sesungguhnya; fungsi ini hanya menghitung nilainya.
 */
const computeActiveRequestKey = (input) => [
    'AR',
    input.kind,
    input.commissariatId,
    input.periodId,
    input.divisionId,
    input.requestedRole,
].join(':');
exports.computeActiveRequestKey = computeActiveRequestKey;
/**
 * Kunci scope operasional yang akan dipegang akun hasil persetujuan. Dipakai
 * untuk menolak pengajuan yang menunjuk scope akun pengaju sendiri.
 */
const resultingAccountScopeKey = (input) => (0, account_scope_1.computeActiveScopeKey)(input.requestedRole, {
    commissariatId: input.commissariatId,
    periodId: input.periodId,
    divisionId: input.divisionId,
});
exports.resultingAccountScopeKey = resultingAccountScopeKey;
exports.ACCOUNT_REQUEST_SUBMISSION_MESSAGES = {
    REQUESTER_ROLE: 'Hanya Sekretaris umum yang dapat mengajukan akun Sekretaris divisi. Akun Sekretaris divisi dan Admin Global memakai jalur lain.',
    REQUESTED_ROLE_NOT_REQUESTABLE: 'Jalur pengajuan ini hanya membuat akun Sekretaris divisi.',
    REQUESTED_ROLE_ESCALATION: 'Peran Admin Global tidak dapat diminta lewat pengajuan akun; eskalasi peran bukan bagian dari alur ini.',
    SELF_REQUEST: 'Pengajuan tidak boleh menunjuk scope akun pengaju sendiri. Ajukan akun untuk Divisi lain pada periode penugasan.',
    SCOPE_OUTSIDE_ASSIGNMENT: 'Scope pengajuan berada di luar Komisariat–Periode penugasan akun ini. Pengajuan hanya dapat dibuat pada penugasan yang sedang aktif.',
    DIVISION_REQUIRED: 'Divisi wajib dipilih untuk pengajuan akun Sekretaris divisi.',
    OPERATION_KEY_REQUIRED: 'Kunci operasi wajib dikirim agar percobaan ulang tidak membuat pengajuan kedua.',
};
/**
 * Validasi bentuk pengajuan. Murni: tidak menyentuh database, sehingga aturan
 * "tidak ada eskalasi peran / tidak ada scope lain / bukan untuk diri sendiri"
 * dapat diuji secara menyeluruh tanpa MySQL.
 */
const inspectAccountRequestSubmission = (facts) => {
    if (!exports.ACCOUNT_REQUEST_REQUESTER_ROLES.includes(facts.requesterRole))
        return { problem: 'REQUESTER_ROLE' };
    if (facts.requestedRole === 'ADMIN_GLOBAL')
        return { problem: 'REQUESTED_ROLE_ESCALATION' };
    if (!exports.REQUESTABLE_ROLES.includes(facts.requestedRole))
        return { problem: 'REQUESTED_ROLE_NOT_REQUESTABLE' };
    const assignment = facts.assignment;
    if (!assignment?.commissariatId || !assignment.periodId)
        return { problem: 'SCOPE_OUTSIDE_ASSIGNMENT' };
    const requestedCommissariat = facts.requested.commissariatId ?? null;
    const requestedPeriod = facts.requested.periodId ?? null;
    if ((requestedCommissariat && requestedCommissariat !== assignment.commissariatId) ||
        (requestedPeriod && requestedPeriod !== assignment.periodId))
        return { problem: 'SCOPE_OUTSIDE_ASSIGNMENT' };
    const divisionId = (facts.requested.divisionId ?? '').trim();
    if (!divisionId)
        return { problem: 'DIVISION_REQUIRED' };
    const scope = {
        commissariatId: assignment.commissariatId,
        periodId: assignment.periodId,
        divisionId,
    };
    const selfKey = (0, exports.resultingAccountScopeKey)({
        requestedRole: facts.requestedRole,
        ...scope,
    });
    if (!selfKey)
        return { problem: 'REQUESTED_ROLE_NOT_REQUESTABLE' };
    if (facts.requesterScopeKey && selfKey === facts.requesterScopeKey)
        return { problem: 'SELF_REQUEST' };
    if (!facts.operationKey.trim() || facts.operationKey.length > 200)
        return { problem: 'OPERATION_KEY_REQUIRED' };
    return { problem: null, scope };
};
exports.inspectAccountRequestSubmission = inspectAccountRequestSubmission;
exports.ACCOUNT_REQUEST_REVIEW_MESSAGES = {
    ALREADY_DECIDED: 'Pengajuan ini sudah diputuskan. Keputusan lama tidak diubah; Sekretaris umum mengajukan permintaan baru yang eksplisit bila perlu perbaikan.',
    PERIOD_CLOSED: 'Periode pengajuan ini sudah ditutup, jadi pengajuan tidak dapat disetujui menjadi akun baru. Batalikan pengajuan ini lewat inventaris penutupan Periode dengan alasan, atau mintakan pengajuan baru pada periode yang terbuka.',
    DIVISION_INVALID: 'Divisi pengajuan ini sudah tidak ada pada Komisariat–Periode tersebut. Pengajuan disetujui tidak akan menunjuk Divisi yang sah.',
    REQUESTER_INVALID: 'Akun pengaju tidak lagi aktif, sehingga kredensial hasil persetujuan tidak dapat diserahkan kepadanya. Pengajuan tidak disetujui berdasarkan data lama.',
    REQUESTER_SCOPE_CHANGED: 'Penugasan Komisariat–Periode akun pengaju sudah berubah. Pengajuan tidak disetujui berdasarkan snapshot lama.',
    TARGET_ACCOUNT_MISSING: 'Akun target pengajuan ini tidak ditemukan, sehingga tidak ada yang dapat direset.',
    REASON_REQUIRED: 'Alasan penolakan wajib diisi (maksimal 2000 karakter).',
};
const deny = (problem, status) => ({
    kind: 'deny',
    problem,
    status,
    message: exports.ACCOUNT_REQUEST_REVIEW_MESSAGES[problem],
});
/**
 * Putuskan apakah keputusan review boleh dijalankan. Kembalian `deny` selalu
 * membawa pesan yang dapat ditindaklanjuti operator; tidak ada kegagalan senyap.
 *
 * Aturan yang dikunci di sini:
 *  - hanya PENDING yang dapat diputuskan; keputusan yang sudah ada tidak
 *    ditulis ulang, dan pengajuan yang sudah disetujui tidak menghasilkan akun
 *    kedua (dikembalikan sebagai `replay`);
 *  - persetujuan MEMERIKSA ULANG periode, Divisi, dan wewenang pengaju;
 *  - penolakan selalu menuntut alasan.
 */
const decideAccountRequestReview = (facts) => {
    if (facts.decision === 'REJECT') {
        const reason = facts.reason.trim();
        if (!reason || reason.length > exports.ACCOUNT_REQUEST_MAX_REASON_LENGTH)
            return deny('REASON_REQUIRED', 400);
    }
    if (facts.status !== exports.ACCOUNT_REQUEST_STATUS.pending) {
        const alreadyWanted = (facts.decision === 'APPROVE' && facts.status === exports.ACCOUNT_REQUEST_STATUS.approved) ||
            (facts.decision === 'REJECT' && facts.status === exports.ACCOUNT_REQUEST_STATUS.rejected);
        if (alreadyWanted)
            return { kind: 'replay', status: facts.status };
        return deny('ALREADY_DECIDED', 409);
    }
    if (facts.decision === 'REJECT')
        return { kind: 'proceed' };
    /*
     * Persetujuan adalah provisioning BARU, jadi seluruh syarat provisioning
     * diperiksa lagi di sini. Urutannya sengaja: periode lebih dulu (paling
     * menjelaskan), lalu Divisi, lalu wewenang pengaju.
     */
    if (facts.periodLifecycleStatus !== 'OPEN')
        return deny('PERIOD_CLOSED', 403);
    if (!facts.divisionExistsInScope)
        return deny('DIVISION_INVALID', 409);
    if (facts.kind === exports.ACCOUNT_REQUEST_KIND.credentialReset) {
        if (!facts.targetAccountExists)
            return deny('TARGET_ACCOUNT_MISSING', 409);
        return { kind: 'proceed' };
    }
    if (!facts.requesterAccountActive)
        return deny('REQUESTER_INVALID', 403);
    if (!facts.requesterAssignmentMatches)
        return deny('REQUESTER_SCOPE_CHANGED', 403);
    return { kind: 'proceed' };
};
exports.decideAccountRequestReview = decideAccountRequestReview;
/* ---------------------------------- util ---------------------------------- */
/** Alasan yang dinormalkan: dipangkas dan dibatasi panjangnya. */
const normalizeAccountRequestReason = (raw) => typeof raw === 'string' ? raw.trim().slice(0, exports.ACCOUNT_REQUEST_MAX_REASON_LENGTH) : '';
exports.normalizeAccountRequestReason = normalizeAccountRequestReason;
/** Pemisah NUL: nilai domain tidak boleh memuatnya, jadi tidak ada tabrakan. */
const accountRequestPayloadFingerprint = (input) => [
    input.kind,
    input.commissariatId,
    input.periodId,
    input.divisionId,
    input.requestedRole,
    input.targetAccountId ?? '',
].join('\u0000');
exports.accountRequestPayloadFingerprint = accountRequestPayloadFingerprint;
/** Apakah baris tersimpan memuat permintaan yang identik dengan input ini. */
const isSameAccountRequestPayload = (input, row) => (0, exports.accountRequestPayloadFingerprint)(input) === (0, exports.accountRequestPayloadFingerprint)(row);
exports.isSameAccountRequestPayload = isSameAccountRequestPayload;
/**
 * Status delivery/first-login TIDAK PERNAH disimpulkan dari status pengajuan.
 * Helper ini hanya memberi label tampilan; fakta kredensial tetap dibaca dari
 * `CredentialDelivery`/`CmsAccount` (T04).
 */
const accountRequestStatusLabel = (status) => exports.ACCOUNT_REQUEST_STATUS_LABELS[status] ?? status;
exports.accountRequestStatusLabel = accountRequestStatusLabel;
/**
 * Apakah pengajuan berstatus ini masih menahan penutupan Periode. Hanya
 * pengajuan BARU yang belum diputuskan: permintaan pemulihan kredensial (T06)
 * tidak pernah memblokir penutupan, dan keputusan yang sudah diambil adalah
 * histori yang dipertahankan.
 */
const blocksPeriodClosure = (input) => input.status === exports.ACCOUNT_REQUEST_STATUS.pending &&
    input.kind === exports.ACCOUNT_REQUEST_KIND.newAccount;
exports.blocksPeriodClosure = blocksPeriodClosure;
