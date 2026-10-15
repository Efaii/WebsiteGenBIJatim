import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_SAME_SESSION_DISCLOSURES,
  decideDisclosure,
  effectiveDeliveryStatus,
  passwordsCollapseToSameHash,
  type DeliveryFacts,
} from '../domain/credential-delivery';

/*
 * Kebijakan "satu sesi penampilan terbatas" (T04 / issue #118).
 *
 * Pengujian ini murni dan mengunci batas-batas yang paling mudah salah:
 * penerima lain, sesi lain, batas retry, dan deadline yang tidak boleh
 * diperpanjang. Kebijakan ini TIDAK mengklaim bahwa manusia benar-benar
 * menyimpan berkasnya.
 */

const NOW = new Date('2027-01-01T00:00:00.000Z');
const minutes = (count: number) => count * 60_000;

const facts = (overrides: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  status: 'AVAILABLE',
  expiresAt: new Date(NOW.getTime() + minutes(60)),
  disclosureExpiresAt: null,
  claimedSessionId: null,
  retryCount: 0,
  passwordVersion: 3,
  currentPasswordVersion: 3,
  recipientAccountId: 'admin-1',
  createdByAccountId: 'admin-1',
  targetAccountActive: true,
  ...overrides,
});

const decide = (delivery: DeliveryFacts, extras: Partial<Parameters<typeof decideDisclosure>[0]> = {}) =>
  decideDisclosure({
    delivery,
    requestingRecipientAccountId: 'admin-1',
    requestingSessionId: 'session-1',
    now: NOW,
    disclosureTtlSeconds: 300,
    ...extras,
  });

test('an available delivery opens once with a deadline capped by the original expiry', () => {
  const decision = decide(facts());
  assert.equal(decision.kind, 'open');
  assert.ok(decision.kind === 'open');
  // 300 detik lebih pendek dari sisa 60 menit: deadline memakai jendela tampil.
  assert.equal(decision.deadline.getTime(), NOW.getTime() + minutes(5));

  // Bila masa berlaku asli lebih pendek, deadline tidak boleh melewatinya.
  const shortLived = decide(facts({ expiresAt: new Date(NOW.getTime() + minutes(1)) }));
  assert.ok(shortLived.kind === 'open');
  assert.equal(shortLived.deadline.getTime(), NOW.getTime() + minutes(1));
});

test('another recipient can never read the credential, even while disclosing', () => {
  const decision = decide(facts({ status: 'DISCLOSING', claimedSessionId: 'session-9' }), {
    requestingRecipientAccountId: 'admin-2',
  });
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.kind === 'deny');
  assert.equal(decision.reason, 'WRONG_RECIPIENT');
  assert.equal(decision.status, 403);
});

test('the requesting secretary AND the approving admin may both disclose', () => {
  /*
   * Kredensial hasil PERSETUJUAN pengajuan diserahkan oleh Sekretaris umum
   * pengaju (langkah runbook), sedangkan Admin Global yang menyetujui tetap
   * dapat membukanya. Sebelumnya hanya pembuat delivery yang dikenali, sehingga
   * tombol "Serahkan kredensial" yang ditawarkan ke pengaju selalu 403.
   */
  const fromRequest = facts({ recipientAccountId: 'sekum-1', createdByAccountId: 'admin-1' });

  const requester = decide(fromRequest, { requestingRecipientAccountId: 'sekum-1' });
  assert.equal(requester.kind, 'open', 'pengaju harus dapat membuka kredensial');

  const approver = decide(fromRequest, { requestingRecipientAccountId: 'admin-1' });
  assert.equal(approver.kind, 'open', 'Admin penyetuju harus tetap dapat membuka kredensial');

  /* Sekretaris lain tetap tidak dapat membukanya. */
  const other = decide(fromRequest, { requestingRecipientAccountId: 'sekdiv-2' });
  assert.equal(other.kind, 'deny');
  assert.ok(other.kind === 'deny');
  assert.equal(other.reason, 'WRONG_RECIPIENT');
  assert.equal(other.status, 403);
});

