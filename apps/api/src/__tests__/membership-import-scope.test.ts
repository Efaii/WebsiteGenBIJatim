import assert from 'node:assert/strict';
import { ImportRowClassification } from '@prisma/client';
import {
  BLOCKING_IMPORT_CLASSIFICATIONS,
  assertImportScopeAccess,
  buildImportTransitionClaim,
  classifyImportRow,
  commissariatOptionsFromPeriods,
  countBlockingClassificationRows,
  filterPeriodsByCommissariat,
  hasBlockingImportRows,
  isCompleteImportScope,
  isImportPeriodReady,
  isPreviewScopeCompatible,
  previewBlockingRowCount,
  previewHasBlockingRows,
  resolveImportScope,
} from '../services/membership-import.service';

/* --------------------------------------------------------------------------
 * Periode difilter per komisariat
 * ------------------------------------------------------------------------ */

const periods = [
  { id: 'p-its-2526', label: '2025/2026', commissariatId: 'com-its', commissariatName: 'ITS' },
  { id: 'p-its-2627', label: '2026/2027', commissariatId: 'com-its', commissariatName: 'ITS' },
  { id: 'p-pens-2526', label: '2025/2026', commissariatId: 'com-pens', commissariatName: 'PENS' },
];

assert.deepEqual(
  filterPeriodsByCommissariat(periods, 'com-its').map((period) => period.label),
  ['2025/2026', '2026/2027'],
);
assert.deepEqual(
  filterPeriodsByCommissariat(periods, 'com-pens').map((period) => period.label),
  ['2025/2026'],
);
assert.deepEqual(filterPeriodsByCommissariat(periods, 'com-none'), []);
// Tanpa komisariat terpilih tidak ada periode yang bocor ke UI.
assert.deepEqual(filterPeriodsByCommissariat(periods, ''), []);

// Opsi komisariat diturunkan dari Periode nyata: 2026/2027 yang ada ikut
// terlihat, komisariat tanpa Periode tidak pernah muncul.
const commissariats = commissariatOptionsFromPeriods(periods);
assert.deepEqual(commissariats, [
  { id: 'com-its', name: 'ITS' },
  { id: 'com-pens', name: 'PENS' },
]);
assert.deepEqual(commissariatOptionsFromPeriods([]), []);

/* --------------------------------------------------------------------------
 * Scope lengkap
 * ------------------------------------------------------------------------ */

assert.equal(isCompleteImportScope({ commissariatId: 'com-its', periodId: 'p-its-2526' }), true);
assert.equal(isCompleteImportScope({ commissariatId: 'com-its', periodId: '' }), false);
assert.equal(isCompleteImportScope({ commissariatId: '', periodId: 'p-its-2526' }), false);
assert.equal(isCompleteImportScope({}), false);
assert.equal(isCompleteImportScope(null), false);
assert.equal(isCompleteImportScope(undefined), false);

/* --------------------------------------------------------------------------
 * Resolusi scope: ADMIN_GLOBAL mulai kosong, SEKRETARIS_UMUM terkunci
 * ------------------------------------------------------------------------ */

// Admin global tanpa pilihan scope: tidak ada auto-select.
assert.deepEqual(resolveImportScope('ADMIN_GLOBAL', null, {}, periods), {
  ok: false,
  reason: 'INCOMPLETE_SCOPE',
});
assert.deepEqual(
  resolveImportScope('ADMIN_GLOBAL', null, { commissariatId: 'com-its' }, periods),
  { ok: false, reason: 'INCOMPLETE_SCOPE' },
);

// Admin global memilih scope nyata.
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-its', periodId: 'p-its-2627' },
    periods,
  ),
  { ok: true, scope: { commissariatId: 'com-its', periodId: 'p-its-2627' } },
);

// Periode milik komisariat lain (scope silang) ditolak.
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-its', periodId: 'p-pens-2526' },
    periods,
  ),
  { ok: false, reason: 'INVALID_SCOPE' },
);
// Periode yang tidak ada di sistem ditolak: tidak ada opsi palsu.
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-its', periodId: 'p-ghost' },
    periods,
  ),
  { ok: false, reason: 'INVALID_SCOPE' },
);

