"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const account_request_1 = require("../domain/account-request");
/*
 * Kebijakan pengajuan akun Sekretaris divisi (T05 / issue #119).
 *
 * Pengujian ini MURNI: tanpa database, tanpa crypto, tanpa jaringan. Yang
 * dibuktikan di sini adalah aturan scope/peran dan keputusan review yang harus
 * sama di transport, layanan, dan UI. Concurrency nyata (index unik, row lock)
 * TIDAK diklaim di sini; itu milik verifikasi integrasi terpisah.
 */
const KOM = 'kom-its';
const PERIOD = 'period-2027-2028';
const DIV_A = 'div-media';
const DIV_B = 'div-pendidikan';
const submission = (overrides = {}) => ({
    requesterRole: 'SEKRETARIS_UMUM',
    requestedRole: 'SEKRETARIS_DIVISI',
    assignment: { commissariatId: KOM, periodId: PERIOD, divisionId: null },
    requested: { divisionId: DIV_A },
    requesterScopeKey: `SU:${KOM}:${PERIOD}`,
    operationKey: 'op-key-1',
    ...overrides,
});
const reviewFacts = (overrides = {}) => ({
    decision: 'APPROVE',
    status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
    kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
    requestedRole: 'SEKRETARIS_DIVISI',
    periodLifecycleStatus: 'OPEN',
    divisionExistsInScope: true,
    requesterAccountActive: true,
    requesterAssignmentMatches: true,
    targetAccountExists: false,
    reason: '',
    ...overrides,
});
/* ------------------------------ pengajuan -------------------------------- */
(0, node_test_1.default)('hanya Sekretaris umum yang boleh mengajukan akun divisi', () => {
    for (const role of ['SEKRETARIS_DIVISI', 'ADMIN_GLOBAL', 'UNKNOWN'])
        strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requesterRole: role })).problem, 'REQUESTER_ROLE', `${role} tidak boleh mengajukan`);
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission()).problem, null);
});
(0, node_test_1.default)('peran Admin Global tidak dapat diminta lewat jalur pengajuan', () => {
    // Eskalasi peran dilaporkan sebagai masalah tersendiri, bukan sekadar
    // "peran tidak dikenal", supaya pesannya tepat.
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requestedRole: 'ADMIN_GLOBAL' })).problem, 'REQUESTED_ROLE_ESCALATION');
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requestedRole: 'SEKRETARIS_UMUM' })).problem, 'REQUESTED_ROLE_NOT_REQUESTABLE');
});
(0, node_test_1.default)('scope pengajuan selalu penugasan pengaju; scope lain ditolak, bukan diabaikan', () => {
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requested: { commissariatId: 'kom-lain', divisionId: DIV_A } })).problem, 'SCOPE_OUTSIDE_ASSIGNMENT');
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requested: { periodId: 'period-lain', divisionId: DIV_A } })).problem, 'SCOPE_OUTSIDE_ASSIGNMENT');
    // Tanpa penugasan sama sekali tidak ada scope yang sah.
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ assignment: null })).problem, 'SCOPE_OUTSIDE_ASSIGNMENT');
    // Menyebut scope penugasan sendiri secara eksplisit tetap sah.
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requested: { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A } })).problem, null);
});
(0, node_test_1.default)('Divisi wajib dipilih dan kunci operasi wajib ada', () => {
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requested: { divisionId: '   ' } })).problem, 'DIVISION_REQUIRED');
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requested: {} })).problem, 'DIVISION_REQUIRED');
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ operationKey: '' })).problem, 'OPERATION_KEY_REQUIRED');
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ operationKey: 'x'.repeat(201) })).problem, 'OPERATION_KEY_REQUIRED');
});
(0, node_test_1.default)('pengajuan untuk scope akun pengaju sendiri ditolak', () => {
    // Sekretaris umum memegang kunci `SU:<kom>:<periode>`; pengajuan yang akan
    // menghasilkan kunci identik berarti meminta akun untuk dirinya sendiri.
    const ownDivisionScope = (0, account_request_1.resultingAccountScopeKey)({
        requestedRole: 'SEKRETARIS_DIVISI',
        commissariatId: KOM,
        periodId: PERIOD,
        divisionId: DIV_A,
    });
    strict_1.default.equal((0, account_request_1.inspectAccountRequestSubmission)(submission({ requesterScopeKey: ownDivisionScope })).problem, 'SELF_REQUEST');
});
(0, node_test_1.default)('kunci pengajuan menunggu berbeda per Divisi dan melekat pada scope', () => {
    const keyA = (0, account_request_1.computeActiveRequestKey)({
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        commissariatId: KOM,
        periodId: PERIOD,
        divisionId: DIV_A,
        requestedRole: 'SEKRETARIS_DIVISI',
    });
    const keyB = (0, account_request_1.computeActiveRequestKey)({
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        commissariatId: KOM,
        periodId: PERIOD,
        divisionId: DIV_B,
        requestedRole: 'SEKRETARIS_DIVISI',
    });
    strict_1.default.notEqual(keyA, keyB, 'enam Divisi harus menghasilkan enam kunci berbeda');
    strict_1.default.equal(keyA.split(':')[0], 'AR');
    strict_1.default.ok(keyA.length <= 191, `kunci ${keyA.length} karakter harus muat varchar(191)`);
    // Periode/Komisariat lain tidak pernah bertabrakan dengan scope ini.
    strict_1.default.notEqual(keyA, (0, account_request_1.computeActiveRequestKey)({
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        commissariatId: KOM,
        periodId: 'period-2028-2029',
        divisionId: DIV_A,
        requestedRole: 'SEKRETARIS_DIVISI',
    }));
    strict_1.default.notEqual(keyA, (0, account_request_1.computeActiveRequestKey)({
        kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount,
        commissariatId: 'kom-lain',
        periodId: PERIOD,
        divisionId: DIV_A,
        requestedRole: 'SEKRETARIS_DIVISI',
    }));
});
(0, node_test_1.default)('hanya pengajuan akun BARU yang belum diputuskan yang menahan penutupan periode', () => {
    strict_1.default.equal((0, account_request_1.blocksPeriodClosure)({ status: account_request_1.ACCOUNT_REQUEST_STATUS.pending, kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount }), true);
    // Keputusan yang sudah diambil adalah histori: tidak boleh menahan penutupan.
    for (const status of ['APPROVED', 'REJECTED', 'CANCELLED'])
        strict_1.default.equal((0, account_request_1.blocksPeriodClosure)({ status, kind: account_request_1.ACCOUNT_REQUEST_KIND.newAccount }), false, `${status} tidak boleh memblokir penutupan`);
    // Pemulihan kredensial (T06) bukan provisioning baru: tidak pernah memblokir.
    strict_1.default.equal((0, account_request_1.blocksPeriodClosure)({
        status: account_request_1.ACCOUNT_REQUEST_STATUS.pending,
        kind: account_request_1.ACCOUNT_REQUEST_KIND.credentialReset,
    }), false);
});
(0, node_test_1.default)('resolver penutupan hanya boleh membatalkan pengajuan yang belum diputuskan', () => {
    strict_1.default.deepEqual([...account_request_1.ACCOUNT_REQUEST_CANCELLABLE_STATUSES], [account_request_1.ACCOUNT_REQUEST_STATUS.pending]);
});
/* ------------------------------- keputusan -------------------------------- */
(0, node_test_1.default)('persetujuan pada periode terbuka dengan fakta lengkap dilanjutkan', () => {
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts()).kind, 'proceed');
});
(0, node_test_1.default)('pengajuan pada periode yang sudah ditutup tidak dapat disetujui, dengan pesan yang menyebut jalannya', () => {
    const decision = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ periodLifecycleStatus: 'CLOSED' }));
    strict_1.default.equal(decision.kind, 'deny');
    if (decision.kind !== 'deny')
        return;
    strict_1.default.equal(decision.problem, 'PERIOD_CLOSED');
    strict_1.default.equal(decision.status, 403);
    // Tidak "terdampar": pesannya harus menyebut jalur pembatalan penutupan.
    strict_1.default.match(decision.message, /penutupan Periode/i);
    strict_1.default.match(decision.message, /alasan/i);
});
(0, node_test_1.default)('persetujuan memeriksa ulang Divisi, akun pengaju, dan penugasan pengaju', () => {
    // Divisi sudah tidak ada pada scope itu.
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts({ divisionExistsInScope: false })).kind === 'deny' &&
        (0, account_request_1.decideAccountRequestReview)(reviewFacts({ divisionExistsInScope: false })).problem, 'DIVISION_INVALID');
    // Akun pengaju nonaktif: kredensial tidak akan dapat diserahkan kepadanya.
    const inactive = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ requesterAccountActive: false }));
    strict_1.default.equal(inactive.kind, 'deny');
    if (inactive.kind === 'deny')
        strict_1.default.equal(inactive.problem, 'REQUESTER_INVALID');
    // Pengaju kehilangan penugasan Komisariat–Periode.
    const moved = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ requesterAssignmentMatches: false }));
    strict_1.default.equal(moved.kind, 'deny');
    if (moved.kind === 'deny')
        strict_1.default.equal(moved.problem, 'REQUESTER_SCOPE_CHANGED');
});
(0, node_test_1.default)('keputusan yang sudah diambil tidak ditulis ulang', () => {
    // Menyetujui pengajuan yang sudah ditolak/dibatalkan = konflik.
    for (const status of [account_request_1.ACCOUNT_REQUEST_STATUS.rejected, account_request_1.ACCOUNT_REQUEST_STATUS.cancelled]) {
        const decision = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ status }));
        strict_1.default.equal(decision.kind, 'deny');
        if (decision.kind === 'deny') {
            strict_1.default.equal(decision.problem, 'ALREADY_DECIDED');
            strict_1.default.equal(decision.status, 409);
        }
    }
    // Meminta hasil yang sudah menjadi keadaan sekarang = pemutaran ulang, bukan
    // akun/keputusan kedua.
    const approvedAgain = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ status: account_request_1.ACCOUNT_REQUEST_STATUS.approved }));
    strict_1.default.deepEqual(approvedAgain, { kind: 'replay', status: account_request_1.ACCOUNT_REQUEST_STATUS.approved });
    const rejectedAgain = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected, decision: 'REJECT', reason: 'sudah' }));
    strict_1.default.deepEqual(rejectedAgain, { kind: 'replay', status: account_request_1.ACCOUNT_REQUEST_STATUS.rejected });
});
(0, node_test_1.default)('penolakan wajib beralasan dan dibatasi panjangnya', () => {
    const noReason = (0, account_request_1.decideAccountRequestReview)(reviewFacts({ decision: 'REJECT', reason: '   ' }));
    strict_1.default.equal(noReason.kind, 'deny');
    if (noReason.kind === 'deny') {
        strict_1.default.equal(noReason.problem, 'REASON_REQUIRED');
        strict_1.default.equal(noReason.status, 400);
    }
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2001) })).kind, 'deny');
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(account_request_1.ACCOUNT_REQUEST_MAX_REASON_LENGTH) })).kind, 'proceed');
});
(0, node_test_1.default)('penolakan tetap mungkin pada periode yang sudah ditutup', () => {
    // Menutup periode tidak boleh membuat pengajuan tidak dapat DISELESAIKAN;
    // yang diblokir hanya provisioning baru (persetujuan).
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts({ decision: 'REJECT', reason: 'digantikan', periodLifecycleStatus: 'CLOSED' })).kind, 'proceed');
});
(0, node_test_1.default)('penolakan tidak memeriksa fakta provisioning yang tidak relevan', () => {
    // Keputusan menolak tidak boleh gagal hanya karena pengaju sudah tidak aktif:
    // Admin justru perlu dapat menutup pengajuan seperti itu.
    strict_1.default.equal((0, account_request_1.decideAccountRequestReview)(reviewFacts({
        decision: 'REJECT',
        reason: 'akun pengaju sudah tidak aktif',
        requesterAccountActive: false,
        divisionExistsInScope: false,
    })).kind, 'proceed');
});
(0, node_test_1.default)('persetujuan bukan keputusan atas kredensial: status tidak pernah menjadi fakta delivery', () => {
    /*
     * `decideAccountRequestReview` tidak menerima dan tidak mengembalikan fakta
     * kredensial sama sekali. Bila kelak seseorang menambahkan field delivery ke
     * fakta keputusan, uji ini gagal dan memaksa keputusan itu dibahas ulang.
     */
    const keys = Object.keys(reviewFacts());
    strict_1.default.ok(!keys.some((key) => /credential|delivery|password/i.test(key)));
    const decision = (0, account_request_1.decideAccountRequestReview)(reviewFacts());
    strict_1.default.deepEqual(Object.keys(decision), ['kind']);
});
