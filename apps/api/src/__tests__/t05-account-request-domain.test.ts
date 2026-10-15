import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACCOUNT_REQUEST_CANCELLABLE_STATUSES,
  ACCOUNT_REQUEST_KIND,
  ACCOUNT_REQUEST_MAX_REASON_LENGTH,
  ACCOUNT_REQUEST_STATUS,
  blocksPeriodClosure,
  computeActiveRequestKey,
  decideAccountRequestReview,
  inspectAccountRequestSubmission,
  resultingAccountScopeKey,
  type AccountRequestReviewFacts,
} from '../domain/account-request';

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

const submission = (overrides: Partial<Parameters<typeof inspectAccountRequestSubmission>[0]> = {}) => ({
  requesterRole: 'SEKRETARIS_UMUM',
  requestedRole: 'SEKRETARIS_DIVISI',
  assignment: { commissariatId: KOM, periodId: PERIOD, divisionId: null },
  requested: { divisionId: DIV_A },
  requesterScopeKey: `SU:${KOM}:${PERIOD}`,
  operationKey: 'op-key-1',
  ...overrides,
});

const reviewFacts = (overrides: Partial<AccountRequestReviewFacts> = {}): AccountRequestReviewFacts => ({
  decision: 'APPROVE',
  status: ACCOUNT_REQUEST_STATUS.pending,
  kind: ACCOUNT_REQUEST_KIND.newAccount,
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

test('hanya Sekretaris umum yang boleh mengajukan akun divisi', () => {
  for (const role of ['SEKRETARIS_DIVISI', 'ADMIN_GLOBAL', 'UNKNOWN'])
    assert.equal(
      inspectAccountRequestSubmission(submission({ requesterRole: role })).problem,
      'REQUESTER_ROLE',
      `${role} tidak boleh mengajukan`,
    );
  assert.equal(inspectAccountRequestSubmission(submission()).problem, null);
});

test('peran Admin Global tidak dapat diminta lewat jalur pengajuan', () => {
  // Eskalasi peran dilaporkan sebagai masalah tersendiri, bukan sekadar
  // "peran tidak dikenal", supaya pesannya tepat.
  assert.equal(
    inspectAccountRequestSubmission(submission({ requestedRole: 'ADMIN_GLOBAL' })).problem,
    'REQUESTED_ROLE_ESCALATION',
  );
  assert.equal(
    inspectAccountRequestSubmission(submission({ requestedRole: 'SEKRETARIS_UMUM' })).problem,
    'REQUESTED_ROLE_NOT_REQUESTABLE',
  );
});

test('scope pengajuan selalu penugasan pengaju; scope lain ditolak, bukan diabaikan', () => {
  assert.equal(
    inspectAccountRequestSubmission(
      submission({ requested: { commissariatId: 'kom-lain', divisionId: DIV_A } }),
    ).problem,
    'SCOPE_OUTSIDE_ASSIGNMENT',
  );
  assert.equal(
    inspectAccountRequestSubmission(
      submission({ requested: { periodId: 'period-lain', divisionId: DIV_A } }),
    ).problem,
    'SCOPE_OUTSIDE_ASSIGNMENT',
  );
  // Tanpa penugasan sama sekali tidak ada scope yang sah.
  assert.equal(
    inspectAccountRequestSubmission(submission({ assignment: null })).problem,
    'SCOPE_OUTSIDE_ASSIGNMENT',
  );
  // Menyebut scope penugasan sendiri secara eksplisit tetap sah.
  assert.equal(
    inspectAccountRequestSubmission(
      submission({ requested: { commissariatId: KOM, periodId: PERIOD, divisionId: DIV_A } }),
    ).problem,
    null,
  );
});

test('Divisi wajib dipilih dan kunci operasi wajib ada', () => {
  assert.equal(
    inspectAccountRequestSubmission(submission({ requested: { divisionId: '   ' } })).problem,
    'DIVISION_REQUIRED',
  );
  assert.equal(
    inspectAccountRequestSubmission(submission({ requested: {} })).problem,
    'DIVISION_REQUIRED',
  );
  assert.equal(
    inspectAccountRequestSubmission(submission({ operationKey: '' })).problem,
    'OPERATION_KEY_REQUIRED',
  );
  assert.equal(
    inspectAccountRequestSubmission(submission({ operationKey: 'x'.repeat(201) })).problem,
    'OPERATION_KEY_REQUIRED',
  );
});

test('pengajuan untuk scope akun pengaju sendiri ditolak', () => {
  // Sekretaris umum memegang kunci `SU:<kom>:<periode>`; pengajuan yang akan
  // menghasilkan kunci identik berarti meminta akun untuk dirinya sendiri.
  const ownDivisionScope = resultingAccountScopeKey({
    requestedRole: 'SEKRETARIS_DIVISI',
    commissariatId: KOM,
    periodId: PERIOD,
    divisionId: DIV_A,
  });
  assert.equal(
    inspectAccountRequestSubmission(
      submission({ requesterScopeKey: ownDivisionScope }),
    ).problem,
    'SELF_REQUEST',
  );
});

test('kunci pengajuan menunggu berbeda per Divisi dan melekat pada scope', () => {
  const keyA = computeActiveRequestKey({
    kind: ACCOUNT_REQUEST_KIND.newAccount,
    commissariatId: KOM,
    periodId: PERIOD,
    divisionId: DIV_A,
    requestedRole: 'SEKRETARIS_DIVISI',
  });
  const keyB = computeActiveRequestKey({
    kind: ACCOUNT_REQUEST_KIND.newAccount,
    commissariatId: KOM,
    periodId: PERIOD,
    divisionId: DIV_B,
    requestedRole: 'SEKRETARIS_DIVISI',
  });
  assert.notEqual(keyA, keyB, 'enam Divisi harus menghasilkan enam kunci berbeda');
  assert.equal(keyA.split(':')[0], 'AR');
  assert.ok(keyA.length <= 191, `kunci ${keyA.length} karakter harus muat varchar(191)`);

  // Periode/Komisariat lain tidak pernah bertabrakan dengan scope ini.
  assert.notEqual(
    keyA,
    computeActiveRequestKey({
      kind: ACCOUNT_REQUEST_KIND.newAccount,
      commissariatId: KOM,
      periodId: 'period-2028-2029',
      divisionId: DIV_A,
      requestedRole: 'SEKRETARIS_DIVISI',
    }),
  );
  assert.notEqual(
    keyA,
    computeActiveRequestKey({
      kind: ACCOUNT_REQUEST_KIND.newAccount,
      commissariatId: 'kom-lain',
      periodId: PERIOD,
      divisionId: DIV_A,
      requestedRole: 'SEKRETARIS_DIVISI',
    }),
  );
});

test('hanya pengajuan akun BARU yang belum diputuskan yang menahan penutupan periode', () => {
  assert.equal(
    blocksPeriodClosure({ status: ACCOUNT_REQUEST_STATUS.pending, kind: ACCOUNT_REQUEST_KIND.newAccount }),
    true,
  );
  // Keputusan yang sudah diambil adalah histori: tidak boleh menahan penutupan.
  for (const status of ['APPROVED', 'REJECTED', 'CANCELLED'])
    assert.equal(
      blocksPeriodClosure({ status, kind: ACCOUNT_REQUEST_KIND.newAccount }),
      false,
      `${status} tidak boleh memblokir penutupan`,
    );
  // Pemulihan kredensial (T06) bukan provisioning baru: tidak pernah memblokir.
  assert.equal(
    blocksPeriodClosure({
      status: ACCOUNT_REQUEST_STATUS.pending,
      kind: ACCOUNT_REQUEST_KIND.credentialReset,
    }),
    false,
  );
});

test('resolver penutupan hanya boleh membatalkan pengajuan yang belum diputuskan', () => {
  assert.deepEqual([...ACCOUNT_REQUEST_CANCELLABLE_STATUSES], [ACCOUNT_REQUEST_STATUS.pending]);
});

/* ------------------------------- keputusan -------------------------------- */

test('persetujuan pada periode terbuka dengan fakta lengkap dilanjutkan', () => {
  assert.equal(decideAccountRequestReview(reviewFacts()).kind, 'proceed');
});

test('pengajuan pada periode yang sudah ditutup tidak dapat disetujui, dengan pesan yang menyebut jalannya', () => {
  const decision = decideAccountRequestReview(
    reviewFacts({ periodLifecycleStatus: 'CLOSED' }),
  );
  assert.equal(decision.kind, 'deny');
  if (decision.kind !== 'deny') return;
  assert.equal(decision.problem, 'PERIOD_CLOSED');
  assert.equal(decision.status, 403);
  // Tidak "terdampar": pesannya harus menyebut jalur pembatalan penutupan.
  assert.match(decision.message, /penutupan Periode/i);
  assert.match(decision.message, /alasan/i);
});

test('persetujuan memeriksa ulang Divisi, akun pengaju, dan penugasan pengaju', () => {
  // Divisi sudah tidak ada pada scope itu.
  assert.equal(
    decideAccountRequestReview(reviewFacts({ divisionExistsInScope: false })).kind === 'deny' &&
      (decideAccountRequestReview(reviewFacts({ divisionExistsInScope: false })) as { problem: string }).problem,
    'DIVISION_INVALID',
  );
  // Akun pengaju nonaktif: kredensial tidak akan dapat diserahkan kepadanya.
  const inactive = decideAccountRequestReview(reviewFacts({ requesterAccountActive: false }));
  assert.equal(inactive.kind, 'deny');
  if (inactive.kind === 'deny') assert.equal(inactive.problem, 'REQUESTER_INVALID');
  // Pengaju kehilangan penugasan Komisariat–Periode.
  const moved = decideAccountRequestReview(reviewFacts({ requesterAssignmentMatches: false }));
  assert.equal(moved.kind, 'deny');
  if (moved.kind === 'deny') assert.equal(moved.problem, 'REQUESTER_SCOPE_CHANGED');
});

test('keputusan yang sudah diambil tidak ditulis ulang', () => {
  // Menyetujui pengajuan yang sudah ditolak/dibatalkan = konflik.
  for (const status of [ACCOUNT_REQUEST_STATUS.rejected, ACCOUNT_REQUEST_STATUS.cancelled]) {
    const decision = decideAccountRequestReview(reviewFacts({ status }));
    assert.equal(decision.kind, 'deny');
    if (decision.kind === 'deny') {
      assert.equal(decision.problem, 'ALREADY_DECIDED');
      assert.equal(decision.status, 409);
    }
  }
  // Meminta hasil yang sudah menjadi keadaan sekarang = pemutaran ulang, bukan
  // akun/keputusan kedua.
  const approvedAgain = decideAccountRequestReview(
    reviewFacts({ status: ACCOUNT_REQUEST_STATUS.approved }),
  );
  assert.deepEqual(approvedAgain, { kind: 'replay', status: ACCOUNT_REQUEST_STATUS.approved });
  const rejectedAgain = decideAccountRequestReview(
    reviewFacts({ status: ACCOUNT_REQUEST_STATUS.rejected, decision: 'REJECT', reason: 'sudah' }),
  );
  assert.deepEqual(rejectedAgain, { kind: 'replay', status: ACCOUNT_REQUEST_STATUS.rejected });
});

test('penolakan wajib beralasan dan dibatasi panjangnya', () => {
  const noReason = decideAccountRequestReview(reviewFacts({ decision: 'REJECT', reason: '   ' }));
  assert.equal(noReason.kind, 'deny');
  if (noReason.kind === 'deny') {
    assert.equal(noReason.problem, 'REASON_REQUIRED');
    assert.equal(noReason.status, 400);
  }
  assert.equal(
    decideAccountRequestReview(reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(2001) })).kind,
    'deny',
  );
  assert.equal(
    decideAccountRequestReview(
      reviewFacts({ decision: 'REJECT', reason: 'x'.repeat(ACCOUNT_REQUEST_MAX_REASON_LENGTH) }),
    ).kind,
    'proceed',
  );
});

