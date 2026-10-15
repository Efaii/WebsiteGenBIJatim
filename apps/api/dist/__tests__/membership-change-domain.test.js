"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const membership_change_1 = require("../domain/membership-change");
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
const live = (overrides = {}) => ({
    id: 'membership-1',
    commissariatId: 'kom-1',
    periodId: 'period-1',
    divisionId: 'division-1',
    name: 'Andi Pratama',
    position: 'Staff Divisi',
    studyProgram: 'Teknik Informatika',
    publicationStatus: client_1.PublicationStatus.PUBLISHED,
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    contentVersion: 3,
    updatedAt: new Date('2026-03-01T00:00:00.000Z'),
    ...overrides,
});
/* ------------------------------------------------------------------ *
 * 1. Baseline: bentuk, parsing, dan deteksi usang
 * ------------------------------------------------------------------ */
const snapshot = (0, membership_change_1.buildMembershipBaselineSnapshot)(live());
strict_1.default.equal(snapshot.schemaVersion, 1);
strict_1.default.equal(snapshot.membershipId, 'membership-1');
strict_1.default.equal(snapshot.contentVersion, 3);
strict_1.default.equal(snapshot.updatedAt, '2026-03-01T00:00:00.000Z');
strict_1.default.deepEqual((0, membership_change_1.parseMembershipBaselineSnapshot)(snapshot), snapshot);
// Snapshot rusak/asing tidak pernah dipercaya begitu saja.
strict_1.default.equal((0, membership_change_1.parseMembershipBaselineSnapshot)(null), null);
strict_1.default.equal((0, membership_change_1.parseMembershipBaselineSnapshot)({ name: 'x' }), null);
strict_1.default.equal((0, membership_change_1.parseMembershipBaselineSnapshot)('not-an-object'), null);
const changeAt = (overrides = {}) => ({
    membershipId: 'membership-1',
    baselineContentVersion: 3,
    baselineSnapshot: snapshot,
    ...overrides,
});
// Usulan yang sehat TIDAK pernah dianggap usang, walaupun updatedAt bergerak.
strict_1.default.equal((0, membership_change_1.detectBaselineDrift)({
    change: changeAt(),
    current: live({ updatedAt: new Date('2026-09-09T00:00:00.000Z') }),
}).stale, false, 'menyimpan draft menaikkan updatedAt dan tidak boleh menandai usulan usang');
// Versi konten naik (penulis live lain sudah menerbitkan) => usang.
const versionDrift = (0, membership_change_1.detectBaselineDrift)({
    change: changeAt(),
    current: live({ contentVersion: 4 }),
});
strict_1.default.equal(versionDrift.stale, true);
strict_1.default.ok(versionDrift.reasons.includes('CONTENT_VERSION_CHANGED'));
// Penulis legacy yang tidak menaikkan versi tetap tertangkap lewat snapshot.
const fieldDrift = (0, membership_change_1.detectBaselineDrift)({
    change: changeAt(),
    current: live({ name: 'Nama Lain' }),
});
strict_1.default.equal(fieldDrift.stale, true);
strict_1.default.ok(fieldDrift.reasons.includes('SNAPSHOT_FIELDS_CHANGED'));
const statusDrift = (0, membership_change_1.detectBaselineDrift)({
    change: changeAt(),
    current: live({ membershipStatus: client_1.MembershipStatus.INACTIVE }),
});
strict_1.default.equal(statusDrift.stale, true);
// Usulan yang tidak boleh berpindah scope, walau versinya kebetulan sama.
const scopeDrift = (0, membership_change_1.detectBaselineDrift)({
    change: changeAt(),
    current: live({ periodId: 'period-2' }),
});
strict_1.default.equal(scopeDrift.stale, true);
strict_1.default.ok(scopeDrift.reasons.includes('SNAPSHOT_SCOPE_CHANGED'));
/* ------------------------------------------------------------------ *
 * 2. Klaim: satu usulan aktif, tanpa penerbitan ganda
 * ------------------------------------------------------------------ */
