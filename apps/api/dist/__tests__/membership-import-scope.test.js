"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const membership_import_service_1 = require("../services/membership-import.service");
/* --------------------------------------------------------------------------
 * Periode difilter per komisariat
 * ------------------------------------------------------------------------ */
const periods = [
    { id: 'p-its-2526', label: '2025/2026', commissariatId: 'com-its', commissariatName: 'ITS' },
    { id: 'p-its-2627', label: '2026/2027', commissariatId: 'com-its', commissariatName: 'ITS' },
    { id: 'p-pens-2526', label: '2025/2026', commissariatId: 'com-pens', commissariatName: 'PENS' },
];
strict_1.default.deepEqual((0, membership_import_service_1.filterPeriodsByCommissariat)(periods, 'com-its').map((period) => period.label), ['2025/2026', '2026/2027']);
strict_1.default.deepEqual((0, membership_import_service_1.filterPeriodsByCommissariat)(periods, 'com-pens').map((period) => period.label), ['2025/2026']);
strict_1.default.deepEqual((0, membership_import_service_1.filterPeriodsByCommissariat)(periods, 'com-none'), []);
// Tanpa komisariat terpilih tidak ada periode yang bocor ke UI.
strict_1.default.deepEqual((0, membership_import_service_1.filterPeriodsByCommissariat)(periods, ''), []);
// Opsi komisariat diturunkan dari Periode nyata: 2026/2027 yang ada ikut
// terlihat, komisariat tanpa Periode tidak pernah muncul.
const commissariats = (0, membership_import_service_1.commissariatOptionsFromPeriods)(periods);
strict_1.default.deepEqual(commissariats, [
    { id: 'com-its', name: 'ITS' },
    { id: 'com-pens', name: 'PENS' },
]);
strict_1.default.deepEqual((0, membership_import_service_1.commissariatOptionsFromPeriods)([]), []);
/* --------------------------------------------------------------------------
 * Scope lengkap
 * ------------------------------------------------------------------------ */
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: 'com-its', periodId: 'p-its-2526' }), true);
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: 'com-its', periodId: '' }), false);
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: '', periodId: 'p-its-2526' }), false);
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({}), false);
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)(null), false);
strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)(undefined), false);
/* --------------------------------------------------------------------------
 * Resolusi scope: ADMIN_GLOBAL mulai kosong, SEKRETARIS_UMUM terkunci
 * ------------------------------------------------------------------------ */
// Admin global tanpa pilihan scope: tidak ada auto-select.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, {}, periods), {
    ok: false,
    reason: 'INCOMPLETE_SCOPE',
});
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its' }, periods), { ok: false, reason: 'INCOMPLETE_SCOPE' });
// Admin global memilih scope nyata.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its', periodId: 'p-its-2627' }, periods), { ok: true, scope: { commissariatId: 'com-its', periodId: 'p-its-2627' } });
// Periode milik komisariat lain (scope silang) ditolak.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its', periodId: 'p-pens-2526' }, periods), { ok: false, reason: 'INVALID_SCOPE' });
// Periode yang tidak ada di sistem ditolak: tidak ada opsi palsu.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its', periodId: 'p-ghost' }, periods), { ok: false, reason: 'INVALID_SCOPE' });
// Sekretaris umum selalu dikunci ke penugasan akunnya.
const secretaryScope = { commissariatId: 'com-its', periodId: 'p-its-2526' };
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('SEKRETARIS_UMUM', secretaryScope, {}, periods), {
    ok: true,
    scope: secretaryScope,
});
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('SEKRETARIS_UMUM', secretaryScope, { commissariatId: 'com-pens', periodId: 'p-pens-2526' }, periods), { ok: false, reason: 'INVALID_SCOPE' });
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('SEKRETARIS_UMUM', secretaryScope, { commissariatId: 'com-its', periodId: 'p-its-2627' }, periods), { ok: false, reason: 'INVALID_SCOPE' });
// Meminta scope yang sama dengan penugasan tetap boleh.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('SEKRETARIS_UMUM', secretaryScope, secretaryScope, periods), { ok: true, scope: secretaryScope });
// Akun sekretaris tanpa penugasan lengkap tidak bisa memulai.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('SEKRETARIS_UMUM', null, {}, periods), {
    ok: false,
    reason: 'INCOMPLETE_SCOPE',
});
/* --------------------------------------------------------------------------
 * Penolakan scope akun lewat gerbang otorisasi yang sama dengan service
 * ------------------------------------------------------------------------ */