test('penolakan tetap mungkin pada periode yang sudah ditutup', () => {
  // Menutup periode tidak boleh membuat pengajuan tidak dapat DISELESAIKAN;
  // yang diblokir hanya provisioning baru (persetujuan).
  assert.equal(
    decideAccountRequestReview(
      reviewFacts({ decision: 'REJECT', reason: 'digantikan', periodLifecycleStatus: 'CLOSED' }),
    ).kind,
    'proceed',
  );
});

test('penolakan tidak memeriksa fakta provisioning yang tidak relevan', () => {
  // Keputusan menolak tidak boleh gagal hanya karena pengaju sudah tidak aktif:
  // Admin justru perlu dapat menutup pengajuan seperti itu.
  assert.equal(
    decideAccountRequestReview(
      reviewFacts({
        decision: 'REJECT',
        reason: 'akun pengaju sudah tidak aktif',
        requesterAccountActive: false,
        divisionExistsInScope: false,
      }),
    ).kind,
    'proceed',
  );
});

test('persetujuan bukan keputusan atas kredensial: status tidak pernah menjadi fakta delivery', () => {
  /*
   * `decideAccountRequestReview` tidak menerima dan tidak mengembalikan fakta
   * kredensial sama sekali. Bila kelak seseorang menambahkan field delivery ke
   * fakta keputusan, uji ini gagal dan memaksa keputusan itu dibahas ulang.
   */
  const keys = Object.keys(reviewFacts());
  assert.ok(!keys.some((key) => /credential|delivery|password/i.test(key)));
  const decision = decideAccountRequestReview(reviewFacts());
  assert.deepEqual(Object.keys(decision), ['kind']);
});