strict_1.default.equal((0, membership_change_1.buildActiveMembershipKey)('membership-1'), 'membership-1');
strict_1.default.deepEqual([...membership_change_1.ACTIVE_CHANGE_STATUSES], ['DRAFT', 'SUBMITTED', 'REJECTED']);
strict_1.default.equal((0, membership_change_1.isActiveChangeStatus)(client_1.MembershipChangeStatus.REJECTED), true);
strict_1.default.equal((0, membership_change_1.isActiveChangeStatus)(client_1.MembershipChangeStatus.APPROVED), false);
strict_1.default.equal((0, membership_change_1.isActiveChangeStatus)(client_1.MembershipChangeStatus.CANCELLED), false);
const matches = (row, where) => row.id === where.id &&
    (where.status === undefined || row.status === where.status) &&
    (where.editVersion === undefined || row.editVersion === where.editVersion);
const applyDecision = (row, claim) => {
    if (!matches(row, claim.where))
        return { count: 0 };
    row.status = claim.data.status;
    if ('rejectionReason' in claim.data)
        row.rejectionReason = claim.data.rejectionReason ?? null;
    if ('reviewedAt' in claim.data)
        row.reviewedAt = claim.data.reviewedAt ?? null;
    if ('appliedAt' in claim.data)
        row.appliedAt = claim.data.appliedAt ?? null;
    if ('cancelledAt' in claim.data)
        row.cancelledAt = claim.data.cancelledAt ?? null;
    if ('activeMembershipKey' in claim.data)
        row.activeMembershipKey = claim.data.activeMembershipKey ?? null;
    return { count: 1 };
};
const submittedRow = () => ({
    id: 'change-1',
    status: client_1.MembershipChangeStatus.SUBMITTED,
    editVersion: 5,
    activeMembershipKey: 'membership-1',
    rejectionReason: null,
    reviewedAt: null,
    appliedAt: null,
    cancelledAt: null,
    cancellationReason: null,
    submissionVersion: 1,
});
const approveClaim = (0, membership_change_1.buildMembershipChangeDecisionClaim)({
    changeId: 'change-1',
    expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
    nextStatus: client_1.MembershipChangeStatus.APPROVED,
    expectedEditVersion: 5,
    reviewerAccountId: 'admin-1',
});
// Dua admin menyetujui bersamaan: hanya satu yang menang.
const race = submittedRow();
strict_1.default.equal(applyDecision(race, approveClaim).count, 1);
strict_1.default.equal(race.status, client_1.MembershipChangeStatus.APPROVED);
strict_1.default.equal(race.appliedAt instanceof Date, true);
strict_1.default.equal(race.activeMembershipKey, null, 'usulan terminal melepas klaim supaya Membership dapat diusulkan lagi');
strict_1.default.equal(applyDecision(race, approveClaim).count, 0, 'klik kedua tidak boleh menerbitkan dua kali');
strict_1.default.equal(race.status, client_1.MembershipChangeStatus.APPROVED);
// Versi yang tertinggal (tab lama) juga ditolak.
const stale = submittedRow();
strict_1.default.equal(applyDecision(stale, (0, membership_change_1.buildMembershipChangeDecisionClaim)({
    changeId: 'change-1',
    expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
    nextStatus: client_1.MembershipChangeStatus.APPROVED,
    expectedEditVersion: 4,
})).count, 0);
strict_1.default.equal(stale.status, client_1.MembershipChangeStatus.SUBMITTED);
// Reject menang sekali, mempertahankan catatan, dan tidak melepas klaim
// (pengaju masih dapat memperbaiki usulan yang sama).
const rejected = submittedRow();
const rejectClaim = (0, membership_change_1.buildMembershipChangeDecisionClaim)({
    changeId: 'change-1',
    expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
    nextStatus: client_1.MembershipChangeStatus.REJECTED,
    expectedEditVersion: 5,
    rejectionReason: 'Prodi salah tulis.',
});
strict_1.default.equal(applyDecision(rejected, rejectClaim).count, 1);
strict_1.default.equal(rejected.status, client_1.MembershipChangeStatus.REJECTED);
strict_1.default.equal(rejected.rejectionReason, 'Prodi salah tulis.');
strict_1.default.equal(rejected.activeMembershipKey, 'membership-1', 'usulan yang ditolak tetap memegang klaim sampai diperbaiki atau dibatalkan');
strict_1.default.equal(applyDecision(rejected, approveClaim).count, 0);
strict_1.default.equal(rejected.status, client_1.MembershipChangeStatus.REJECTED, 'penolakan tidak dapat dibatalkan menjadi penerbitan');
// Setelah ditolak, approve tidak mungkin lagi (status sudah bukan SUBMITTED).
// Pembatalan melepas klaim dan mengubah baris live tidak tersentuh.
const cancelable = submittedRow();
const cancelClaim = (0, membership_change_1.buildMembershipChangeCancelClaim)({
    changeId: 'change-1',
    expectedStatus: client_1.MembershipChangeStatus.SUBMITTED,
    reason: 'Tidak dilanjutkan.',
});
const cancelMatches = matches(cancelable, cancelClaim.where);
strict_1.default.equal(cancelMatches, true);
cancelable.status = cancelClaim.data.status;
if ('cancellationReason' in cancelClaim.data)
    cancelable.cancellationReason = cancelClaim.data.cancellationReason ?? null;