const secretarySession = {
    cmsAccount: {
        role: 'SEKRETARIS_UMUM',
        assignments: [{ commissariatId: 'com-its', periodId: 'p-its-2526' }],
    },
};
strict_1.default.doesNotThrow(() => (0, membership_import_service_1.assertImportScopeAccess)(secretarySession, {
    commissariatId: 'com-its',
    periodId: 'p-its-2526',
}));
strict_1.default.throws(() => (0, membership_import_service_1.assertImportScopeAccess)(secretarySession, {
    commissariatId: 'com-pens',
    periodId: 'p-pens-2526',
}), /outside the active CMS scope/i);
strict_1.default.throws(() => (0, membership_import_service_1.assertImportScopeAccess)(secretarySession, {
    commissariatId: 'com-its',
    periodId: 'p-its-2627',
}), /outside the active CMS scope/i);
const adminGlobalSession = {
    cmsAccount: { role: 'ADMIN_GLOBAL', assignments: [] },
};
strict_1.default.doesNotThrow(() => (0, membership_import_service_1.assertImportScopeAccess)(adminGlobalSession, {
    commissariatId: 'com-pens',
    periodId: 'p-pens-2526',
}));
/* --------------------------------------------------------------------------
 * Kompatibilitas pratinjau dengan scope aktif (invalidasi)
 * ------------------------------------------------------------------------ */