// Sekretaris umum selalu dikunci ke penugasan akunnya.
const secretaryScope = { commissariatId: 'com-its', periodId: 'p-its-2526' };
assert.deepEqual(resolveImportScope('SEKRETARIS_UMUM', secretaryScope, {}, periods), {
  ok: true,
  scope: secretaryScope,
});
assert.deepEqual(
  resolveImportScope(
    'SEKRETARIS_UMUM',
    secretaryScope,
    { commissariatId: 'com-pens', periodId: 'p-pens-2526' },
    periods,
  ),
  { ok: false, reason: 'INVALID_SCOPE' },
);
assert.deepEqual(
  resolveImportScope(
    'SEKRETARIS_UMUM',
    secretaryScope,
    { commissariatId: 'com-its', periodId: 'p-its-2627' },
    periods,
  ),
  { ok: false, reason: 'INVALID_SCOPE' },
);
// Meminta scope yang sama dengan penugasan tetap boleh.
assert.deepEqual(
  resolveImportScope('SEKRETARIS_UMUM', secretaryScope, secretaryScope, periods),
  { ok: true, scope: secretaryScope },
);
// Akun sekretaris tanpa penugasan lengkap tidak bisa memulai.
assert.deepEqual(resolveImportScope('SEKRETARIS_UMUM', null, {}, periods), {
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
} as never;

assert.doesNotThrow(() =>
  assertImportScopeAccess(secretarySession, {
    commissariatId: 'com-its',
    periodId: 'p-its-2526',
  }),
);
assert.throws(
  () =>
    assertImportScopeAccess(secretarySession, {
      commissariatId: 'com-pens',
      periodId: 'p-pens-2526',
    }),
  /outside the active CMS scope/i,
);
assert.throws(
  () =>
    assertImportScopeAccess(secretarySession, {
      commissariatId: 'com-its',
      periodId: 'p-its-2627',
    }),
  /outside the active CMS scope/i,
);

const adminGlobalSession = {
  cmsAccount: { role: 'ADMIN_GLOBAL', assignments: [] },
} as never;
assert.doesNotThrow(() =>
  assertImportScopeAccess(adminGlobalSession, {
    commissariatId: 'com-pens',
    periodId: 'p-pens-2526',
  }),
);

/* --------------------------------------------------------------------------
 * Kompatibilitas pratinjau dengan scope aktif (invalidasi)
 * ------------------------------------------------------------------------ */

assert.equal(
  isPreviewScopeCompatible(
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
  ),
  true,
);
assert.equal(
  isPreviewScopeCompatible(
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
    { commissariatId: 'com-its', periodId: 'p-its-2627' },
  ),
  false,
);
assert.equal(
  isPreviewScopeCompatible(
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
    { commissariatId: 'com-pens', periodId: 'p-its-2526' },
  ),
  false,
);
assert.equal(
  isPreviewScopeCompatible(
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
    { commissariatId: 'com-its', periodId: '' },
  ),
  false,
);
assert.equal(
  isPreviewScopeCompatible(null, { commissariatId: 'com-its', periodId: 'p-its-2526' }),
  false,
);

/* --------------------------------------------------------------------------
 * Klasifikasi baris dan blokir commit
 * ------------------------------------------------------------------------ */

assert.equal(
  classifyImportRow({ errors: [], hasMatch: false, unchanged: false }),
  'NEW',
);
assert.equal(
  classifyImportRow({ errors: [], hasMatch: true, unchanged: true }),
  'UNCHANGED',
);
assert.equal(
  classifyImportRow({ errors: [], hasMatch: true, unchanged: false }),
  'UPDATED',
);
// Baris tidak berubah bukan kesalahan, jadi tidak boleh diblokir.
assert.equal(
  BLOCKING_IMPORT_CLASSIFICATIONS.includes('UNCHANGED' as ImportRowClassification),
  false,
);
assert.equal(
  classifyImportRow({ errors: ['UNMAPPED_DIVISION'], hasMatch: false, unchanged: false }),
  'INVALID',
);
assert.equal(
  classifyImportRow({ errors: ['DUPLICATE_IN_FILE'], hasMatch: false, unchanged: false }),
  'DUPLICATE_IN_FILE',
);
assert.equal(
  classifyImportRow({ errors: ['AMBIGUOUS_MATCH'], hasMatch: true, unchanged: true }),
  'AMBIGUOUS_MATCH',
);
// Prioritas klasifikasi sama seperti service: duplikat > ambigu > invalid.
assert.equal(
  classifyImportRow({
    errors: ['AMBIGUOUS_MATCH', 'DUPLICATE_IN_FILE', 'INVALID_ROW'],
    hasMatch: false,
    unchanged: false,
  }),
  'DUPLICATE_IN_FILE',
);

assert.equal(
  previewBlockingRowCount({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }),
  0,
);
assert.equal(
  previewBlockingRowCount({ invalidCount: 1, ambiguousCount: 2, duplicateCount: 3 }),
  6,
);
assert.equal(
  hasBlockingImportRows({ invalidCount: 0, ambiguousCount: 1, duplicateCount: 0 }),
  true,
);
// UNCHANGED tidak dihitung sebagai baris bermasalah.
assert.equal(
  hasBlockingImportRows({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }),
  false,
);

// Cermin invariant commitMembershipPreview: satu baris bermasalah saja
// membuat seluruh batch tidak bisa disimpan (tidak ada partial commit).
const commitAllowed = (summary: {
  invalidCount: number;
  ambiguousCount: number;
  duplicateCount: number;
}) => !hasBlockingImportRows(summary);
assert.equal(
  commitAllowed({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }),
  true,
);
assert.equal(
  commitAllowed({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 1 }),
  false,
);
assert.equal(
  commitAllowed({ invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 }),
  false,
);
assert.equal(
  commitAllowed({ invalidCount: 0, ambiguousCount: 1, duplicateCount: 0 }),
  false,
);
// Tiga kode dari acceptance criteria semuanya terdaftar sebagai penghalang.
assert.deepEqual([...BLOCKING_IMPORT_CLASSIFICATIONS], [
  'INVALID',
  'AMBIGUOUS_MATCH',
  'DUPLICATE_IN_FILE',
]);

/* --------------------------------------------------------------------------
 * Penghalang tingkat baris: count yang tidak sinkron tidak meloloskan commit
 * ------------------------------------------------------------------------ */

assert.equal(countBlockingClassificationRows([]), 0);
assert.equal(
  countBlockingClassificationRows([
    { classification: 'NEW' },
    { classification: 'UPDATED' },
    { classification: 'UNCHANGED' },
  ]),
  0,
);
assert.equal(
  countBlockingClassificationRows([
    { classification: 'NEW' },
    { classification: 'INVALID' },
  ]),
  1,
);
assert.equal(
  countBlockingClassificationRows([
    { classification: 'AMBIGUOUS_MATCH' },
    { classification: 'DUPLICATE_IN_FILE' },
  ]),
  2,
);

// Counter pratinjau bersih tetapi ada baris INVALID: tetap tidak boleh commit.
assert.equal(
  previewHasBlockingRows({
    invalidCount: 0,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [{ classification: 'NEW' }, { classification: 'INVALID' }],
  }),
  true,
);
// Counter kotor dengan baris bersih (mis. baris sudah diperbaiki): tetap blokir.
assert.equal(
  previewHasBlockingRows({
    invalidCount: 2,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [{ classification: 'NEW' }],
  }),
  true,
);
// Batch sepenuhnya bersih boleh commit; UNCHANGED tidak menghalangi.
assert.equal(
  previewHasBlockingRows({
    invalidCount: 0,
    ambiguousCount: 0,
    duplicateCount: 0,
    rows: [
      { classification: 'NEW' },
      { classification: 'UPDATED' },
      { classification: 'UNCHANGED' },
    ],
  }),
  false,
);

/* --------------------------------------------------------------------------
 * Kesiapan periode: periode tanpa Divisi tidak boleh dianggap siap impor
 * ------------------------------------------------------------------------ */

// Tanpa informasi jumlah Divisi (mis. pemanggil lama) dianggap siap.
assert.equal(isImportPeriodReady({ ...periods[0] }), true);

// Periode ber-Divisi siap; periode kosong tidak siap.
assert.equal(isImportPeriodReady({ ...periods[0], divisionCount: 7 }), true);
assert.equal(isImportPeriodReady({ ...periods[0], divisionCount: 0 }), false);

/*
 * resolveImportScope menolak periode belum siap dengan alasan tersendiri,
 * supaya UI bisa membedakannya dari scope tidak valid biasa.
 */
const periodsWithReadiness = [
  { ...periods[0], divisionCount: 7 },
  { ...periods[1], divisionCount: 0 },
];
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-its', periodId: 'p-its-2627' },
    periodsWithReadiness,
  ),
  { ok: false, reason: 'PERIOD_NOT_READY' },
);
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-its', periodId: 'p-its-2526' },
    periodsWithReadiness,
  ),
  { ok: true, scope: { commissariatId: 'com-its', periodId: 'p-its-2526' } },
);
// Scope yang salah komisariat tetap INVALID_SCOPE, bukan PERIOD_NOT_READY.
assert.deepEqual(
  resolveImportScope(
    'ADMIN_GLOBAL',
    null,
    { commissariatId: 'com-pens', periodId: 'p-its-2627' },
    periodsWithReadiness,
  ),
  { ok: false, reason: 'INVALID_SCOPE' },
);

