import assert from 'node:assert/strict';
import {
  MembershipChangeKind,
  MembershipChangeStatus,
  MembershipStatus,
  PublicationStatus,
} from '@prisma/client';
import {
  ACTIVE_CHANGE_STATUSES,
  assertSubmittableFields,
  buildActiveMembershipKey,
  buildMembershipBaselineSnapshot,
  buildMembershipChangeCancelClaim,
  buildMembershipChangeDecisionClaim,
  buildMembershipChangeDiff,
  buildMembershipChangeReopenClaim,
  buildMembershipChangeSaveClaim,
  buildMembershipChangeSubmitClaim,
  buildMembershipPromotionClaim,
  buildRequestKey,
  changeStatusLabel,
  composeProspectiveDirectory,
  detectBaselineDrift,
  isActiveChangeStatus,
  isProspectiveChange,
  normalizeChangeReason,
  normalizeExpectedEditVersion,
  normalizeMembershipChangeFields,
  normalizeRequestKey,
  parseMembershipBaselineSnapshot,
} from '../domain/membership-change';

/*
 * Uji kontrak domain Awardee tanpa database (T07 / #121).
 *
 * Yang diperiksa di sini adalah INVARIANT yang menentukan keamanan slice:
 * baris terbit tidak pernah kembali ke draft, penerbitan tidak pernah ganda,
 * baseline usang terdeteksi, dan komposisi pratinjau menilai kelayakan publik
 * SETELAH overlay. Semua simulasi klaim meniru semantik conditional update
 * MySQL: klaim dengan status/versi yang sudah berubah menghasilkan count 0,
 * bukan menimpa baris.
 *
 * Ini BUKAN bukti konkurensi database nyata; uji DB terisolasi dijalankan
 * koordinator pada verifikasi akhir.
 */

const live = (overrides: Partial<{
  id: string;
  commissariatId: string;
  periodId: string;
  divisionId: string | null;
  name: string;
  position: string;
  studyProgram: string;
  publicationStatus: PublicationStatus;
  membershipStatus: MembershipStatus;
  contentVersion: number;
  updatedAt: Date;
}> = {}) => ({
  id: 'membership-1',
  commissariatId: 'kom-1',
  periodId: 'period-1',
  divisionId: 'division-1',
  name: 'Andi Pratama',
  position: 'Staff Divisi',
  studyProgram: 'Teknik Informatika',
  publicationStatus: PublicationStatus.PUBLISHED,
  membershipStatus: MembershipStatus.ACTIVE,
  contentVersion: 3,
  updatedAt: new Date('2026-03-01T00:00:00.000Z'),
  ...overrides,
});

/* ------------------------------------------------------------------ *
 * 1. Baseline: bentuk, parsing, dan deteksi usang
 * ------------------------------------------------------------------ */

const snapshot = buildMembershipBaselineSnapshot(live());
assert.equal(snapshot.schemaVersion, 1);
assert.equal(snapshot.membershipId, 'membership-1');
assert.equal(snapshot.contentVersion, 3);
assert.equal(snapshot.updatedAt, '2026-03-01T00:00:00.000Z');
assert.deepEqual(parseMembershipBaselineSnapshot(snapshot), snapshot);

// Snapshot rusak/asing tidak pernah dipercaya begitu saja.
assert.equal(parseMembershipBaselineSnapshot(null), null);
assert.equal(parseMembershipBaselineSnapshot({ name: 'x' }), null);
assert.equal(parseMembershipBaselineSnapshot('not-an-object'), null);

const changeAt = (overrides: Partial<{
  membershipId: string;
  baselineContentVersion: number;
  baselineSnapshot: unknown;
}> = {}) => ({
  membershipId: 'membership-1',
  baselineContentVersion: 3,
  baselineSnapshot: snapshot,
  ...overrides,
});

// Usulan yang sehat TIDAK pernah dianggap usang, walaupun updatedAt bergerak.
assert.equal(
  detectBaselineDrift({
    change: changeAt(),
    current: live({ updatedAt: new Date('2026-09-09T00:00:00.000Z') }),
  }).stale,
  false,
  'menyimpan draft menaikkan updatedAt dan tidak boleh menandai usulan usang',
);

// Versi konten naik (penulis live lain sudah menerbitkan) => usang.
const versionDrift = detectBaselineDrift({
  change: changeAt(),
  current: live({ contentVersion: 4 }),
});
assert.equal(versionDrift.stale, true);
assert.ok(versionDrift.reasons.includes('CONTENT_VERSION_CHANGED'));