cancelable.activeMembershipKey = cancelClaim.data.activeMembershipKey;
strict_1.default.equal(cancelable.status, client_1.MembershipChangeStatus.CANCELLED);
strict_1.default.equal(cancelable.activeMembershipKey, null);
// Pemulihan `REJECTED` -> `DRAFT` memakai CAS versi dan ikut menulis field.
const reopenRow = submittedRow();
reopenRow.status = client_1.MembershipChangeStatus.REJECTED;
reopenRow.editVersion = 7;
reopenRow.rejectionReason = 'Prodi salah tulis.';
const reopenClaim = (0, membership_change_1.buildMembershipChangeReopenClaim)({
    changeId: 'change-1',
    expectedEditVersion: 7,
    fields: {
        name: 'Andi Pratama',
        position: 'Staff Divisi',
        studyProgram: 'Teknik Informatika',
        divisionId: 'division-1',
    },
});
strict_1.default.equal(matches(reopenRow, reopenClaim.where), true);
strict_1.default.equal(reopenClaim.data.status, client_1.MembershipChangeStatus.DRAFT);
strict_1.default.equal(reopenClaim.data.rejectionReason, null, 'catatan penolakan dibersihkan setelah dipulihkan (sudah tercatat di audit)');
strict_1.default.equal(reopenClaim.data.editVersion.increment, 1);
strict_1.default.equal(reopenClaim.data.divisionId, 'division-1');
strict_1.default.equal(matches(reopenRow, { ...reopenClaim.where, editVersion: 6 }), false, 'tab lama tidak dapat memulihkan usulan yang sudah bergerak');
// Hanya usulan yang benar-benar ditolak yang dapat dipulihkan.
strict_1.default.equal(matches({ ...reopenRow, status: client_1.MembershipChangeStatus.DRAFT }, reopenClaim.where), false);
/* ------------------------------------------------------------------ *
 * 3. CAS promosi baris live
 * ------------------------------------------------------------------ */
const promotionClaim = (0, membership_change_1.buildMembershipPromotionClaim)({
    membershipId: 'membership-1',
    expectedContentVersion: 3,
    fields: {
        name: 'Andi Pratama',
        position: 'Kepala Divisi',
        studyProgram: 'Teknik Informatika',
        divisionId: 'division-2',
    },
});
strict_1.default.deepEqual(promotionClaim.where, {
    id: 'membership-1',
    contentVersion: 3,
});
strict_1.default.equal(promotionClaim.data.publicationStatus, client_1.PublicationStatus.PUBLISHED);
strict_1.default.equal(promotionClaim.data.contentVersion.increment, 1);
strict_1.default.equal(promotionClaim.data.rejectionReason, null, 'penerbitan membersihkan catatan penolakan lama');
// Jika versi bergerak, klaim gagal => seluruh transaksi digulung.
const matchesPromotion = (row, claim) => row.id === claim.where.id && row.contentVersion === claim.where.contentVersion;
strict_1.default.equal(matchesPromotion({ id: 'membership-1', contentVersion: 3 }, promotionClaim), true);
strict_1.default.equal(matchesPromotion({ id: 'membership-1', contentVersion: 4 }, promotionClaim), false);
/* ------------------------------------------------------------------ *
 * 4. Simpan draft & pengajuan
 * ------------------------------------------------------------------ */
