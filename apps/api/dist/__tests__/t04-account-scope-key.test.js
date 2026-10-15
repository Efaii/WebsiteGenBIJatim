"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const account_scope_1 = require("../domain/account-scope");
/*
 * Kebijakan "satu akun peran aktif per scope operasional" (T04 / issue #118).
 *
 * Pengujian ini murni: tanpa database, tanpa crypto. Bukti concurrency yang
 * sesungguhnya ada pada suite integrasi ber-guard (butuh database uji yang
 * direview), bukan di sini.
 */
const row = (overrides) => ({
    assignmentId: 'assignment-1',
    cmsAccountId: 'account-1',
    username: 'sekretaris',
    role: 'SEKRETARIS_UMUM',
    accountStatus: 'ACTIVE',
    active: true,
    activeScopeKey: null,
    commissariatId: 'kom-its',
    periodId: 'period-2027-2028',
    divisionId: null,
    ...overrides,
});
(0, node_test_1.default)('scope keys are distinct per role, scope, and division', () => {
    const kom = 'kom-its';
    const period = 'period-2027-2028';
    const general = (0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_UMUM', { commissariatId: kom, periodId: period });
    strict_1.default.equal(general, `SU:${kom}:${period}`);
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => (0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', { commissariatId: kom, periodId: period, divisionId: id }));
    strict_1.default.equal(new Set(six).size, 6, 'six divisions must produce six distinct scope keys');
    strict_1.default.deepEqual(six[0], `SD:${kom}:${period}:a`);
    strict_1.default.ok(!six.includes(general), 'general secretary never shares a division key');
});
(0, node_test_1.default)('scope keys are absent when the scope is incomplete or the role is global', () => {
    // ADMIN_GLOBAL tidak berscope: tidak pernah memegang kunci.
    strict_1.default.equal((0, account_scope_1.computeActiveScopeKey)('ADMIN_GLOBAL', { commissariatId: 'kom', periodId: 'per' }), null);
    // Scope tidak lengkap tidak diberi kunci (bukan kunci setengah jadi).
    strict_1.default.equal((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_UMUM', { commissariatId: 'kom' }), null);
    strict_1.default.equal((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_UMUM', { periodId: 'per' }), null);
    strict_1.default.equal((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', { commissariatId: 'kom', periodId: 'per' }), null);
    strict_1.default.equal((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', { divisionId: 'div' }), null);
});
(0, node_test_1.default)('the same role name in another period or komisariat never collides', () => {
    strict_1.default.notEqual((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_UMUM', { commissariatId: 'kom-a', periodId: 'per-1' }), (0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_UMUM', { commissariatId: 'kom-a', periodId: 'per-2' }));
    strict_1.default.notEqual((0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', { commissariatId: 'kom-a', periodId: 'per-1', divisionId: 'div' }), (0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', { commissariatId: 'kom-b', periodId: 'per-1', divisionId: 'div' }));
});
(0, node_test_1.default)('UUID-based keys fit varchar(191) and are unambiguous', () => {
    const uuid = (seed) => `${seed.toString(16).padStart(8, '0')}-1111-4222-8333-444444444444`;
    const key = (0, account_scope_1.computeActiveScopeKey)('SEKRETARIS_DIVISI', {
        commissariatId: uuid(1),
        periodId: uuid(2),
        divisionId: uuid(3),
    });
    strict_1.default.ok(key);
    strict_1.default.ok(key.length <= 191, `scope key length ${key.length} must fit varchar(191)`);
    strict_1.default.equal(key.split(':').length, 4);
    strict_1.default.ok(key.startsWith('SD:'));
});
(0, node_test_1.default)('inventory reports a duplicate scope as a collision for a human decision', () => {
    const rows = [
        row({ assignmentId: 'a1', cmsAccountId: 'acc-1', username: 'sekum-its-2027' }),
        row({ assignmentId: 'a2', cmsAccountId: 'acc-2', username: 'sekum-its-2027-lama' }),
        row({
            assignmentId: 'a3',
            cmsAccountId: 'acc-3',
            username: 'sekdiv-its-pendidikan',
            role: 'SEKRETARIS_DIVISI',
            divisionId: 'div-pendidikan',
        }),
    ];
    const { collisions, findings, expectedScopeKeys } = (0, account_scope_1.analyzeScopeAssignments)(rows);
    strict_1.default.equal(collisions.length, 1);
    strict_1.default.equal(collisions[0].scopeKey, 'SU:kom-its:period-2027-2028');
    strict_1.default.deepEqual(collisions[0].accountIds.sort(), ['acc-1', 'acc-2']);
    // Tidak ada akun yang dipilih sebagai pemenang oleh analisis.
    strict_1.default.equal(expectedScopeKeys.size, 3);
    // Penugasan yang belum memegang kunci dilaporkan sebagai drift (peringatan),
    // bukan kegagalan: backfill memang belum dijalankan.
    strict_1.default.ok(findings.every((finding) => finding.code === 'SCOPE_KEY_DRIFT'));
});
(0, node_test_1.default)('inventory blocks malformed scope, global-with-key, and multiple active assignments', () => {
    const malformed = (0, account_scope_1.analyzeScopeAssignments)([
        row({ assignmentId: 'a1', divisionId: null, role: 'SEKRETARIS_DIVISI', periodId: null }),
    ]);
    strict_1.default.ok(malformed.findings.some((finding) => finding.code === 'MALFORMED_SCOPE' && finding.severity === 'blocker'));
    const globalWithKey = (0, account_scope_1.analyzeScopeAssignments)([
        row({ assignmentId: 'a1', role: 'ADMIN_GLOBAL', activeScopeKey: 'SU:kom-its:period-2027-2028' }),
    ]);
    strict_1.default.ok(globalWithKey.findings.some((finding) => finding.code === 'ROLE_SCOPE_MISMATCH'));
    const twoActive = (0, account_scope_1.analyzeScopeAssignments)([
        row({ assignmentId: 'a1', cmsAccountId: 'acc-1' }),
        row({ assignmentId: 'a2', cmsAccountId: 'acc-1', active: true, periodId: 'period-2028-2029' }),
    ]);
    strict_1.default.ok(twoActive.findings.some((finding) => finding.code === 'MULTIPLE_ACTIVE_ASSIGNMENTS'));
});
(0, node_test_1.default)('a disabled account releases nothing implicitly but its key is not expected', () => {
    const { expectedScopeKeys } = (0, account_scope_1.analyzeScopeAssignments)([
        row({ assignmentId: 'a1', accountStatus: 'DISABLED', activeScopeKey: 'SU:kom-its:period-2027-2028' }),
    ]);
    // Akun nonaktif tidak memegang kunci: kunci harus dilepas, bukan dipertahankan.
    strict_1.default.equal(expectedScopeKeys.size, 0);
});
(0, node_test_1.default)('backfill plan fills valid keys, clears stale keys, and skips correct rows', () => {
    const rows = [
        row({ assignmentId: 'ok', activeScopeKey: 'SU:kom-its:period-2027-2028' }),
        row({ assignmentId: 'fill-me', cmsAccountId: 'acc-2', username: 'lain', activeScopeKey: null, periodId: 'period-2028-2029' }),
        row({
            assignmentId: 'stale',
            cmsAccountId: 'acc-3',
            username: 'nonaktif',
            accountStatus: 'DISABLED',
            activeScopeKey: 'SU:kom-its:period-2029-2030',
            periodId: 'period-2029-2030',
        }),
    ];
    const plan = (0, account_scope_1.planScopeKeyBackfill)(rows);
    strict_1.default.equal(plan.alreadyCorrect, 1);
    strict_1.default.deepEqual(plan.toAssign, [
        { assignmentId: 'fill-me', scopeKey: 'SU:kom-its:period-2028-2029', username: 'lain' },
    ]);
    strict_1.default.deepEqual(plan.toRelease, [
        { assignmentId: 'stale', scopeKey: 'SU:kom-its:period-2029-2030', username: 'nonaktif' },
    ]);
    // Backfill tidak pernah menyentuh akun/password: hanya kunci scope.
    strict_1.default.ok(!JSON.stringify(plan).toLowerCase().includes('password'));
});
(0, node_test_1.default)('an inactive assignment is neither assigned nor released a key it cannot hold', () => {
    const plan = (0, account_scope_1.planScopeKeyBackfill)([
        row({ assignmentId: 'inactive', active: false, activeScopeKey: null }),
    ]);
    strict_1.default.equal(plan.toAssign.length, 0);
    strict_1.default.equal(plan.toRelease.length, 0);
    strict_1.default.equal(plan.alreadyCorrect, 0);
});