// Penulis legacy yang tidak menaikkan versi tetap tertangkap lewat snapshot.
const fieldDrift = detectBaselineDrift({
  change: changeAt(),
  current: live({ name: 'Nama Lain' }),
});
assert.equal(fieldDrift.stale, true);
assert.ok(fieldDrift.reasons.includes('SNAPSHOT_FIELDS_CHANGED'));

const statusDrift = detectBaselineDrift({
  change: changeAt(),
  current: live({ membershipStatus: MembershipStatus.INACTIVE }),
});
assert.equal(statusDrift.stale, true);

// Usulan yang tidak boleh berpindah scope, walau versinya kebetulan sama.
const scopeDrift = detectBaselineDrift({
  change: changeAt(),
  current: live({ periodId: 'period-2' }),
});
assert.equal(scopeDrift.stale, true);
assert.ok(scopeDrift.reasons.includes('SNAPSHOT_SCOPE_CHANGED'));

/* ------------------------------------------------------------------ *
 * 2. Klaim: satu usulan aktif, tanpa penerbitan ganda
 * ------------------------------------------------------------------ */

assert.equal(buildActiveMembershipKey('membership-1'), 'membership-1');
assert.deepEqual([...ACTIVE_CHANGE_STATUSES], ['DRAFT', 'SUBMITTED', 'REJECTED']);
assert.equal(isActiveChangeStatus(MembershipChangeStatus.REJECTED), true);
assert.equal(isActiveChangeStatus(MembershipChangeStatus.APPROVED), false);
assert.equal(isActiveChangeStatus(MembershipChangeStatus.CANCELLED), false);

/**
 * Simulasi semantik `updateMany` MySQL: klaim hanya menang bila SELURUH
 * predikat `where` masih cocok.
 */
type ChangeRow = {
  id: string;
  status: MembershipChangeStatus;
  editVersion: number;
  activeMembershipKey: string | null;
  rejectionReason: string | null;
  reviewedAt: Date | null;
  appliedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  submissionVersion: number;
};

const matches = (
  row: ChangeRow,
  where: { id: string; status?: MembershipChangeStatus; editVersion?: number },
) =>
  row.id === where.id &&
  (where.status === undefined || row.status === where.status) &&
  (where.editVersion === undefined || row.editVersion === where.editVersion);

const applyDecision = (
  row: ChangeRow,
  claim: ReturnType<typeof buildMembershipChangeDecisionClaim>,
) => {
  if (!matches(row, claim.where)) return { count: 0 };
  row.status = claim.data.status;
  if ('rejectionReason' in claim.data)
    row.rejectionReason = claim.data.rejectionReason ?? null;
  if ('reviewedAt' in claim.data) row.reviewedAt = claim.data.reviewedAt ?? null;
  if ('appliedAt' in claim.data) row.appliedAt = claim.data.appliedAt ?? null;
  if ('cancelledAt' in claim.data)
    row.cancelledAt = claim.data.cancelledAt ?? null;
  if ('activeMembershipKey' in claim.data)
    row.activeMembershipKey = claim.data.activeMembershipKey ?? null;
  return { count: 1 };
};

const submittedRow = (): ChangeRow => ({
  id: 'change-1',
  status: MembershipChangeStatus.SUBMITTED,
  editVersion: 5,
  activeMembershipKey: 'membership-1',
  rejectionReason: null,
  reviewedAt: null,
  appliedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  submissionVersion: 1,
});

const approveClaim = buildMembershipChangeDecisionClaim({
  changeId: 'change-1',
  expectedStatus: MembershipChangeStatus.SUBMITTED,
  nextStatus: MembershipChangeStatus.APPROVED,
  expectedEditVersion: 5,
  reviewerAccountId: 'admin-1',
});

// Dua admin menyetujui bersamaan: hanya satu yang menang.
const race = submittedRow();
assert.equal(applyDecision(race, approveClaim).count, 1);
assert.equal(race.status, MembershipChangeStatus.APPROVED);
assert.equal(race.appliedAt instanceof Date, true);
assert.equal(
  race.activeMembershipKey,
  null,
  'usulan terminal melepas klaim supaya Membership dapat diusulkan lagi',
);
assert.equal(
  applyDecision(race, approveClaim).count,
  0,
  'klik kedua tidak boleh menerbitkan dua kali',
);
assert.equal(race.status, MembershipChangeStatus.APPROVED);

