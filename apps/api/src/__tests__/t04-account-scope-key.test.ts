import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeScopeAssignments,
  computeActiveScopeKey,
  planScopeKeyBackfill,
  type AssignmentScopeFacts,
} from '../domain/account-scope';

/*
 * Kebijakan "satu akun peran aktif per scope operasional" (T04 / issue #118).
 *
 * Pengujian ini murni: tanpa database, tanpa crypto. Bukti concurrency yang
 * sesungguhnya ada pada suite integrasi ber-guard (butuh database uji yang
 * direview), bukan di sini.
 */

const row = (overrides: Partial<AssignmentScopeFacts>): AssignmentScopeFacts => ({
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

test('scope keys are distinct per role, scope, and division', () => {
  const kom = 'kom-its';
  const period = 'period-2027-2028';

  const general = computeActiveScopeKey('SEKRETARIS_UMUM', { commissariatId: kom, periodId: period });
  assert.equal(general, `SU:${kom}:${period}`);

  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
    computeActiveScopeKey('SEKRETARIS_DIVISI', { commissariatId: kom, periodId: period, divisionId: id }),
  );
  assert.equal(new Set(six).size, 6, 'six divisions must produce six distinct scope keys');
  assert.deepEqual(six[0], `SD:${kom}:${period}:a`);
  assert.ok(!six.includes(general as string), 'general secretary never shares a division key');
});

test('scope keys are absent when the scope is incomplete or the role is global', () => {
  // ADMIN_GLOBAL tidak berscope: tidak pernah memegang kunci.
  assert.equal(computeActiveScopeKey('ADMIN_GLOBAL', { commissariatId: 'kom', periodId: 'per' }), null);
  // Scope tidak lengkap tidak diberi kunci (bukan kunci setengah jadi).
  assert.equal(computeActiveScopeKey('SEKRETARIS_UMUM', { commissariatId: 'kom' }), null);
  assert.equal(computeActiveScopeKey('SEKRETARIS_UMUM', { periodId: 'per' }), null);
  assert.equal(computeActiveScopeKey('SEKRETARIS_DIVISI', { commissariatId: 'kom', periodId: 'per' }), null);
  assert.equal(computeActiveScopeKey('SEKRETARIS_DIVISI', { divisionId: 'div' }), null);
});

test('the same role name in another period or komisariat never collides', () => {
  assert.notEqual(
    computeActiveScopeKey('SEKRETARIS_UMUM', { commissariatId: 'kom-a', periodId: 'per-1' }),
    computeActiveScopeKey('SEKRETARIS_UMUM', { commissariatId: 'kom-a', periodId: 'per-2' }),
  );
  assert.notEqual(
    computeActiveScopeKey('SEKRETARIS_DIVISI', { commissariatId: 'kom-a', periodId: 'per-1', divisionId: 'div' }),
    computeActiveScopeKey('SEKRETARIS_DIVISI', { commissariatId: 'kom-b', periodId: 'per-1', divisionId: 'div' }),
  );
});

test('UUID-based keys fit varchar(191) and are unambiguous', () => {
  const uuid = (seed: number) => `${seed.toString(16).padStart(8, '0')}-1111-4222-8333-444444444444`;
  const key = computeActiveScopeKey('SEKRETARIS_DIVISI', {
    commissariatId: uuid(1),
    periodId: uuid(2),
    divisionId: uuid(3),
  });
  assert.ok(key);
  assert.ok(key.length <= 191, `scope key length ${key.length} must fit varchar(191)`);
  assert.equal(key.split(':').length, 4);
  assert.ok(key.startsWith('SD:'));
});

test('inventory reports a duplicate scope as a collision for a human decision', () => {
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
  const { collisions, findings, expectedScopeKeys } = analyzeScopeAssignments(rows);

  assert.equal(collisions.length, 1);
  assert.equal(collisions[0].scopeKey, 'SU:kom-its:period-2027-2028');
  assert.deepEqual(collisions[0].accountIds.sort(), ['acc-1', 'acc-2']);
  // Tidak ada akun yang dipilih sebagai pemenang oleh analisis.
  assert.equal(expectedScopeKeys.size, 3);
  // Penugasan yang belum memegang kunci dilaporkan sebagai drift (peringatan),
  // bukan kegagalan: backfill memang belum dijalankan.
  assert.ok(findings.every((finding) => finding.code === 'SCOPE_KEY_DRIFT'));
});

test('inventory blocks malformed scope, global-with-key, and multiple active assignments', () => {
  const malformed = analyzeScopeAssignments([
    row({ assignmentId: 'a1', divisionId: null, role: 'SEKRETARIS_DIVISI', periodId: null }),
  ]);
  assert.ok(malformed.findings.some((finding) => finding.code === 'MALFORMED_SCOPE' && finding.severity === 'blocker'));

  const globalWithKey = analyzeScopeAssignments([
    row({ assignmentId: 'a1', role: 'ADMIN_GLOBAL', activeScopeKey: 'SU:kom-its:period-2027-2028' }),
  ]);
  assert.ok(globalWithKey.findings.some((finding) => finding.code === 'ROLE_SCOPE_MISMATCH'));

  const twoActive = analyzeScopeAssignments([
    row({ assignmentId: 'a1', cmsAccountId: 'acc-1' }),
    row({ assignmentId: 'a2', cmsAccountId: 'acc-1', active: true, periodId: 'period-2028-2029' }),
  ]);
  assert.ok(twoActive.findings.some((finding) => finding.code === 'MULTIPLE_ACTIVE_ASSIGNMENTS'));
});

test('a disabled account releases nothing implicitly but its key is not expected', () => {
  const { expectedScopeKeys } = analyzeScopeAssignments([
    row({ assignmentId: 'a1', accountStatus: 'DISABLED', activeScopeKey: 'SU:kom-its:period-2027-2028' }),
  ]);
  // Akun nonaktif tidak memegang kunci: kunci harus dilepas, bukan dipertahankan.
  assert.equal(expectedScopeKeys.size, 0);
});

test('backfill plan fills valid keys, clears stale keys, and skips correct rows', () => {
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
  const plan = planScopeKeyBackfill(rows);

  assert.equal(plan.alreadyCorrect, 1);
  assert.deepEqual(plan.toAssign, [
    { assignmentId: 'fill-me', scopeKey: 'SU:kom-its:period-2028-2029', username: 'lain' },
  ]);
  assert.deepEqual(plan.toRelease, [
    { assignmentId: 'stale', scopeKey: 'SU:kom-its:period-2029-2030', username: 'nonaktif' },
  ]);
  // Backfill tidak pernah menyentuh akun/password: hanya kunci scope.
  assert.ok(!JSON.stringify(plan).toLowerCase().includes('password'));
});

test('an inactive assignment is neither assigned nor released a key it cannot hold', () => {
  const plan = planScopeKeyBackfill([
    row({ assignmentId: 'inactive', active: false, activeScopeKey: null }),
  ]);
  assert.equal(plan.toAssign.length, 0);
  assert.equal(plan.toRelease.length, 0);
  assert.equal(plan.alreadyCorrect, 0);
});