const saveClaim = (0, membership_change_1.buildMembershipChangeSaveClaim)({
    changeId: 'change-1',
    expectedEditVersion: 5,
    fields: {
        name: 'Andi',
        position: 'Staff',
        studyProgram: 'TI',
        divisionId: null,
    },
    expectedStatus: client_1.MembershipChangeStatus.DRAFT,
});
strict_1.default.deepEqual(saveClaim.where, {
    id: 'change-1',
    editVersion: 5,
    status: client_1.MembershipChangeStatus.DRAFT,
});
strict_1.default.equal(saveClaim.data.editVersion.increment, 1);
const submitClaim = (0, membership_change_1.buildMembershipChangeSubmitClaim)({
    changeId: 'change-1',
    expectedEditVersion: 6,
    now: new Date('2026-06-01T00:00:00.000Z'),
});
strict_1.default.deepEqual(submitClaim.where, {
    id: 'change-1',
    status: client_1.MembershipChangeStatus.DRAFT,
    editVersion: 6,
});
strict_1.default.equal(submitClaim.data.status, client_1.MembershipChangeStatus.SUBMITTED);
strict_1.default.equal(submitClaim.data.rejectionReason, null);
strict_1.default.equal(submitClaim.data.submittedAt.toISOString(), '2026-06-01T00:00:00.000Z');
/* ------------------------------------------------------------------ *
 * 5. Validasi field: divisi opsional, tanpa divisi fiktif
 * ------------------------------------------------------------------ */
const parsed = (0, membership_change_1.normalizeMembershipChangeFields)({
    name: '  Sari Dewi  ',
    position: ' Staff ',
    studyProgram: ' Manajemen ',
    divisionId: '',
});
strict_1.default.deepEqual(parsed, {
    name: 'Sari Dewi',
    position: 'Staff',
    studyProgram: 'Manajemen',
    divisionId: null,
});
strict_1.default.equal((0, membership_change_1.normalizeMembershipChangeFields)({ name: 'x', divisionId: null }).divisionId, null);
// Divisi tidak pernah dibuat-buat untuk anggota tanpa divisi.
strict_1.default.equal((0, membership_change_1.normalizeMembershipChangeFields)({ name: 'x', divisionId: '   ' }).divisionId, null);
// Draft boleh tidak lengkap.
strict_1.default.doesNotThrow(() => (0, membership_change_1.normalizeMembershipChangeFields)({ name: '', position: '', studyProgram: '' }));
// Pengajuan tidak.
strict_1.default.throws(() => (0, membership_change_1.assertSubmittableFields)({ name: '', position: 'A', studyProgram: 'B' }), /Lengkapi nama/);
strict_1.default.doesNotThrow(() => (0, membership_change_1.assertSubmittableFields)({ name: 'A', position: 'B', studyProgram: 'C' }));
// Tipe salah & panjang berlebih ditolak dengan detail field.
strict_1.default.throws(() => (0, membership_change_1.normalizeMembershipChangeFields)({ name: 42 }), /tidak valid/);
strict_1.default.throws(() => (0, membership_change_1.normalizeMembershipChangeFields)({ name: 'x'.repeat(5000) }), /tidak valid/);
strict_1.default.throws(() => (0, membership_change_1.normalizeMembershipChangeFields)({ divisionId: 7 }), /tidak valid/);
/* ------------------------------------------------------------------ *
 * 6. Alasan, versi, dan kunci permintaan
 * ------------------------------------------------------------------ */