// Versi yang tertinggal (tab lama) juga ditolak.
const stale = submittedRow();
assert.equal(
  applyDecision(
    stale,
    buildMembershipChangeDecisionClaim({
      changeId: 'change-1',
      expectedStatus: MembershipChangeStatus.SUBMITTED,
      nextStatus: MembershipChangeStatus.APPROVED,
      expectedEditVersion: 4,
    }),
  ).count,
  0,
);
assert.equal(stale.status, MembershipChangeStatus.SUBMITTED);

// Reject menang sekali, mempertahankan catatan, dan tidak melepas klaim
// (pengaju masih dapat memperbaiki usulan yang sama).
const rejected = submittedRow();
const rejectClaim = buildMembershipChangeDecisionClaim({
  changeId: 'change-1',
  expectedStatus: MembershipChangeStatus.SUBMITTED,
  nextStatus: MembershipChangeStatus.REJECTED,
  expectedEditVersion: 5,
  rejectionReason: 'Prodi salah tulis.',
});
assert.equal(applyDecision(rejected, rejectClaim).count, 1);
assert.equal(rejected.status, MembershipChangeStatus.REJECTED);
assert.equal(rejected.rejectionReason, 'Prodi salah tulis.');
assert.equal(
  rejected.activeMembershipKey,
  'membership-1',
  'usulan yang ditolak tetap memegang klaim sampai diperbaiki atau dibatalkan',
);
assert.equal(applyDecision(rejected, approveClaim).count, 0);
assert.equal(
  rejected.status,
  MembershipChangeStatus.REJECTED,
  'penolakan tidak dapat dibatalkan menjadi penerbitan',
);

// Setelah ditolak, approve tidak mungkin lagi (status sudah bukan SUBMITTED).
// Pembatalan melepas klaim dan mengubah baris live tidak tersentuh.
const cancelable = submittedRow();
const cancelClaim = buildMembershipChangeCancelClaim({
  changeId: 'change-1',
  expectedStatus: MembershipChangeStatus.SUBMITTED,
  reason: 'Tidak dilanjutkan.',
});
const cancelMatches = matches(cancelable, cancelClaim.where);
assert.equal(cancelMatches, true);
cancelable.status = cancelClaim.data.status;
if ('cancellationReason' in cancelClaim.data)
  cancelable.cancellationReason = cancelClaim.data.cancellationReason ?? null;
cancelable.activeMembershipKey = cancelClaim.data.activeMembershipKey;
assert.equal(cancelable.status, MembershipChangeStatus.CANCELLED);
assert.equal(cancelable.activeMembershipKey, null);

// Pemulihan `REJECTED` -> `DRAFT` memakai CAS versi dan ikut menulis field.
const reopenRow = submittedRow();
reopenRow.status = MembershipChangeStatus.REJECTED;
reopenRow.editVersion = 7;
reopenRow.rejectionReason = 'Prodi salah tulis.';
const reopenClaim = buildMembershipChangeReopenClaim({
  changeId: 'change-1',
  expectedEditVersion: 7,
  fields: {
    name: 'Andi Pratama',
    position: 'Staff Divisi',
    studyProgram: 'Teknik Informatika',
    divisionId: 'division-1',
  },
});
assert.equal(matches(reopenRow, reopenClaim.where), true);
assert.equal(reopenClaim.data.status, MembershipChangeStatus.DRAFT);
assert.equal(
  reopenClaim.data.rejectionReason,
  null,
  'catatan penolakan dibersihkan setelah dipulihkan (sudah tercatat di audit)',
);
assert.equal(reopenClaim.data.editVersion.increment, 1);
assert.equal(reopenClaim.data.divisionId, 'division-1');
assert.equal(
  matches(reopenRow, { ...reopenClaim.where, editVersion: 6 }),
  false,
  'tab lama tidak dapat memulihkan usulan yang sudah bergerak',
);
// Hanya usulan yang benar-benar ditolak yang dapat dipulihkan.
assert.equal(
  matches(
    { ...reopenRow, status: MembershipChangeStatus.DRAFT },
    reopenClaim.where,
  ),
  false,
);

/* ------------------------------------------------------------------ *
 * 3. CAS promosi baris live
 * ------------------------------------------------------------------ */

const promotionClaim = buildMembershipPromotionClaim({
  membershipId: 'membership-1',
  expectedContentVersion: 3,
  fields: {
    name: 'Andi Pratama',
    position: 'Kepala Divisi',
    studyProgram: 'Teknik Informatika',
    divisionId: 'division-2',
  },
});
assert.deepEqual(promotionClaim.where, {
  id: 'membership-1',
  contentVersion: 3,
});
assert.equal(promotionClaim.data.publicationStatus, PublicationStatus.PUBLISHED);
assert.equal(promotionClaim.data.contentVersion.increment, 1);
assert.equal(
  promotionClaim.data.rejectionReason,
  null,
  'penerbitan membersihkan catatan penolakan lama',
);