/* --------------------------------------------------------------------------
 * Klaim transisi batch: compare-and-set, bukan menimpa buta
 * ------------------------------------------------------------------------ */

type Claim = ReturnType<typeof buildImportTransitionClaim>;
type PreviewRow = { id: string; status: string; finalReport: unknown };

const claimMatches = (row: PreviewRow, where: Claim['where']) =>
  row.id === where.id && row.status === where.status;

const applyClaim = (row: PreviewRow, claim: Claim) => {
  if (!claimMatches(row, claim.where)) return { count: 0 };
  row.status = claim.data.status;
  if (claim.data.finalReport !== undefined) row.finalReport = claim.data.finalReport;
  return { count: 1 };
};

// Approve: klaim pertama menang.
const approveClaim = buildImportTransitionClaim({
  previewId: 'preview-1',
  expectedStatus: 'SUBMITTED' as never,
  nextStatus: 'APPROVED',
});
assert.deepEqual(approveClaim.where, { id: 'preview-1', status: 'SUBMITTED' });

const batchRow: PreviewRow = { id: 'preview-1', status: 'SUBMITTED', finalReport: null };
assert.deepEqual(applyClaim(batchRow, approveClaim), { count: 1 });
assert.equal(batchRow.status, 'APPROVED');

// Dua admin bersamaan: klaim kedua memakai status harapan lama → konflik.
assert.deepEqual(applyClaim(batchRow, approveClaim), { count: 0 });
assert.equal(batchRow.status, 'APPROVED');

