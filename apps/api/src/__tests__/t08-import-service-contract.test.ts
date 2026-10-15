/*
 * T08 / #122 — kontrak yang dapat diperiksa tanpa database.
 *
 * Berkas ini menjaga janji tingkat MODUL, bukan perhitungan murni (itu di
 * `t08-import-mapping.test.ts`):
 *
 *   - template ber-scope membawa Divisi resmi + petunjuk, dan template TANPA
 *     scope tetap persis kontrak lama (satu sheet "Data", A1:E51);
 *   - parser tetap membaca template ber-scope sebagai nol baris data;
 *   - klasifikasi penghalang, invarian inventaris penutupan, dan kontrak
 *     transisi batch (compare-and-set) tidak berubah bentuk;
 *   - retensi tidak pernah membuang batch yang menyimpan riwayat keputusan.
 *
 * TIDAK ada koneksi MySQL di sini: seluruh pemeriksaan bersifat struktural atau
 * murni. Uji yang memerlukan database TIDAK dijalankan oleh berkas ini.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import XLSX from '@e965/xlsx';
import {
  BLOCKING_IMPORT_CLASSIFICATIONS,
  buildImportTransitionClaim,
  countBlockingClassificationRows,
  hasBlockingImportRows,
  isCompleteImportScope,
  previewHasBlockingRows,
  readBaselineContentVersion,
  REQUIRED_HEADERS,
} from '../services/membership-import.service';
import {
  buildMembershipImportTemplate,
  membershipImportColumnDocs,
  membershipImportExampleRows,
  membershipImportGuidePayload,
  membershipImportTemplateFilename,
  TEMPLATE_DATA_SHEET,
  TEMPLATE_DIVISION_SHEET,
  TEMPLATE_EMPTY_ROWS,
  TEMPLATE_GUIDE_SHEET,
  TEMPLATE_HEADERS,
} from '../services/membership-import-template';
import { purgeRetentionDecision } from '../domain/membership-import';

const SCOPE = {
  commissariatName: 'UPN Veteran Jatim',
  periodLabel: '2025/2026',
  divisions: [
    { name: 'Media Komunikasi' },
    { name: 'Pendidikan' },
    { name: 'Ekonomi Kreatif' },
  ],
  approvedAliases: [{ rawValue: 'Medkom', divisionName: 'Media Komunikasi' }],
};

/** Baca kembali berkas yang dihasilkan, seperti yang dilakukan parser. */
const readWorkbook = (buffer: Buffer) => XLSX.read(buffer, { type: 'buffer' });

const sheetRows = (
  workbook: XLSX.WorkBook,
  sheetName: string,
): unknown[][] =>
  XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
  });