test('a delivery without a recorded creator still refuses everyone but the recipient', () => {
  /*
   * `createdByAccountId` boleh kosong (data lama). Penerima tetap satu-satunya
   * pihak yang sah, dan pihak lain TIDAK boleh lolos hanya karena kolomnya
   * kosong — perbandingan dengan `null` tidak boleh dianggap cocok.
   */
  const legacy = facts({ recipientAccountId: 'sekum-1', createdByAccountId: null });

  assert.equal(decide(legacy, { requestingRecipientAccountId: 'sekum-1' }).kind, 'open');

  const outsider = decide(legacy, { requestingRecipientAccountId: 'admin-1' });
  assert.equal(outsider.kind, 'deny');
  assert.ok(outsider.kind === 'deny');
  assert.equal(outsider.reason, 'WRONG_RECIPIENT');
});

test('the same recipient on a different session cannot reclaim once DISCLOSING', () => {
  const decision = decide(facts({ status: 'DISCLOSING', claimedSessionId: 'session-9' }), {
    requestingSessionId: 'session-other',
  });
  assert.equal(decision.kind, 'deny');
  assert.ok(decision.kind === 'deny');
  assert.equal(decision.reason, 'HELD_BY_OTHER_SESSION');
});

test('same-session retry is bounded and never extends the deadline', () => {
  const deadline = new Date(NOW.getTime() + minutes(2));
  const claimed = facts({
    status: 'DISCLOSING',
    claimedSessionId: 'session-1',
    disclosureExpiresAt: deadline,
    retryCount: 0,
  });

  const first = decide(claimed);
  assert.equal(first.kind, 'retry');
  assert.ok(first.kind === 'retry');
  assert.equal(first.deadline.getTime(), deadline.getTime(), 'retry must not extend the deadline');
  assert.equal(first.retriesRemaining, MAX_SAME_SESSION_DISCLOSURES);

  const atLimit = decide({ ...claimed, retryCount: MAX_SAME_SESSION_DISCLOSURES });
  assert.equal(atLimit.kind, 'deny');
  assert.ok(atLimit.kind === 'deny');
  assert.equal(atLimit.reason, 'RETRY_LIMIT');
});

test('expiry is decided by time, not only by the stored status column', () => {
  // Kolom masih AVAILABLE tetapi waktunya sudah lewat.
  const stale = facts({ status: 'AVAILABLE', expiresAt: new Date(NOW.getTime() - 1) });
  assert.equal(effectiveDeliveryStatus(stale, NOW), 'EXPIRED');
  assert.equal(decide(stale).kind, 'deny');

  // DISCLOSING yang jendelanya habis juga kedaluwarsa walau expiresAt masih jauh.
  const windowClosed = facts({
    status: 'DISCLOSING',
    claimedSessionId: 'session-1',
    disclosureExpiresAt: new Date(NOW.getTime() - 1),
  });
  assert.equal(effectiveDeliveryStatus(windowClosed, NOW), 'EXPIRED');

  // Terminal tidak pernah "hidup kembali".
  for (const status of ['COMPLETED', 'REVOKED', 'EXPIRED'] as const)
    assert.equal(
      effectiveDeliveryStatus(facts({ status, expiresAt: new Date(NOW.getTime() + minutes(60)) }), NOW),
      status,
    );
});

test('a rotated password or a disabled target voids the delivery', () => {
  const rotated = decide(facts({ passwordVersion: 3, currentPasswordVersion: 4 }));
  assert.equal(rotated.kind, 'deny');
  assert.ok(rotated.kind === 'deny');
  assert.equal(rotated.reason, 'PASSWORD_ROTATED');

  const disabledTarget = decide(facts({ targetAccountActive: false }));
  assert.equal(disabledTarget.kind, 'deny');
  assert.ok(disabledTarget.kind === 'deny');
  assert.equal(disabledTarget.reason, 'TARGET_INACTIVE');
});

test('bcrypt 72-byte truncation is represented so equal-by-truncation is detectable', () => {
  const base = 'T'.repeat(72);
  // Dua password berbeda setelah byte ke-72 adalah "sama" bagi bcrypt; itulah
  // sebabnya input panjang ditolak, bukan diterima lalu dipotong diam-diam.
  assert.equal(passwordsCollapseToSameHash(`${base}AAAA`, `${base}BBBB`), true);
  assert.equal(passwordsCollapseToSameHash('password-baru-1234', 'password-baru-1235'), false);
  assert.equal(passwordsCollapseToSameHash('sama-persis', 'sama-persis'), true);
});