strict_1.default.equal((0, membership_import_service_1.isPreviewScopeCompatible)({ commissariatId: 'com-its', periodId: 'p-its-2526' }, { commissariatId: 'com-its', periodId: 'p-its-2526' }), true);
strict_1.default.equal((0, membership_import_service_1.isPreviewScopeCompatible)({ commissariatId: 'com-its', periodId: 'p-its-2526' }, { commissariatId: 'com-its', periodId: 'p-its-2627' }), false);
strict_1.default.equal((0, membership_import_service_1.isPreviewScopeCompatible)({ commissariatId: 'com-its', periodId: 'p-its-2526' }, { commissariatId: 'com-pens', periodId: 'p-its-2526' }), false);
strict_1.default.equal((0, membership_import_service_1.isPreviewScopeCompatible)({ commissariatId: 'com-its', periodId: 'p-its-2526' }, { commissariatId: 'com-its', periodId: '' }), false);
strict_1.default.equal((0, membership_import_service_1.isPreviewScopeCompatible)(null, { commissariatId: 'com-its', periodId: 'p-its-2526' }), false);
/* --------------------------------------------------------------------------
 * Klasifikasi baris dan blokir commit
 * ------------------------------------------------------------------------ */
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: [], hasMatch: false, unchanged: false }), 'NEW');
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: [], hasMatch: true, unchanged: true }), 'UNCHANGED');
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: [], hasMatch: true, unchanged: false }), 'UPDATED');
// Baris tidak berubah bukan kesalahan, jadi tidak boleh diblokir.
strict_1.default.equal(membership_import_service_1.BLOCKING_IMPORT_CLASSIFICATIONS.includes('UNCHANGED'), false);
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: ['UNMAPPED_DIVISION'], hasMatch: false, unchanged: false }), 'INVALID');
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: ['DUPLICATE_IN_FILE'], hasMatch: false, unchanged: false }), 'DUPLICATE_IN_FILE');
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({ errors: ['AMBIGUOUS_MATCH'], hasMatch: true, unchanged: true }), 'AMBIGUOUS_MATCH');
// Prioritas klasifikasi sama seperti service: duplikat > ambigu > invalid.
strict_1.default.equal((0, membership_import_service_1.classifyImportRow)({
    errors: ['AMBIGUOUS_MATCH', 'DUPLICATE_IN_FILE', 'INVALID_ROW'],
    hasMatch: false,
    unchanged: false,
}), 'DUPLICATE_IN_FILE');
strict_1.default.equal((0, membership_import_service_1.previewBlockingRowCount)({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), 0);
strict_1.default.equal((0, membership_import_service_1.previewBlockingRowCount)({ invalidCount: 1, ambiguousCount: 2, duplicateCount: 3 }), 6);
strict_1.default.equal((0, membership_import_service_1.hasBlockingImportRows)({ invalidCount: 0, ambiguousCount: 1, duplicateCount: 0 }), true);
// UNCHANGED tidak dihitung sebagai baris bermasalah.
strict_1.default.equal((0, membership_import_service_1.hasBlockingImportRows)({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), false);
// Cermin invariant commitMembershipPreview: satu baris bermasalah saja
// membuat seluruh batch tidak bisa disimpan (tidak ada partial commit).
const commitAllowed = (summary) => !(0, membership_import_service_1.hasBlockingImportRows)(summary);
strict_1.default.equal(commitAllowed({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), true);
strict_1.default.equal(commitAllowed({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 1 }), false);
strict_1.default.equal(commitAllowed({ invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 }), false);
strict_1.default.equal(commitAllowed({ invalidCount: 0, ambiguousCount: 1, duplicateCount: 0 }), false);
// Tiga kode dari acceptance criteria semuanya terdaftar sebagai penghalang.
strict_1.default.deepEqual([...membership_import_service_1.BLOCKING_IMPORT_CLASSIFICATIONS], [
    'INVALID',
    'AMBIGUOUS_MATCH',
    'DUPLICATE_IN_FILE',
]);
/* --------------------------------------------------------------------------
 * Penghalang tingkat baris: count yang tidak sinkron tidak meloloskan commit
 * ------------------------------------------------------------------------ */
strict_1.default.equal((0, membership_import_service_1.countBlockingClassificationRows)([]), 0);
strict_1.default.equal((0, membership_import_service_1.countBlockingClassificationRows)([
    { classification: 'NEW' },
    { classification: 'UPDATED' },
    { classification: 'UNCHANGED' },
]), 0);
strict_1.default.equal((0, membership_import_service_1.countBlockingClassificationRows)([
    { classification: 'NEW' },
    { classification: 'INVALID' },
]), 1);
strict_1.default.equal((0, membership_import_service_1.countBlockingClassificationRows)([
    { classification: 'AMBIGUOUS_MATCH' },
    { classification: 'DUPLICATE_IN_FILE' },
]), 2);
// Counter pratinjau bersih tetapi ada baris INVALID: tetap tidak boleh commit.
strict_1.default.equal((0, membership_import_service_1.previewHasBlockingRows)({
    invalidCount: 0,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [{ classification: 'NEW' }, { classification: 'INVALID' }],
}), true);
// Counter kotor dengan baris bersih (mis. baris sudah diperbaiki): tetap blokir.
strict_1.default.equal((0, membership_import_service_1.previewHasBlockingRows)({
    invalidCount: 2,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [{ classification: 'NEW' }],
}), true);
// Batch sepenuhnya bersih boleh commit; UNCHANGED tidak menghalangi.
strict_1.default.equal((0, membership_import_service_1.previewHasBlockingRows)({
    invalidCount: 0,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [
        { classification: 'NEW' },
        { classification: 'UPDATED' },
        { classification: 'UNCHANGED' },
    ],
}), false);
/* --------------------------------------------------------------------------
 * Kesiapan periode: periode tanpa Divisi tidak boleh dianggap siap impor
 * ------------------------------------------------------------------------ */
// Tanpa informasi jumlah Divisi (mis. pemanggil lama) dianggap siap.
strict_1.default.equal((0, membership_import_service_1.isImportPeriodReady)({ ...periods[0] }), true);
// Periode ber-Divisi siap; periode kosong tidak siap.
strict_1.default.equal((0, membership_import_service_1.isImportPeriodReady)({ ...periods[0], divisionCount: 7 }), true);
strict_1.default.equal((0, membership_import_service_1.isImportPeriodReady)({ ...periods[0], divisionCount: 0 }), false);
/*
 * resolveImportScope menolak periode belum siap dengan alasan tersendiri,
 * supaya UI bisa membedakannya dari scope tidak valid biasa.
 */
const periodsWithReadiness = [
    { ...periods[0], divisionCount: 7 },
    { ...periods[1], divisionCount: 0 },
];
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its', periodId: 'p-its-2627' }, periodsWithReadiness), { ok: false, reason: 'PERIOD_NOT_READY' });
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-its', periodId: 'p-its-2526' }, periodsWithReadiness), { ok: true, scope: { commissariatId: 'com-its', periodId: 'p-its-2526' } });
// Scope yang salah komisariat tetap INVALID_SCOPE, bukan PERIOD_NOT_READY.
strict_1.default.deepEqual((0, membership_import_service_1.resolveImportScope)('ADMIN_GLOBAL', null, { commissariatId: 'com-pens', periodId: 'p-its-2627' }, periodsWithReadiness), { ok: false, reason: 'INVALID_SCOPE' });
const claimMatches = (row, where) => row.id === where.id && row.status === where.status;
const applyClaim = (row, claim) => {
    if (!claimMatches(row, claim.where))
        return { count: 0 };
    row.status = claim.data.status;
    if (claim.data.finalReport !== undefined)
        row.finalReport = claim.data.finalReport;
    return { count: 1 };
};
// Approve: klaim pertama menang.
const approveClaim = (0, membership_import_service_1.buildImportTransitionClaim)({
    previewId: 'preview-1',
    expectedStatus: 'SUBMITTED',
    nextStatus: 'APPROVED',
});
strict_1.default.deepEqual(approveClaim.where, { id: 'preview-1', status: 'SUBMITTED' });
const batchRow = { id: 'preview-1', status: 'SUBMITTED', finalReport: null };
strict_1.default.deepEqual(applyClaim(batchRow, approveClaim), { count: 1 });
strict_1.default.equal(batchRow.status, 'APPROVED');
// Dua admin bersamaan: klaim kedua memakai status harapan lama → konflik.
strict_1.default.deepEqual(applyClaim(batchRow, approveClaim), { count: 0 });
strict_1.default.equal(batchRow.status, 'APPROVED');
// Reject menyimpan alasan pada finalReport.
const rejectClaim = (0, membership_import_service_1.buildImportTransitionClaim)({
    previewId: 'preview-2',
    expectedStatus: 'SUBMITTED',
    nextStatus: 'REJECTED',
    rejectionReason: 'Baris duplikat',
});
const rejectRow = { id: 'preview-2', status: 'SUBMITTED', finalReport: null };
strict_1.default.deepEqual(applyClaim(rejectRow, rejectClaim), { count: 1 });
strict_1.default.equal(rejectRow.status, 'REJECTED');
strict_1.default.deepEqual(rejectRow.finalReport, { rejectionReason: 'Baris duplikat' });
// Submit hanya sah dari COMMITTED, dan transisi non-REJECTED tidak menimpa laporan.
const submitClaim = (0, membership_import_service_1.buildImportTransitionClaim)({
    previewId: 'preview-3',
    expectedStatus: 'COMMITTED',
    nextStatus: 'SUBMITTED',
});
strict_1.default.equal(submitClaim.data.finalReport, undefined);
const committedRow = { id: 'preview-3', status: 'COMMITTED', finalReport: null };
strict_1.default.deepEqual(applyClaim(committedRow, submitClaim), { count: 1 });
strict_1.default.equal(committedRow.status, 'SUBMITTED');
strict_1.default.deepEqual(applyClaim(committedRow, submitClaim), { count: 0 });
// Klaim pada batch yang tidak ada tidak pernah cocok.
strict_1.default.deepEqual(applyClaim({ id: 'lain', status: 'SUBMITTED', finalReport: null }, approveClaim), {
    count: 0,
});
console.log('All membership-import-scope assertions passed successfully!');