// Reject menyimpan alasan pada finalReport.
const rejectClaim = buildImportTransitionClaim({
  previewId: 'preview-2',
  expectedStatus: 'SUBMITTED' as never,
  nextStatus: 'REJECTED',
  rejectionReason: 'Baris duplikat',
});
const rejectRow: PreviewRow = { id: 'preview-2', status: 'SUBMITTED', finalReport: null };
assert.deepEqual(applyClaim(rejectRow, rejectClaim), { count: 1 });
assert.equal(rejectRow.status, 'REJECTED');
assert.deepEqual(rejectRow.finalReport, { rejectionReason: 'Baris duplikat' });

// Submit hanya sah dari COMMITTED, dan transisi non-REJECTED tidak menimpa laporan.
const submitClaim = buildImportTransitionClaim({
  previewId: 'preview-3',
  expectedStatus: 'COMMITTED' as never,
  nextStatus: 'SUBMITTED',
});
assert.equal(submitClaim.data.finalReport, undefined);
const committedRow: PreviewRow = { id: 'preview-3', status: 'COMMITTED', finalReport: null };
assert.deepEqual(applyClaim(committedRow, submitClaim), { count: 1 });
assert.equal(committedRow.status, 'SUBMITTED');
assert.deepEqual(applyClaim(committedRow, submitClaim), { count: 0 });

// Klaim pada batch yang tidak ada tidak pernah cocok.
assert.deepEqual(applyClaim({ id: 'lain', status: 'SUBMITTED', finalReport: null }, approveClaim), {
  count: 0,
});

console.log('All membership-import-scope assertions passed successfully!');