strict_1.default.equal((0, membership_change_1.normalizeChangeReason)('  Perlu koreksi  ', 'rejectionReason'), 'Perlu koreksi');
strict_1.default.throws(() => (0, membership_change_1.normalizeChangeReason)('   ', 'rejectionReason'), /wajib diisi/);
strict_1.default.throws(() => (0, membership_change_1.normalizeChangeReason)('x'.repeat(2001), 'cancellationReason'), /terlalu panjang/);
strict_1.default.equal((0, membership_change_1.normalizeExpectedEditVersion)(undefined), undefined);
strict_1.default.equal((0, membership_change_1.normalizeExpectedEditVersion)(''), undefined);
strict_1.default.equal((0, membership_change_1.normalizeExpectedEditVersion)('4'), 4);
strict_1.default.equal((0, membership_change_1.normalizeExpectedEditVersion)(0), 0);
strict_1.default.throws(() => (0, membership_change_1.normalizeExpectedEditVersion)(-1), /tidak valid/);
strict_1.default.throws(() => (0, membership_change_1.normalizeExpectedEditVersion)('abc'), /tidak valid/);
const operationId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
strict_1.default.equal((0, membership_change_1.normalizeRequestKey)(operationId), operationId);
strict_1.default.equal((0, membership_change_1.normalizeRequestKey)(''), null);
strict_1.default.equal((0, membership_change_1.normalizeRequestKey)(undefined), null);
strict_1.default.throws(() => (0, membership_change_1.normalizeRequestKey)('not-a-uuid'), /tidak valid/);
strict_1.default.throws(() => (0, membership_change_1.normalizeRequestKey)(12), /tidak valid/);
// Kunci mengikat pelaku: akun lain tidak dapat memakai ulang kunci yang sama.
strict_1.default.equal((0, membership_change_1.buildRequestKey)('account-1', operationId), `account-1:${operationId}`);
strict_1.default.notEqual((0, membership_change_1.buildRequestKey)('account-1', operationId), (0, membership_change_1.buildRequestKey)('account-2', operationId));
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
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    publicationStatus: client_1.PublicationStatus.PUBLISHED,
};
const draftsOnly = {
    id: 'membership-2',
    name: 'Belum Terbit',
    position: 'Staff',
    studyProgram: 'SI',
    divisionId: null,
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    publicationStatus: client_1.PublicationStatus.DRAFT,
};
const archived = {
    id: 'membership-3',
    name: 'Arsip',
    position: 'Staff',
    studyProgram: 'SI',
    divisionId: null,
    membershipStatus: client_1.MembershipStatus.ACTIVE,
    publicationStatus: client_1.PublicationStatus.ARCHIVED,
};
const composed = (0, membership_change_1.composeProspectiveDirectory)({
    live: [published, draftsOnly, archived],
    changes: [],
    divisionNames,
});
strict_1.default.deepEqual(composed.eligibleRows.map((row) => row.membershipId), ['membership-1'], 'hanya baris ACTIVE + PUBLISHED yang layak publik');
strict_1.default.equal(composed.eligibleRows[0].divisionName, 'Media Komunikasi');
strict_1.default.equal(composed.notEligibleCount, 2);
/*
 * Baris yang tidak layak publik tetap DILAPORKAN, bukan dibuang: pratinjau
 * harus dapat menjelaskan mengapa baris yang terlihat di CMS tidak muncul di
 * direktori. Yang belum terbit dan yang sudah diarsipkan dibedakan lewat
 * `proposed`.
 */
