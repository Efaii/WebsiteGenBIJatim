"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const credential_reset_1 = require("../domain/credential-reset");
/*
 * Kebijakan permintaan reset kredensial (T06 / issue #120).
 *
 * Pengujian ini MURNI: tanpa database, tanpa kripto, tanpa jaringan. Yang
 * dibuktikan adalah aturan scope/peran/target dan keputusan review yang harus
 * sama di transport, layanan, dan UI.
 *
 * Concurrency nyata (index unik `activeRequestKey`, row lock `FOR UPDATE`,
 * transaksi yang menggulung keputusan bersama kredensial) TIDAK diklaim di sini;
 * itu milik suite integrasi ber-guard.
 */
const KOM = 'kom-its';
const OTHER_KOM = 'kom-unair';
const PERIOD = 'period-2027-2028';
const OTHER_PERIOD = 'period-2026-2027';
const DIV_A = 'div-media';
const DIV_B = 'div-pendidikan';
const TARGET = 'account-sekdiv-media';
const REQUESTER = 'account-sekum';
const targetFacts = (overrides = {}) => ({
    requesterRole: 'SEKRETARIS_UMUM',
    requesterAccountId: REQUESTER,
    assignment: { commissariatId: KOM, periodId: PERIOD, divisionId: null },
    target: {
        id: TARGET,
        role: 'SEKRETARIS_DIVISI',
        status: 'ACTIVE',
        assignments: [{ commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A }],
    },
    requested: {},
    operationKey: 'op-key-1',
    ...overrides,
});
const reviewFacts = (overrides = {}) => ({
    decision: 'APPROVE',
    status: 'PENDING',
    targetAccountExists: true,
    targetAssignmentMatches: true,
    targetAccountActive: true,
    targetRoleResettable: true,
    requesterAccountActive: true,
    requesterAssignmentMatches: true,
    periodLifecycleStatus: 'OPEN',
    reason: '',
    ...overrides,
});
/* ---------------------------- kunci balapan ------------------------------- */
(0, node_test_1.default)('kunci permintaan reset unik per AKUN TARGET, bukan per Divisi', () => {
    const base = (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: KOM,
        periodId: PERIOD,
        targetAccountId: TARGET,
    });
    strict_1.default.match(base, /^ARR:/);
    // Akun berbeda pada Komisariat–Periode yang sama TIDAK saling memblokir:
    // inilah alasan `targetAccountId` ikut masuk kunci.
    strict_1.default.notEqual(base, (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: KOM,
        periodId: PERIOD,
        targetAccountId: 'account-lain',
    }));
    // Komisariat dan Periode ikut memisahkan klaim.
    strict_1.default.notEqual(base, (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: OTHER_KOM,
        periodId: PERIOD,
        targetAccountId: TARGET,
    }));
    strict_1.default.notEqual(base, (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: KOM,
        periodId: OTHER_PERIOD,
        targetAccountId: TARGET,
    }));
    // Nilai deterministik: pemanggilan ulang menghasilkan kunci yang sama.
    strict_1.default.equal(base, (0, credential_reset_1.computeActiveResetRequestKey)({
        commissariatId: KOM,
        periodId: PERIOD,
        targetAccountId: TARGET,
    }));
    // Muat kolom `varchar(191)` dengan margin lebar meski ketiga id adalah UUID.
    strict_1.default.ok(base.length < 120, `kunci terlalu panjang: ${base.length}`);
    strict_1.default.equal(credential_reset_1.RESET_REQUESTED_ROLE, 'SEKRETARIS_DIVISI');
});
/* ------------------------------ validasi target --------------------------- */
(0, node_test_1.default)('hanya Sekretaris umum yang dapat meminta reset', () => {
    for (const role of ['SEKRETARIS_DIVISI', 'ADMIN_GLOBAL', 'UNKNOWN', ''])
        strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ requesterRole: role })).problem, 'REQUESTER_ROLE', `${role} tidak boleh meminta reset`);
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts()).problem, null);
});
(0, node_test_1.default)('akun target wajib ada: id yang tidak menunjuk akun ditolak, bukan diabaikan', () => {
    // `target: null` = id dari client tidak menemukan akun mana pun.
    strict_1.default.deepEqual((0, credential_reset_1.inspectResetTarget)(targetFacts({ target: null })), {
        problem: 'TARGET_ACCOUNT_REQUIRED',
    });
    // Akun tanpa penugasan aktif tidak dapat dicocokkan dengan scope pengaju.
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({
        target: {
            id: TARGET,
            role: 'SEKRETARIS_DIVISI',
            status: 'ACTIVE',
            assignments: [],
        },
    })).problem, 'NO_ACTIVE_ASSIGNMENT');
});
(0, node_test_1.default)('target di luar Komisariat atau Periode penugasan pengaju ditolak', () => {
    for (const assignment of [
        { commissariatId: OTHER_KOM, periodId: PERIOD, divisionId: DIV_A },
        { commissariatId: KOM, periodId: OTHER_PERIOD, divisionId: DIV_A },
    ])
        strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({
            target: {
                id: TARGET,
                role: 'SEKRETARIS_DIVISI',
                status: 'ACTIVE',
                assignments: [assignment],
            },
        })).problem, 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE', `${assignment.commissariatId}/${assignment.periodId} harus di luar wewenang`);
});
(0, node_test_1.default)('scope yang dikirim client hanya dapat MENOLAK, tidak pernah memperluas', () => {
    // Scope yang cocok diterima.
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ requested: { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A } })).problem, null);
    // Scope yang menyimpang ditolak eksplisit — bukan diam-diam diabaikan.
    for (const requested of [
        { commissariatId: OTHER_KOM },
        { periodId: OTHER_PERIOD },
        { divisionId: DIV_B },
    ])
        strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ requested })).problem, 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE', `${JSON.stringify(requested)} harus ditolak`);
});
(0, node_test_1.default)('akun Admin Global tidak dapat menjadi target reset', () => {
    strict_1.default.deepEqual([...credential_reset_1.RESET_FORBIDDEN_TARGET_ROLES], ['ADMIN_GLOBAL']);
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({
        target: {
            id: 'account-admin',
            role: 'ADMIN_GLOBAL',
            status: 'ACTIVE',
            assignments: [{ commissariatId: KOM, periodId: PERIOD, divisionId: null }],
        },
    })).problem, 'TARGET_ROLE_NOT_RESETTABLE');
});
(0, node_test_1.default)('Sekretaris umum tidak dapat mereset akunnya sendiri', () => {
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({
        target: {
            id: REQUESTER,
            role: 'SEKRETARIS_DIVISI',
            status: 'ACTIVE',
            assignments: [{ commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A }],
        },
    })).problem, 'SELF_RESET_NOT_ALLOWED');
});
(0, node_test_1.default)('target dengan lebih dari satu penugasan aktif ditolak, bukan dipilihkan salah satu', () => {
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({
        target: {
            id: TARGET,
            role: 'SEKRETARIS_DIVISI',
            status: 'ACTIVE',
            assignments: [
                { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A },
                { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_B },
            ],
        },
    })).problem, 'TARGET_OUTSIDE_ASSIGNMENT_SCOPE');
});
(0, node_test_1.default)('kunci operasi wajib ada dan dibatasi panjangnya', () => {
    for (const operationKey of ['', '   ', 'x'.repeat(201)])
        strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ operationKey })).problem, 'OPERATION_KEY_REQUIRED');
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ operationKey: 'x'.repeat(200) })).problem, null);
});
(0, node_test_1.default)('pengaju tanpa penugasan aktif ditolak, bukan diberi scope kosong', () => {
    strict_1.default.equal((0, credential_reset_1.inspectResetTarget)(targetFacts({ assignment: null })).problem, 'NO_ACTIVE_ASSIGNMENT');
});
(0, node_test_1.default)('hasil validasi selalu memuat scope dari penugasan pengaju dan divisi akun target', () => {
    const result = (0, credential_reset_1.inspectResetTarget)(targetFacts());
    strict_1.default.equal(result.problem, null);
    if (result.problem !== null)
        return;
    strict_1.default.deepEqual(result.scope, {
        commissariatId: KOM,
        periodId: PERIOD,
        // Divisi diambil dari AKUN TARGET, bukan dari pengaju (Sekretaris umum
        // memang tidak berdivisi).
        divisionId: DIV_A,
    });
    strict_1.default.equal(result.targetAccountId, TARGET);
});
(0, node_test_1.default)('setiap masalah target punya pesan yang dapat ditindaklanjuti', () => {
    for (const [problem, message] of Object.entries(credential_reset_1.RESET_TARGET_MESSAGES)) {
        strict_1.default.ok(message.length > 30, `${problem} butuh pesan yang menjelaskan jalannya`);
    }
    // Pesan scope menyebut penugasan; pesan target peran menyebut jalur lain.
    strict_1.default.match(credential_reset_1.RESET_TARGET_MESSAGES.TARGET_OUTSIDE_ASSIGNMENT_SCOPE, /penugasan/i);
    strict_1.default.match(credential_reset_1.RESET_TARGET_MESSAGES.TARGET_ROLE_NOT_RESETTABLE, /administrasi/i);
    strict_1.default.match(credential_reset_1.RESET_TARGET_MESSAGES.SELF_RESET_NOT_ALLOWED, /mandiri/i);
});
(0, node_test_1.default)('kunci scope akun target memakai kebijakan T04 yang sama', () => {
    strict_1.default.equal((0, credential_reset_1.targetScopeKey)({
        role: 'SEKRETARIS_DIVISI',
        commissariatId: KOM,
        periodId: PERIOD,
        divisionId: DIV_A,
    }), `SD:${KOM}:${PERIOD}:${DIV_A}`);
    // Reset TIDAK PERNAH menargetkan akun Sekretaris umum lewat kunci ini.
    strict_1.default.equal((0, credential_reset_1.targetScopeKey)({
        role: 'ADMIN_GLOBAL',
        commissariatId: KOM,
        periodId: PERIOD,
        divisionId: null,
    }), null);
});
/* -------------------------------- keputusan ------------------------------- */
(0, node_test_1.default)('persetujuan pada periode terbuka dengan fakta lengkap dilanjutkan', () => {
    strict_1.default.equal((0, credential_reset_1.decideResetRequest)(reviewFacts()).kind, 'proceed');
});
(0, node_test_1.default)('persetujuan reset DITOLAK pada periode tertutup, dengan jalur pemulihan yang disebut', () => {
    const decision = (0, credential_reset_1.decideResetRequest)(reviewFacts({ periodLifecycleStatus: 'CLOSED' }));
    strict_1.default.equal(decision.kind, 'deny');
    if (decision.kind !== 'deny')
        return;
    strict_1.default.equal(decision.problem, 'PERIOD_CLOSED_RESET');
    strict_1.default.equal(decision.status, 403);
    // Tidak "terdampar": pesannya menyebut jalur pembatalan penutupan.
    strict_1.default.match(decision.message, /penutupan Periode/i);
    strict_1.default.match(decision.message, /alasan/i);
});
(0, node_test_1.default)('permintaan pada periode tertutup TETAP dapat ditolak', () => {
    // Menutup periode tidak boleh membuat permintaan tidak dapat DISELESAIKAN.
    strict_1.default.equal((0, credential_reset_1.decideResetRequest)(reviewFacts({ decision: 'REJECT', reason: 'akun akan dinonaktifkan', periodLifecycleStatus: 'CLOSED' })).kind, 'proceed');
});
(0, node_test_1.default)('reset tidak pernah mengaktifkan akun nonaktif', () => {
    const decision = (0, credential_reset_1.decideResetRequest)(reviewFacts({ targetAccountActive: false }));
    strict_1.default.equal(decision.kind, 'deny');
    if (decision.kind !== 'deny')
        return;
    strict_1.default.equal(decision.problem, 'TARGET_DISABLED');
    strict_1.default.equal(decision.status, 409);
    strict_1.default.match(decision.message, /tidak mengaktifkan/i);
    // Menolak permintaan tetap mungkin untuk akun nonaktif.
    strict_1.default.equal((0, credential_reset_1.decideResetRequest)(reviewFacts({ decision: 'REJECT', reason: 'sudah tidak dipakai', targetAccountActive: false }))
        .kind, 'proceed');
});
(0, node_test_1.default)('persetujuan membaca ULANG akun target, penugasan target, dan wewenang pengaju', () => {
    const missing = (0, credential_reset_1.decideResetRequest)(reviewFacts({ targetAccountExists: false }));
    strict_1.default.equal(missing.kind, 'deny');
    if (missing.kind === 'deny')
        strict_1.default.equal(missing.problem, 'TARGET_ACCOUNT_MISSING');
    const moved = (0, credential_reset_1.decideResetRequest)(reviewFacts({ targetAssignmentMatches: false }));
    strict_1.default.equal(moved.kind, 'deny');
    if (moved.kind === 'deny')
        strict_1.default.equal(moved.problem, 'TARGET_OUTSIDE_SCOPE_CHANGED');
    const escalated = (0, credential_reset_1.decideResetRequest)(reviewFacts({ targetRoleResettable: false }));
    strict_1.default.equal(escalated.kind, 'deny');
    if (escalated.kind === 'deny') {
        strict_1.default.equal(escalated.problem, 'TARGET_ROLE_NOT_RESETTABLE');
        strict_1.default.equal(escalated.status, 403);
    }
    const requesterGone = (0, credential_reset_1.decideResetRequest)(reviewFacts({ requesterAccountActive: false }));
    strict_1.default.equal(requesterGone.kind, 'deny');
    if (requesterGone.kind === 'deny')
        strict_1.default.equal(requesterGone.problem, 'REQUESTER_INVALID');
    const requesterMoved = (0, credential_reset_1.decideResetRequest)(reviewFacts({ requesterAssignmentMatches: false }));
    strict_1.default.equal(requesterMoved.kind, 'deny');
    if (requesterMoved.kind === 'deny')
        strict_1.default.equal(requesterMoved.problem, 'REQUESTER_INVALID');
});
(0, node_test_1.default)('keputusan yang sudah diambil tidak ditulis ulang', () => {
    /*
     * Satu kombinasi sengaja DIKECUALIKAN: `REJECTED` + `REJECT` adalah
     * pemutaran ulang (permintaan mengulang keputusan yang sudah menjadi keadaan
     * sekarang), bukan keputusan kedua — lihat penegasan di bawah. Menuntutnya
     * `deny` di sini akan bertabrakan dengan sifat idempoten yang justru
     * melindungi klik ganda setelah koneksi ambigu.
     */
    const alreadyWanted = (status, decision) => (decision === 'APPROVE' && status === 'APPROVED') ||
        (decision === 'REJECT' && status === 'REJECTED');
    for (const status of ['REJECTED', 'CANCELLED'])
        for (const decision of ['APPROVE', 'REJECT']) {
            if (alreadyWanted(status, decision))
                continue;
            const outcome = (0, credential_reset_1.decideResetRequest)(reviewFacts({ status, decision, reason: decision === 'REJECT' ? 'sudah' : '' }));
            strict_1.default.equal(outcome.kind, 'deny', `${decision} pada ${status} harus ditolak`);
            if (outcome.kind === 'deny') {
                strict_1.default.equal(outcome.problem, 'ALREADY_DECIDED');
                strict_1.default.equal(outcome.status, 409);
            }
        }
    // Meminta hasil yang sudah menjadi keadaan sekarang = pemutaran ulang.
    strict_1.default.deepEqual((0, credential_reset_1.decideResetRequest)(reviewFacts({ status: 'APPROVED' })), { kind: 'replay' });
    strict_1.default.deepEqual((0, credential_reset_1.decideResetRequest)(reviewFacts({ status: 'REJECTED', decision: 'REJECT', reason: 'sudah' })), { kind: 'replay' });
});
(0, node_test_1.default)('penolakan wajib beralasan dan dibatasi panjangnya', () => {
    const noReason = (0, credential_reset_1.decideResetRequest)(reviewFacts({ decision: 'REJECT', reason: '   ' }));
    strict_1.default.equal(noReason.kind, 'deny');
    if (noReason.kind === 'deny') {
        strict_1.default.equal(noReason.problem, 'REASON_REQUIRED');
        strict_1.default.equal(noReason.status, 400);
    }
    strict_1.default.equal((0, credential_reset_1.decideResetRequest)(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2001) })).kind, 'deny');
    strict_1.default.equal((0, credential_reset_1.decideResetRequest)(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2000) })).kind, 'proceed');
});
(0, node_test_1.default)('keputusan BUKAN keputusan atas kredensial: tidak ada fakta delivery di dalamnya', () => {
    /*
     * Bila kelak seseorang menambahkan field delivery/password ke fakta
     * keputusan, uji ini gagal dan memaksa keputusan itu dibahas ulang: fakta
     * kredensial selalu dibaca dari `CredentialDelivery` T04, bukan disimpulkan
     * dari status pengajuan.
     */
    const keys = Object.keys(reviewFacts());
    strict_1.default.ok(!keys.some((key) => /credential|delivery|password|secret/i.test(key)));
    strict_1.default.deepEqual(Object.keys((0, credential_reset_1.decideResetRequest)(reviewFacts())), ['kind']);
});
/* ------------------------------ penutupan --------------------------------- */
(0, node_test_1.default)('permintaan reset tidak pernah menahan penutupan Periode', () => {
    // Menutup Periode tidak boleh menghentikan pemulihan kredensial akun aktif.
    for (const status of ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
        strict_1.default.equal((0, credential_reset_1.resetBlocksPeriodClosure)({ status }), false, `${status} tidak boleh memblokir penutupan`);
});