// Jika versi bergerak, klaim gagal => seluruh transaksi digulung.
const matchesPromotion = (
  row: { id: string; contentVersion: number },
  claim: typeof promotionClaim,
) =>
  row.id === claim.where.id && row.contentVersion === claim.where.contentVersion;
assert.equal(matchesPromotion({ id: 'membership-1', contentVersion: 3 }, promotionClaim), true);
assert.equal(matchesPromotion({ id: 'membership-1', contentVersion: 4 }, promotionClaim), false);

/* ------------------------------------------------------------------ *
 * 4. Simpan draft & pengajuan
 * ------------------------------------------------------------------ */

const saveClaim = buildMembershipChangeSaveClaim({
  changeId: 'change-1',
  expectedEditVersion: 5,
  fields: {
    name: 'Andi',
    position: 'Staff',
    studyProgram: 'TI',
    divisionId: null,
  },
  expectedStatus: MembershipChangeStatus.DRAFT,
});
assert.deepEqual(saveClaim.where, {
  id: 'change-1',
  editVersion: 5,
  status: MembershipChangeStatus.DRAFT,
});
assert.equal(saveClaim.data.editVersion.increment, 1);

const submitClaim = buildMembershipChangeSubmitClaim({
  changeId: 'change-1',
  expectedEditVersion: 6,
  now: new Date('2026-06-01T00:00:00.000Z'),
});
assert.deepEqual(submitClaim.where, {
  id: 'change-1',
  status: MembershipChangeStatus.DRAFT,
  editVersion: 6,
});
assert.equal(submitClaim.data.status, MembershipChangeStatus.SUBMITTED);
assert.equal(submitClaim.data.rejectionReason, null);
assert.equal(submitClaim.data.submittedAt.toISOString(), '2026-06-01T00:00:00.000Z');

/* ------------------------------------------------------------------ *
 * 5. Validasi field: divisi opsional, tanpa divisi fiktif
 * ------------------------------------------------------------------ */

const parsed = normalizeMembershipChangeFields({
  name: '  Sari Dewi  ',
  position: ' Staff ',
  studyProgram: ' Manajemen ',
  divisionId: '',
});
assert.deepEqual(parsed, {
  name: 'Sari Dewi',
  position: 'Staff',
  studyProgram: 'Manajemen',
  divisionId: null,
});
assert.equal(
  normalizeMembershipChangeFields({ name: 'x', divisionId: null }).divisionId,
  null,
);
// Divisi tidak pernah dibuat-buat untuk anggota tanpa divisi.
assert.equal(
  normalizeMembershipChangeFields({ name: 'x', divisionId: '   ' }).divisionId,
  null,
);

// Draft boleh tidak lengkap.
assert.doesNotThrow(() =>
  normalizeMembershipChangeFields({ name: '', position: '', studyProgram: '' }),
);
// Pengajuan tidak.
assert.throws(
  () => assertSubmittableFields({ name: '', position: 'A', studyProgram: 'B' }),
  /Lengkapi nama/,
);
assert.doesNotThrow(() =>
  assertSubmittableFields({ name: 'A', position: 'B', studyProgram: 'C' }),
);

// Tipe salah & panjang berlebih ditolak dengan detail field.
assert.throws(() => normalizeMembershipChangeFields({ name: 42 }), /tidak valid/);
assert.throws(
  () => normalizeMembershipChangeFields({ name: 'x'.repeat(5000) }),
  /tidak valid/,
);
assert.throws(
  () => normalizeMembershipChangeFields({ divisionId: 7 as unknown as string }),
  /tidak valid/,
);

/* ------------------------------------------------------------------ *
 * 6. Alasan, versi, dan kunci permintaan
 * ------------------------------------------------------------------ */

assert.equal(
  normalizeChangeReason('  Perlu koreksi  ', 'rejectionReason'),
  'Perlu koreksi',
);
assert.throws(() => normalizeChangeReason('   ', 'rejectionReason'), /wajib diisi/);
assert.throws(
  () => normalizeChangeReason('x'.repeat(2001), 'cancellationReason'),
  /terlalu panjang/,
);