const main = async () => {
  /* ---------------- kontrak lama dipertahankan ---------------- */

  const legacy = buildMembershipImportTemplate();
  const legacyBook = readWorkbook(legacy);
  assert.deepEqual(
    legacyBook.SheetNames,
    [TEMPLATE_DATA_SHEET],
    'template tanpa scope tetap satu sheet, seperti kontrak lama',
  );
  const legacySheet = legacyBook.Sheets[TEMPLATE_DATA_SHEET];
  assert.equal(legacySheet['!ref'], `A1:E${TEMPLATE_EMPTY_ROWS + 1}`);
  const legacyRows = sheetRows(legacyBook, TEMPLATE_DATA_SHEET);
  assert.deepEqual(legacyRows[0].slice(0, 5), [...TEMPLATE_HEADERS]);
  assert.equal(legacyRows.length, TEMPLATE_EMPTY_ROWS + 1);
  // Nol baris data: seluruh baris setelah header kosong.
  assert.equal(
    legacyRows.slice(1).filter((row) => String(row[0] ?? '').trim()).length,
    0,
  );

  /* ---------------- template ber-scope ---------------- */

  const scoped = buildMembershipImportTemplate(SCOPE);
  const scopedBook = readWorkbook(scoped);
  assert.deepEqual(scopedBook.SheetNames, [
    TEMPLATE_DATA_SHEET,
    TEMPLATE_DIVISION_SHEET,
    TEMPLATE_GUIDE_SHEET,
  ]);
  const canonicalHeaderRow = TEMPLATE_HEADERS.join('|').toLowerCase();

  // Sheet Data TIDAK berubah bentuknya: satu-satunya sheet berheader kanonik,
  // jadi parser tetap melihat tepat satu sheet valid dan nol baris data.
  const scopedData = sheetRows(scopedBook, TEMPLATE_DATA_SHEET);
  assert.deepEqual(scopedData[0].slice(0, 5), [...TEMPLATE_HEADERS]);
  assert.equal(scopedData.length, TEMPLATE_EMPTY_ROWS + 1);
  assert.equal(
    scopedData.slice(1).filter((row) => String(row[0] ?? '').trim()).length,
    0,
    'sheet Data ber-scope tetap nol baris data',
  );

  // Header kanonik pada BARIS PERTAMA muncul TEPAT SEKALI di seluruh workbook.
  //
  // Inilah properti yang membuat parser tetap melihat satu sheet valid: ia
  // memilih sheet yang baris pertamanya memuat seluruh header kanonik. Sheet
  // rujukan tidak boleh memenuhi syarat itu, kalau tidak unggahan akan ditolak
  // sebagai "multiple valid sheets".
  let headerRowOccurrences = 0;
  for (const name of scopedBook.SheetNames) {
    const rows = sheetRows(scopedBook, name);
    if ((rows[0] ?? []).slice(0, 5).join('|').toLowerCase() === canonicalHeaderRow)
      headerRowOccurrences += 1;
  }
  assert.equal(
    headerRowOccurrences,
    1,
    'hanya sheet Data yang baris pertamanya berupa header kanonik',
  );
  // Lebih kuat lagi: deretan header kanonik utuh tidak muncul di mana pun di
  // luar sheet Data, jadi tidak ada alat yang dapat salah mengenalinya.
  let headerSequenceOccurrences = 0;
  for (const name of scopedBook.SheetNames) {
    if (name === TEMPLATE_DATA_SHEET) continue;
    for (const row of sheetRows(scopedBook, name)) {
      if (row.slice(0, 5).join('|').toLowerCase() === canonicalHeaderRow)
        headerSequenceOccurrences += 1;
    }
  }
  assert.equal(
    headerSequenceOccurrences,
    0,
    'contoh header di lembar Petunjuk diberi awalan sehingga tidak pernah terbaca sebagai header',
  );

  // Sheet Divisi memuat SETIAP Divisi resmi scope, apa adanya.
  const divisionRows = sheetRows(scopedBook, TEMPLATE_DIVISION_SHEET);
  const divisionNames = divisionRows.map((row) => String(row[0] ?? ''));
  for (const division of SCOPE.divisions)
    assert.ok(
      divisionNames.includes(division.name),
      `Divisi resmi "${division.name}" harus ada di sheet rujukan`,
    );
  // Alias yang SUDAH disetujui ikut ditampilkan sebagai contoh pemetaan.
  assert.ok(
    divisionRows.some(
      (row) =>
        String(row[0] ?? '') === 'Medkom' &&
        String(row[1] ?? '') === 'Media Komunikasi',
    ),
    'pemetaan yang sudah disetujui ditampilkan di sheet Divisi',
  );

  // Sheet Petunjuk memuat dokumentasi kolom + contoh, di LUAR sheet Data.
  const guideRows = sheetRows(scopedBook, TEMPLATE_GUIDE_SHEET);
  const guideText = guideRows.flat().map((cell) => String(cell ?? '')).join('\n');
  assert.match(guideText, /UPN Veteran Jatim/);
  assert.match(guideText, /2025\/2026/);
  assert.match(guideText, /BOLEH KOSONG/);
  assert.match(guideText, /dipetakan secara eksplisit/);
  for (const doc of membershipImportColumnDocs(SCOPE))
    assert.ok(
      guideText.includes(doc.header),
      `petunjuk harus menyebut kolom ${doc.header}`,
    );

  /* ---------------- dokumentasi kolom ---------------- */

  const docs = membershipImportColumnDocs(SCOPE);
  assert.deepEqual(
    docs.map((doc) => doc.key),
    [...REQUIRED_HEADERS],
    'dokumentasi mengikuti kolom parser, bukan daftar terpisah',
  );
  assert.equal(docs.find((doc) => doc.key === 'divisi')?.required, false);
  for (const key of ['komisariat', 'nama', 'jabatan', 'prodi'] as const)
    assert.equal(docs.find((doc) => doc.key === key)?.required, true, key);
  const divisiDoc = docs.find((doc) => doc.key === 'divisi')!;
  assert.match(divisiDoc.rule, /Media Komunikasi/);
  assert.deepEqual(divisiDoc.examples.slice(0, 3), [
    'Media Komunikasi',
    'Pendidikan',
    'Ekonomi Kreatif',
  ]);

  // Contoh baris memakai Divisi scope, dan SATU baris sengaja tanpa Divisi
  // supaya operator melihat bahwa kolom kosong memang sah.
  const examples = membershipImportExampleRows(SCOPE);
  assert.equal(examples.length, 3);
  assert.equal(examples[0][3], 'Media Komunikasi');
  assert.equal(examples[2][3], '');

  /* ---------------- panduan yang dikirim ke layar ---------------- */

  const payload = membershipImportGuidePayload(SCOPE);
  assert.deepEqual(payload.scope, {
    commissariatName: 'UPN Veteran Jatim',
    periodLabel: '2025/2026',
  });
  assert.equal(payload.dataSheet, TEMPLATE_DATA_SHEET);
  assert.deepEqual(payload.divisions, [
    'Media Komunikasi',
    'Pendidikan',
    'Ekonomi Kreatif',
  ]);
  assert.deepEqual(payload.approvedAliases, [
    { rawValue: 'Medkom', divisionName: 'Media Komunikasi' },
  ]);
  assert.deepEqual(payload.exampleHeaders, [...TEMPLATE_HEADERS]);
  assert.deepEqual(
    payload.columns.map((column) => column.header),
    [...TEMPLATE_HEADERS],
    'layar dan berkas memakai dokumen kolom yang sama',
  );

  // Tanpa scope, panduan tetap menjawab — bukan melempar.
  const bare = membershipImportGuidePayload(null);
  assert.equal(bare.scope, null);
  assert.deepEqual(bare.divisions, []);

  /* ---------------- nama berkas menyebut scope ---------------- */

  assert.equal(
    membershipImportTemplateFilename(null),
    'template-impor-awardee.xlsx',
  );
  const scopedName = membershipImportTemplateFilename(SCOPE);
  assert.match(scopedName, /^template-impor-awardee-upn-veteran-jatim-2025-2026\.xlsx$/);

  /* ---------------- gerbang baris: dua lapis ---------------- */

  assert.deepEqual(
    [...BLOCKING_IMPORT_CLASSIFICATIONS].sort(),
    ['AMBIGUOUS_MATCH', 'DUPLICATE_IN_FILE', 'INVALID'],
  );
  assert.equal(hasBlockingImportRows({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), false);
  assert.equal(hasBlockingImportRows({ invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 }), true);
  assert.equal(
    countBlockingClassificationRows([
      { classification: 'NEW' },
      { classification: 'UNCHANGED' },
      { classification: 'INVALID' },
      { classification: 'DUPLICATE_IN_FILE' },
    ]),
    2,
    'UNCHANGED dan NEW bukan penghalang',
  );
  /*
   * Lapisan kedua: counter pratinjau dapat tidak sinkron dengan barisnya, dan
   * commit membaca BARIS. Counter yang salah tidak boleh meloloskan batch
   * bermasalah.
   */
  assert.equal(
    previewHasBlockingRows({
      invalidCount: 0,
      ambiguousCount: 0,
      duplicateCount: 0,
      rows: [{ classification: 'INVALID' }],
    }),
    true,
    'counter yang berbohong tidak meloloskan batch',
  );
  assert.equal(
    previewHasBlockingRows({
      invalidCount: 0,
      ambiguousCount: 0,
      duplicateCount: 0,
      rows: [{ classification: 'NEW' }, { classification: 'UNCHANGED' }],
    }),
    false,
  );

  /* ---------------- scope lengkap ---------------- */

  assert.equal(isCompleteImportScope({ commissariatId: 'c', periodId: 'p' }), true);
  assert.equal(isCompleteImportScope({ commissariatId: 'c', periodId: null }), false);
  assert.equal(isCompleteImportScope({ commissariatId: '', periodId: 'p' }), false);
  assert.equal(isCompleteImportScope(null), false);

  /* ---------------- klaim transisi = compare-and-set ---------------- */

  const claim = buildImportTransitionClaim({
    previewId: 'preview-1',
    expectedStatus: 'SUBMITTED' as never,
    nextStatus: 'APPROVED',
  });
  assert.deepEqual(claim.where, { id: 'preview-1', status: 'SUBMITTED' });
  assert.equal(claim.data.status, 'APPROVED');
  // Klaim kedua membaca status yang sudah berubah → count 0, bukan approval ganda.
  assert.notEqual(claim.where.status, 'APPROVED');

  const rejectClaim = buildImportTransitionClaim({
    previewId: 'preview-1',
    expectedStatus: 'SUBMITTED' as never,
    nextStatus: 'REJECTED',
    rejectionReason: 'Divisi salah',
  });
  assert.deepEqual(rejectClaim.data.finalReport, {
    rejectionReason: 'Divisi salah',
  });
  assert.equal(
    buildImportTransitionClaim({
      previewId: 'p',
      expectedStatus: 'COMMITTED' as never,
      nextStatus: 'SUBMITTED',
    }).data.finalReport,
    undefined,
    'pengajuan tidak menulis catatan penolakan',
  );

  /* ---------------- baseline contentVersion ---------------- */

  assert.equal(readBaselineContentVersion(0), 0, 'nol adalah versi yang sah');
  assert.equal(readBaselineContentVersion(7), 7);
  assert.equal(readBaselineContentVersion(null), null);
  assert.equal(readBaselineContentVersion(undefined), null);
  assert.equal(readBaselineContentVersion(-1), null);
  assert.equal(readBaselineContentVersion(1.5), null);
  assert.equal(readBaselineContentVersion('3'), null);

  /* ---------------- retensi ---------------- */

  // Batch yang menyimpan riwayat keputusan tidak pernah dibuang.
  assert.equal(
    purgeRetentionDecision({ status: 'APPROVED', hasLinkedProposal: true }),
    'RETAIN_PROPOSAL',
  );
  assert.equal(
    purgeRetentionDecision({ status: 'SUBMITTED', hasLinkedProposal: true }),
    'RETAIN_PROPOSAL',
  );
  // Pekerjaan hidup tidak dibuang walau tanpa usulan.
  for (const status of ['COMMITTED', 'SUBMITTED', 'PREVIEW_READY', 'STALE'])
    assert.equal(
      purgeRetentionDecision({ status, hasLinkedProposal: false }),
      'RETAIN_STATUS',
      status,
    );
  // Hanya batch final tanpa usulan yang dibuang.
  for (const status of ['EXPIRED', 'FAILED', 'APPROVED', 'REJECTED'])
    assert.equal(
      purgeRetentionDecision({ status, hasLinkedProposal: false }),
      'PURGE',
      status,
    );
  // Status tak dikenal tidak pernah dibuang (fail closed).
  assert.equal(
    purgeRetentionDecision({ status: 'SESUATU_YANG_BARU', hasLinkedProposal: false }),
    'RETAIN_STATUS',
  );

  /*
   * F4 — baris NEW WAJIB punya usulan, kalau tidak batch dilaporkan `APPROVED`
   * dengan `finalReport.committed = true` sementara setiap baris tetap `DRAFT`
   * dan direktori publik tidak pernah berubah. Persetujuan batch hanya
   * mempromosikan baris yang punya `MembershipChange` bersumber IMPORT, jadi
   * usulan yang hilang = sukses palsu.
   *
   * Ditemukan dua penguji independen (group C dan group F) lewat pengukuran
   * langsung: `MembershipChange` bersumber `IMPORT` di seluruh basis data = 0.
   */
  const serviceRoot = [
    resolve(__dirname, '..', '..', 'src', 'services', 'membership-import.service.ts'),
    resolve(__dirname, '..', 'src', 'services', 'membership-import.service.ts'),
  ].find((candidate) => existsSync(candidate));
  assert.ok(serviceRoot, 'sumber membership-import.service.ts harus ditemukan');
  const importSource = readFileSync(serviceRoot as string, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  const newBranch = /if \(row\.classification === "NEW"\) \{[\s\S]*?\n      \}/.exec(importSource);
  assert.ok(newBranch, 'cabang baris NEW harus ditemukan');
  assert.match(
    (newBranch as RegExpExecArray)[0],
    /saveMembershipChangeTx\(/,
    'baris NEW harus membuat usulan; tanpa itu batch disetujui tetapi tidak menerbitkan apa pun',
  );
  assert.match(
    (newBranch as RegExpExecArray)[0],
    /kind:\s*MembershipChangeKind\.CREATE/,
    'usulan baris NEW harus berjenis CREATE',
  );
  assert.match(
    (newBranch as RegExpExecArray)[0],
    /source:\s*MembershipChangeSource\.IMPORT/,
    'usulan baris NEW harus bersumber IMPORT supaya ikut dipromosikan saat batch disetujui',
  );
  assert.match(
    (newBranch as RegExpExecArray)[0],
    /sourceImportRowId:\s*row\.id/,
    'usulan harus tertaut ke baris impor asalnya supaya jejaknya lengkap',
  );

  console.log('t08-import-service-contract: ok');
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