strict_1.default.deepEqual(composed.pendingRows.map((row) => row.membershipId).sort(), ['membership-2', 'membership-3']);
strict_1.default.equal(composed.pendingRows.every((row) => row.proposed === false), true, 'baris lama tanpa usulan tidak pernah ditandai sebagai usulan');
// Overlay usulan mengubah tampilan TANPA menyentuh baris live.
const overlaid = (0, membership_change_1.composeProspectiveDirectory)({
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
strict_1.default.equal(overlaid.eligibleRows.length, 1);
strict_1.default.equal(overlaid.eligibleRows[0].name, 'Andi Pratama, S.Kom.');
strict_1.default.equal(overlaid.eligibleRows[0].divisionName, 'Pendidikan');
strict_1.default.equal(overlaid.eligibleRows[0].proposed, true);
strict_1.default.equal(overlaid.eligibleRows[0].live, true);
strict_1.default.deepEqual(overlaid.appliedChangeIds, ['change-1']);
// Usulan CREATE (entri baru yang belum terbit) muncul sebagai calon baris,
// tetapi TIDAK dihitung layak publik sebelum diterbitkan.
const created = (0, membership_change_1.composeProspectiveDirectory)({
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
strict_1.default.equal(created.eligibleRows.length, 0);
strict_1.default.equal(created.pendingRows.length, 1);
strict_1.default.equal(created.pendingRows[0].membershipId, 'membership-9');
// Anggota tanpa divisi tetap tampil, tanpa divisi fiktif.
const noDivision = (0, membership_change_1.composeProspectiveDirectory)({
    live: [{ ...published, id: 'membership-4', divisionId: null }],
    changes: [],
    divisionNames,
});
strict_1.default.equal(noDivision.eligibleRows.length, 1);
/*
 * Placeholder `'-'` sama dengan proyeksi publik (`public-membership`), supaya
 * pratinjau tidak menjanjikan tampilan yang berbeda dari halaman publik.
 */
strict_1.default.equal(noDivision.eligibleRows[0].divisionName, '-');
// Dua orang bernama sama tetap DUA baris: nama bukan identitas.
const sameName = (0, membership_change_1.composeProspectiveDirectory)({
    live: [
        { ...published, id: 'membership-a', name: 'Sama' },
        { ...published, id: 'membership-b', name: 'Sama' },
    ],
    changes: [],
    divisionNames,
});
strict_1.default.equal(sameName.eligibleRows.length, 2);
// Urutan deterministik: nama lalu ID.
strict_1.default.deepEqual(sameName.eligibleRows.map((row) => row.membershipId), ['membership-a', 'membership-b']);
/* ------------------------------------------------------------------ *
 * 8. Diff sebelum/sesudah
 * ------------------------------------------------------------------ */
const diff = (0, membership_change_1.buildMembershipChangeDiff)({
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
strict_1.default.deepEqual(changedFields.sort(), ['division', 'position']);
const divisionRow = diff.find((row) => row.field === 'division');
strict_1.default.equal(divisionRow.before, 'Media Komunikasi');
strict_1.default.equal(divisionRow.after, 'Pendidikan');
// Tanpa divisi ditampilkan sebagai label yang jelas, bukan divisi palsu.
const noDivisionDiff = (0, membership_change_1.buildMembershipChangeDiff)({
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
const noDivisionRow = noDivisionDiff.find((row) => row.field === 'division');
strict_1.default.equal(noDivisionRow.before, 'Tanpa divisi');
strict_1.default.equal(noDivisionRow.after, 'Tanpa divisi');
strict_1.default.equal(noDivisionRow.changed, false);
/* ------------------------------------------------------------------ *
 * 9. Kelayakan prospektif & label status
 * ------------------------------------------------------------------ */
strict_1.default.equal((0, membership_change_1.isProspectiveChange)({
    status: client_1.MembershipChangeStatus.SUBMITTED,
    cancelledAt: null,
    supersededAt: null,
}), true);
strict_1.default.equal((0, membership_change_1.isProspectiveChange)({
    status: client_1.MembershipChangeStatus.CANCELLED,
    cancelledAt: new Date(),
    supersededAt: null,
}), false);
strict_1.default.equal((0, membership_change_1.isProspectiveChange)({
    status: client_1.MembershipChangeStatus.REJECTED,
    cancelledAt: null,
    supersededAt: new Date(),
}), false, 'usulan yang sudah digantikan tidak ikut di-overlay');
strict_1.default.equal((0, membership_change_1.changeStatusLabel)(client_1.MembershipChangeStatus.DRAFT), 'Draft');
strict_1.default.equal((0, membership_change_1.changeStatusLabel)(client_1.MembershipChangeStatus.SUBMITTED), 'Menunggu persetujuan');
strict_1.default.equal((0, membership_change_1.changeStatusLabel)(client_1.MembershipChangeStatus.APPROVED), 'Diterbitkan');
strict_1.default.equal((0, membership_change_1.changeStatusLabel)(client_1.MembershipChangeStatus.REJECTED), 'Ditolak');
strict_1.default.equal((0, membership_change_1.changeStatusLabel)(client_1.MembershipChangeStatus.CANCELLED), 'Dibatalkan');
strict_1.default.equal(client_1.MembershipChangeKind.CREATE, 'CREATE');
strict_1.default.notEqual(client_1.MembershipChangeKind.CREATE, client_1.MembershipChangeKind.UPDATE);
console.log('membership-change-domain: ok');