assert.equal(normalizeExpectedEditVersion(undefined), undefined);
assert.equal(normalizeExpectedEditVersion(''), undefined);
assert.equal(normalizeExpectedEditVersion('4'), 4);
assert.equal(normalizeExpectedEditVersion(0), 0);
assert.throws(() => normalizeExpectedEditVersion(-1), /tidak valid/);
assert.throws(() => normalizeExpectedEditVersion('abc'), /tidak valid/);

const operationId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
assert.equal(normalizeRequestKey(operationId), operationId);
assert.equal(normalizeRequestKey(''), null);
assert.equal(normalizeRequestKey(undefined), null);
assert.throws(() => normalizeRequestKey('not-a-uuid'), /tidak valid/);
assert.throws(() => normalizeRequestKey(12 as unknown as string), /tidak valid/);

// Kunci mengikat pelaku: akun lain tidak dapat memakai ulang kunci yang sama.
assert.equal(
  buildRequestKey('account-1', operationId),
  `account-1:${operationId}`,
);
assert.notEqual(
  buildRequestKey('account-1', operationId),
  buildRequestKey('account-2', operationId),
);

/* ------------------------------------------------------------------ *
 * 7. Komposisi direktori prospektif
 * ------------------------------------------------------------------ */

const divisionNames = new Map([
  ['division-1', 'Media Komunikasi'],
  ['division-2', 'Pendidikan'],
]);

const published = {
  id: 'membership-1',
  name: 'Andi Pratama',
  position: 'Staff',
  studyProgram: 'TI',
  divisionId: 'division-1',
  membershipStatus: MembershipStatus.ACTIVE,
  publicationStatus: PublicationStatus.PUBLISHED,
};
const draftsOnly = {
  id: 'membership-2',
  name: 'Belum Terbit',
  position: 'Staff',
  studyProgram: 'SI',
  divisionId: null,
  membershipStatus: MembershipStatus.ACTIVE,
  publicationStatus: PublicationStatus.DRAFT,
};
const archived = {
  id: 'membership-3',
  name: 'Arsip',
  position: 'Staff',
  studyProgram: 'SI',
  divisionId: null,
  membershipStatus: MembershipStatus.ACTIVE,
  publicationStatus: PublicationStatus.ARCHIVED,
};

const composed = composeProspectiveDirectory({
  live: [published, draftsOnly, archived],
  changes: [],
  divisionNames,
});
assert.deepEqual(
  composed.eligibleRows.map((row) => row.membershipId),
  ['membership-1'],
  'hanya baris ACTIVE + PUBLISHED yang layak publik',
);
assert.equal(composed.eligibleRows[0].divisionName, 'Media Komunikasi');
assert.equal(composed.notEligibleCount, 2);
/*
 * Baris yang tidak layak publik tetap DILAPORKAN, bukan dibuang: pratinjau
 * harus dapat menjelaskan mengapa baris yang terlihat di CMS tidak muncul di
 * direktori. Yang belum terbit dan yang sudah diarsipkan dibedakan lewat
 * `proposed`.
 */
assert.deepEqual(
  composed.pendingRows.map((row) => row.membershipId).sort(),
  ['membership-2', 'membership-3'],
);
assert.equal(
  composed.pendingRows.every((row) => row.proposed === false),
  true,
  'baris lama tanpa usulan tidak pernah ditandai sebagai usulan',
);

// Overlay usulan mengubah tampilan TANPA menyentuh baris live.
const overlaid = composeProspectiveDirectory({
  live: [published],
  changes: [
    {
      changeId: 'change-1',
      membershipId: 'membership-1',
      name: 'Andi Pratama, S.Kom.',
      position: 'Kepala Divisi',
      studyProgram: 'Teknik Informatika',
      divisionId: 'division-2',
    },
  ],
  divisionNames,
});
assert.equal(overlaid.eligibleRows.length, 1);
assert.equal(overlaid.eligibleRows[0].name, 'Andi Pratama, S.Kom.');
assert.equal(overlaid.eligibleRows[0].divisionName, 'Pendidikan');
assert.equal(overlaid.eligibleRows[0].proposed, true);
assert.equal(overlaid.eligibleRows[0].live, true);
assert.deepEqual(overlaid.appliedChangeIds, ['change-1']);

