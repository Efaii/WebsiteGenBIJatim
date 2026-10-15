import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RESET_FORBIDDEN_TARGET_ROLES,
  RESET_REQUESTED_ROLE,
  RESET_TARGET_MESSAGES,
  computeActiveResetRequestKey,
  decideResetRequest,
  inspectResetTarget,
  resetBlocksPeriodClosure,
  targetScopeKey,
  type ResetReviewFacts,
  type ResetTargetFacts,
} from '../domain/credential-reset';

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

const targetFacts = (overrides: Partial<ResetTargetFacts> = {}): ResetTargetFacts => ({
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

const reviewFacts = (overrides: Partial<ResetReviewFacts> = {}): ResetReviewFacts => ({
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

test('kunci permintaan reset unik per AKUN TARGET, bukan per Divisi', () => {
  const base = computeActiveResetRequestKey({
    commissariatId: KOM,
    periodId: PERIOD,
    targetAccountId: TARGET,
  });
  assert.match(base, /^ARR:/);

  // Akun berbeda pada Komisariat–Periode yang sama TIDAK saling memblokir:
  // inilah alasan `targetAccountId` ikut masuk kunci.
  assert.notEqual(
    base,
    computeActiveResetRequestKey({
      commissariatId: KOM,
      periodId: PERIOD,
      targetAccountId: 'account-lain',
    }),
  );
  // Komisariat dan Periode ikut memisahkan klaim.
  assert.notEqual(
    base,
    computeActiveResetRequestKey({
      commissariatId: OTHER_KOM,
      periodId: PERIOD,
      targetAccountId: TARGET,
    }),
  );
  assert.notEqual(
    base,
    computeActiveResetRequestKey({
      commissariatId: KOM,
      periodId: OTHER_PERIOD,
      targetAccountId: TARGET,
    }),
  );
  // Nilai deterministik: pemanggilan ulang menghasilkan kunci yang sama.
  assert.equal(
    base,
    computeActiveResetRequestKey({
      commissariatId: KOM,
      periodId: PERIOD,
      targetAccountId: TARGET,
    }),
  );
  // Muat kolom `varchar(191)` dengan margin lebar meski ketiga id adalah UUID.
  assert.ok(base.length < 120, `kunci terlalu panjang: ${base.length}`);
  assert.equal(RESET_REQUESTED_ROLE, 'SEKRETARIS_DIVISI');
});

/* ------------------------------ validasi target --------------------------- */

test('hanya Sekretaris umum yang dapat meminta reset', () => {
  for (const role of ['SEKRETARIS_DIVISI', 'ADMIN_GLOBAL', 'UNKNOWN', ''])
    assert.equal(
      inspectResetTarget(targetFacts({ requesterRole: role })).problem,
      'REQUESTER_ROLE',
      `${role} tidak boleh meminta reset`,
    );
  assert.equal(inspectResetTarget(targetFacts()).problem, null);
});

test('akun target wajib ada: id yang tidak menunjuk akun ditolak, bukan diabaikan', () => {
  // `target: null` = id dari client tidak menemukan akun mana pun.
  assert.deepEqual(inspectResetTarget(targetFacts({ target: null })), {
    problem: 'TARGET_ACCOUNT_REQUIRED',
  });
  // Akun tanpa penugasan aktif tidak dapat dicocokkan dengan scope pengaju.
  assert.equal(
    inspectResetTarget(
      targetFacts({
        target: {
          id: TARGET,
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [],
        },
      }),
    ).problem,
    'NO_ACTIVE_ASSIGNMENT',
  );
});

test('target di luar Komisariat atau Periode penugasan pengaju ditolak', () => {
  for (const assignment of [
    { commissariatId: OTHER_KOM, periodId: PERIOD, divisionId: DIV_A },
    { commissariatId: KOM, periodId: OTHER_PERIOD, divisionId: DIV_A },
  ])
    assert.equal(
      inspectResetTarget(
        targetFacts({
          target: {
            id: TARGET,
            role: 'SEKRETARIS_DIVISI',
            status: 'ACTIVE',
            assignments: [assignment],
          },
        }),
      ).problem,
      'TARGET_OUTSIDE_ASSIGNMENT_SCOPE',
      `${assignment.commissariatId}/${assignment.periodId} harus di luar wewenang`,
    );
});

test('scope yang dikirim client hanya dapat MENOLAK, tidak pernah memperluas', () => {
  // Scope yang cocok diterima.
  assert.equal(
    inspectResetTarget(
      targetFacts({ requested: { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A } }),
    ).problem,
    null,
  );
  // Scope yang menyimpang ditolak eksplisit — bukan diam-diam diabaikan.
  for (const requested of [
    { commissariatId: OTHER_KOM },
    { periodId: OTHER_PERIOD },
    { divisionId: DIV_B },
  ])
    assert.equal(
      inspectResetTarget(targetFacts({ requested })).problem,
      'TARGET_OUTSIDE_ASSIGNMENT_SCOPE',
      `${JSON.stringify(requested)} harus ditolak`,
    );
});

test('akun Admin Global tidak dapat menjadi target reset', () => {
  assert.deepEqual([...RESET_FORBIDDEN_TARGET_ROLES], ['ADMIN_GLOBAL']);
  assert.equal(
    inspectResetTarget(
      targetFacts({
        target: {
          id: 'account-admin',
          role: 'ADMIN_GLOBAL',
          status: 'ACTIVE',
          assignments: [{ commissariatId: KOM, periodId: PERIOD, divisionId: null }],
        },
      }),
    ).problem,
    'TARGET_ROLE_NOT_RESETTABLE',
  );
});

test('Sekretaris umum tidak dapat mereset akunnya sendiri', () => {
  assert.equal(
    inspectResetTarget(
      targetFacts({
        target: {
          id: REQUESTER,
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [{ commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A }],
        },
      }),
    ).problem,
    'SELF_RESET_NOT_ALLOWED',
  );
});

test('target dengan lebih dari satu penugasan aktif ditolak, bukan dipilihkan salah satu', () => {
  assert.equal(
    inspectResetTarget(
      targetFacts({
        target: {
          id: TARGET,
          role: 'SEKRETARIS_DIVISI',
          status: 'ACTIVE',
          assignments: [
            { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A },
            { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_B },
          ],
        },
      }),
    ).problem,
    'TARGET_OUTSIDE_ASSIGNMENT_SCOPE',
  );
});

test('kunci operasi wajib ada dan dibatasi panjangnya', () => {
  for (const operationKey of ['', '   ', 'x'.repeat(201)])
    assert.equal(
      inspectResetTarget(targetFacts({ operationKey })).problem,
      'OPERATION_KEY_REQUIRED',
    );
  assert.equal(inspectResetTarget(targetFacts({ operationKey: 'x'.repeat(200) })).problem, null);
});

test('pengaju tanpa penugasan aktif ditolak, bukan diberi scope kosong', () => {
  assert.equal(inspectResetTarget(targetFacts({ assignment: null })).problem, 'NO_ACTIVE_ASSIGNMENT');
});

test('hasil validasi selalu memuat scope dari penugasan pengaju dan divisi akun target', () => {
  const result = inspectResetTarget(targetFacts());
  assert.equal(result.problem, null);
  if (result.problem !== null) return;
  assert.deepEqual(result.scope, {
    commissariatId: KOM,
    periodId: PERIOD,
    // Divisi diambil dari AKUN TARGET, bukan dari pengaju (Sekretaris umum
    // memang tidak berdivisi).
    divisionId: DIV_A,
  });
  assert.equal(result.targetAccountId, TARGET);
});

test('setiap masalah target punya pesan yang dapat ditindaklanjuti', () => {
  for (const [problem, message] of Object.entries(RESET_TARGET_MESSAGES)) {
    assert.ok(message.length > 30, `${problem} butuh pesan yang menjelaskan jalannya`);
  }
  // Pesan scope menyebut penugasan; pesan target peran menyebut jalur lain.
  assert.match(RESET_TARGET_MESSAGES.TARGET_OUTSIDE_ASSIGNMENT_SCOPE, /penugasan/i);
  assert.match(RESET_TARGET_MESSAGES.TARGET_ROLE_NOT_RESETTABLE, /administrasi/i);
  assert.match(RESET_TARGET_MESSAGES.SELF_RESET_NOT_ALLOWED, /mandiri/i);
});

test('kunci scope akun target memakai kebijakan T04 yang sama', () => {
  assert.equal(
    targetScopeKey({
      role: 'SEKRETARIS_DIVISI',
      commissariatId: KOM,
      periodId: PERIOD,
      divisionId: DIV_A,
    }),
    `SD:${KOM}:${PERIOD}:${DIV_A}`,
  );
  // Reset TIDAK PERNAH menargetkan akun Sekretaris umum lewat kunci ini.
  assert.equal(
    targetScopeKey({
      role: 'ADMIN_GLOBAL',
      commissariatId: KOM,
      periodId: PERIOD,
      divisionId: null,
    }),
    null,
  );
});

/* -------------------------------- keputusan ------------------------------- */

test('persetujuan pada periode terbuka dengan fakta lengkap dilanjutkan', () => {
  assert.equal(decideResetRequest(reviewFacts()).kind, 'proceed');
});

test('persetujuan reset DITOLAK pada periode tertutup, dengan jalur pemulihan yang disebut', () => {
  const decision = decideResetRequest(reviewFacts({ periodLifecycleStatus: 'CLOSED' }));
  assert.equal(decision.kind, 'deny');
  if (decision.kind !== 'deny') return;
  assert.equal(decision.problem, 'PERIOD_CLOSED_RESET');
  assert.equal(decision.status, 403);
  // Tidak "terdampar": pesannya menyebut jalur pembatalan penutupan.
  assert.match(decision.message, /penutupan Periode/i);
  assert.match(decision.message, /alasan/i);
});

test('permintaan pada periode tertutup TETAP dapat ditolak', () => {
  // Menutup periode tidak boleh membuat permintaan tidak dapat DISELESAIKAN.
  assert.equal(
    decideResetRequest(
      reviewFacts({ decision: 'REJECT', reason: 'akun akan dinonaktifkan', periodLifecycleStatus: 'CLOSED' }),
    ).kind,
    'proceed',
  );
});

test('reset tidak pernah mengaktifkan akun nonaktif', () => {
  const decision = decideResetRequest(reviewFacts({ targetAccountActive: false }));
  assert.equal(decision.kind, 'deny');
  if (decision.kind !== 'deny') return;
  assert.equal(decision.problem, 'TARGET_DISABLED');
  assert.equal(decision.status, 409);
  assert.match(decision.message, /tidak mengaktifkan/i);
  // Menolak permintaan tetap mungkin untuk akun nonaktif.
  assert.equal(
    decideResetRequest(reviewFacts({ decision: 'REJECT', reason: 'sudah tidak dipakai', targetAccountActive: false }))
      .kind,
    'proceed',
  );
});

test('persetujuan membaca ULANG akun target, penugasan target, dan wewenang pengaju', () => {
  const missing = decideResetRequest(reviewFacts({ targetAccountExists: false }));
  assert.equal(missing.kind, 'deny');
  if (missing.kind === 'deny') assert.equal(missing.problem, 'TARGET_ACCOUNT_MISSING');

  const moved = decideResetRequest(reviewFacts({ targetAssignmentMatches: false }));
  assert.equal(moved.kind, 'deny');
  if (moved.kind === 'deny') assert.equal(moved.problem, 'TARGET_OUTSIDE_SCOPE_CHANGED');

  const escalated = decideResetRequest(reviewFacts({ targetRoleResettable: false }));
  assert.equal(escalated.kind, 'deny');
  if (escalated.kind === 'deny') {
    assert.equal(escalated.problem, 'TARGET_ROLE_NOT_RESETTABLE');
    assert.equal(escalated.status, 403);
  }

  const requesterGone = decideResetRequest(reviewFacts({ requesterAccountActive: false }));
  assert.equal(requesterGone.kind, 'deny');
  if (requesterGone.kind === 'deny') assert.equal(requesterGone.problem, 'REQUESTER_INVALID');

  const requesterMoved = decideResetRequest(reviewFacts({ requesterAssignmentMatches: false }));
  assert.equal(requesterMoved.kind, 'deny');
  if (requesterMoved.kind === 'deny') assert.equal(requesterMoved.problem, 'REQUESTER_INVALID');
});

test('keputusan yang sudah diambil tidak ditulis ulang', () => {
  /*
   * Satu kombinasi sengaja DIKECUALIKAN: `REJECTED` + `REJECT` adalah
   * pemutaran ulang (permintaan mengulang keputusan yang sudah menjadi keadaan
   * sekarang), bukan keputusan kedua — lihat penegasan di bawah. Menuntutnya
   * `deny` di sini akan bertabrakan dengan sifat idempoten yang justru
   * melindungi klik ganda setelah koneksi ambigu.
   */
  const alreadyWanted = (status: string, decision: 'APPROVE' | 'REJECT') =>
    (decision === 'APPROVE' && status === 'APPROVED') ||
    (decision === 'REJECT' && status === 'REJECTED');
  for (const status of ['REJECTED', 'CANCELLED'])
    for (const decision of ['APPROVE', 'REJECT'] as const) {
      if (alreadyWanted(status, decision)) continue;
      const outcome = decideResetRequest(
        reviewFacts({ status, decision, reason: decision === 'REJECT' ? 'sudah' : '' }),
      );
      assert.equal(outcome.kind, 'deny', `${decision} pada ${status} harus ditolak`);
      if (outcome.kind === 'deny') {
        assert.equal(outcome.problem, 'ALREADY_DECIDED');
        assert.equal(outcome.status, 409);
      }
    }
  // Meminta hasil yang sudah menjadi keadaan sekarang = pemutaran ulang.
  assert.deepEqual(decideResetRequest(reviewFacts({ status: 'APPROVED' })), { kind: 'replay' });
  assert.deepEqual(
    decideResetRequest(reviewFacts({ status: 'REJECTED', decision: 'REJECT', reason: 'sudah' })),
    { kind: 'replay' },
  );
});

test('penolakan wajib beralasan dan dibatasi panjangnya', () => {
  const noReason = decideResetRequest(reviewFacts({ decision: 'REJECT', reason: '   ' }));
  assert.equal(noReason.kind, 'deny');
  if (noReason.kind === 'deny') {
    assert.equal(noReason.problem, 'REASON_REQUIRED');
    assert.equal(noReason.status, 400);
  }
  assert.equal(
    decideResetRequest(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2001) })).kind,
    'deny',
  );
  assert.equal(
    decideResetRequest(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2000) })).kind,
    'proceed',
  );
});

test('keputusan BUKAN keputusan atas kredensial: tidak ada fakta delivery di dalamnya', () => {
  /*
   * Bila kelak seseorang menambahkan field delivery/password ke fakta
   * keputusan, uji ini gagal dan memaksa keputusan itu dibahas ulang: fakta
   * kredensial selalu dibaca dari `CredentialDelivery` T04, bukan disimpulkan
   * dari status pengajuan.
   */
  const keys = Object.keys(reviewFacts());
  assert.ok(!keys.some((key) => /credential|delivery|password|secret/i.test(key)));
  assert.deepEqual(Object.keys(decideResetRequest(reviewFacts())), ['kind']);
});

/* ------------------------------ penutupan --------------------------------- */

test('permintaan reset tidak pernah menahan penutupan Periode', () => {
  // Menutup Periode tidak boleh menghentikan pemulihan kredensial akun aktif.
  for (const status of ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
    assert.equal(
      resetBlocksPeriodClosure({ status }),
      false,
      `${status} tidak boleh memblokir penutupan`,
    );
});