// Usulan CREATE (entri baru yang belum terbit) muncul sebagai calon baris,
// tetapi TIDAK dihitung layak publik sebelum diterbitkan.
const created = composeProspectiveDirectory({
  live: [],
  changes: [
    {
      changeId: 'change-9',
      membershipId: 'membership-9',
      name: 'Anggota Baru',
      position: 'Staff',
      studyProgram: 'Ekonomi',
      divisionId: null,
    },
  ],
  divisionNames,
});
assert.equal(created.eligibleRows.length, 0);
assert.equal(created.pendingRows.length, 1);
assert.equal(created.pendingRows[0].membershipId, 'membership-9');

// Anggota tanpa divisi tetap tampil, tanpa divisi fiktif.
const noDivision = composeProspectiveDirectory({
  live: [{ ...published, id: 'membership-4', divisionId: null }],
  changes: [],
  divisionNames,
});
assert.equal(noDivision.eligibleRows.length, 1);
/*
 * Placeholder `'-'` sama dengan proyeksi publik (`public-membership`), supaya
 * pratinjau tidak menjanjikan tampilan yang berbeda dari halaman publik.
 */
assert.equal(noDivision.eligibleRows[0].divisionName, '-');

// Dua orang bernama sama tetap DUA baris: nama bukan identitas.
const sameName = composeProspectiveDirectory({
  live: [
    { ...published, id: 'membership-a', name: 'Sama' },
    { ...published, id: 'membership-b', name: 'Sama' },
  ],
  changes: [],
  divisionNames,
});
assert.equal(sameName.eligibleRows.length, 2);

// Urutan deterministik: nama lalu ID.
assert.deepEqual(
  sameName.eligibleRows.map((row) => row.membershipId),
  ['membership-a', 'membership-b'],
);

/* ------------------------------------------------------------------ *
 * 8. Diff sebelum/sesudah
 * ------------------------------------------------------------------ */

const diff = buildMembershipChangeDiff({
  baseline: snapshot,
  proposed: {
    name: 'Andi Pratama',
    position: 'Kepala Divisi',
    studyProgram: 'Teknik Informatika',
    divisionId: 'division-2',
  },
  baselineDivisionName: 'Media Komunikasi',
  proposedDivisionName: 'Pendidikan',
});
const changedFields = diff.filter((row) => row.changed).map((row) => row.field);
assert.deepEqual(changedFields.sort(), ['division', 'position']);
const divisionRow = diff.find((row) => row.field === 'division')!;
assert.equal(divisionRow.before, 'Media Komunikasi');
assert.equal(divisionRow.after, 'Pendidikan');

// Tanpa divisi ditampilkan sebagai label yang jelas, bukan divisi palsu.
const noDivisionDiff = buildMembershipChangeDiff({
  baseline: snapshot,
  proposed: {
    name: 'Andi Pratama',
    position: 'Staff Divisi',
    studyProgram: 'Teknik Informatika',
    divisionId: null,
  },
  baselineDivisionName: null,
  proposedDivisionName: null,
});
const noDivisionRow = noDivisionDiff.find((row) => row.field === 'division')!;
assert.equal(noDivisionRow.before, 'Tanpa divisi');
assert.equal(noDivisionRow.after, 'Tanpa divisi');
assert.equal(noDivisionRow.changed, false);

/* ------------------------------------------------------------------ *
 * 9. Kelayakan prospektif & label status
 * ------------------------------------------------------------------ */

assert.equal(
  isProspectiveChange({
    status: MembershipChangeStatus.SUBMITTED,
    cancelledAt: null,
    supersededAt: null,
  }),
  true,
);
assert.equal(
  isProspectiveChange({
    status: MembershipChangeStatus.CANCELLED,
    cancelledAt: new Date(),
    supersededAt: null,
  }),
  false,
);
assert.equal(
  isProspectiveChange({
    status: MembershipChangeStatus.REJECTED,
    cancelledAt: null,
    supersededAt: new Date(),
  }),
  false,
  'usulan yang sudah digantikan tidak ikut di-overlay',
);

assert.equal(changeStatusLabel(MembershipChangeStatus.DRAFT), 'Draft');
assert.equal(changeStatusLabel(MembershipChangeStatus.SUBMITTED), 'Menunggu persetujuan');
assert.equal(changeStatusLabel(MembershipChangeStatus.APPROVED), 'Diterbitkan');
assert.equal(changeStatusLabel(MembershipChangeStatus.REJECTED), 'Ditolak');
assert.equal(changeStatusLabel(MembershipChangeStatus.CANCELLED), 'Dibatalkan');

assert.equal(MembershipChangeKind.CREATE, 'CREATE');
assert.notEqual(MembershipChangeKind.CREATE, MembershipChangeKind.UPDATE);

console.log('membership-change-domain: ok');
