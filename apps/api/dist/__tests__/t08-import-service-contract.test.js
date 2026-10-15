"use strict";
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const xlsx_1 = __importDefault(require("@e965/xlsx"));
const membership_import_service_1 = require("../services/membership-import.service");
const membership_import_template_1 = require("../services/membership-import-template");
const membership_import_1 = require("../domain/membership-import");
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
const readWorkbook = (buffer) => xlsx_1.default.read(buffer, { type: 'buffer' });
const sheetRows = (workbook, sheetName) => xlsx_1.default.utils.sheet_to_json(workbook.Sheets[sheetName], {
    header: 1,
    raw: true,
    defval: '',
});
const main = async () => {
    /* ---------------- kontrak lama dipertahankan ---------------- */
    const legacy = (0, membership_import_template_1.buildMembershipImportTemplate)();
    const legacyBook = readWorkbook(legacy);
    strict_1.default.deepEqual(legacyBook.SheetNames, [membership_import_template_1.TEMPLATE_DATA_SHEET], 'template tanpa scope tetap satu sheet, seperti kontrak lama');
    const legacySheet = legacyBook.Sheets[membership_import_template_1.TEMPLATE_DATA_SHEET];
    strict_1.default.equal(legacySheet['!ref'], `A1:E${membership_import_template_1.TEMPLATE_EMPTY_ROWS + 1}`);
    const legacyRows = sheetRows(legacyBook, membership_import_template_1.TEMPLATE_DATA_SHEET);
    strict_1.default.deepEqual(legacyRows[0].slice(0, 5), [...membership_import_template_1.TEMPLATE_HEADERS]);
    strict_1.default.equal(legacyRows.length, membership_import_template_1.TEMPLATE_EMPTY_ROWS + 1);
    // Nol baris data: seluruh baris setelah header kosong.
    strict_1.default.equal(legacyRows.slice(1).filter((row) => String(row[0] ?? '').trim()).length, 0);
    /* ---------------- template ber-scope ---------------- */
    const scoped = (0, membership_import_template_1.buildMembershipImportTemplate)(SCOPE);
    const scopedBook = readWorkbook(scoped);
    strict_1.default.deepEqual(scopedBook.SheetNames, [
        membership_import_template_1.TEMPLATE_DATA_SHEET,
        membership_import_template_1.TEMPLATE_DIVISION_SHEET,
        membership_import_template_1.TEMPLATE_GUIDE_SHEET,
    ]);
    const canonicalHeaderRow = membership_import_template_1.TEMPLATE_HEADERS.join('|').toLowerCase();
    // Sheet Data TIDAK berubah bentuknya: satu-satunya sheet berheader kanonik,
    // jadi parser tetap melihat tepat satu sheet valid dan nol baris data.
    const scopedData = sheetRows(scopedBook, membership_import_template_1.TEMPLATE_DATA_SHEET);
    strict_1.default.deepEqual(scopedData[0].slice(0, 5), [...membership_import_template_1.TEMPLATE_HEADERS]);
    strict_1.default.equal(scopedData.length, membership_import_template_1.TEMPLATE_EMPTY_ROWS + 1);
    strict_1.default.equal(scopedData.slice(1).filter((row) => String(row[0] ?? '').trim()).length, 0, 'sheet Data ber-scope tetap nol baris data');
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
    strict_1.default.equal(headerRowOccurrences, 1, 'hanya sheet Data yang baris pertamanya berupa header kanonik');
    // Lebih kuat lagi: deretan header kanonik utuh tidak muncul di mana pun di
    // luar sheet Data, jadi tidak ada alat yang dapat salah mengenalinya.
    let headerSequenceOccurrences = 0;
    for (const name of scopedBook.SheetNames) {
        if (name === membership_import_template_1.TEMPLATE_DATA_SHEET)
            continue;
        for (const row of sheetRows(scopedBook, name)) {
            if (row.slice(0, 5).join('|').toLowerCase() === canonicalHeaderRow)
                headerSequenceOccurrences += 1;
        }
    }
    strict_1.default.equal(headerSequenceOccurrences, 0, 'contoh header di lembar Petunjuk diberi awalan sehingga tidak pernah terbaca sebagai header');
    // Sheet Divisi memuat SETIAP Divisi resmi scope, apa adanya.
    const divisionRows = sheetRows(scopedBook, membership_import_template_1.TEMPLATE_DIVISION_SHEET);
    const divisionNames = divisionRows.map((row) => String(row[0] ?? ''));
    for (const division of SCOPE.divisions)
        strict_1.default.ok(divisionNames.includes(division.name), `Divisi resmi "${division.name}" harus ada di sheet rujukan`);
    // Alias yang SUDAH disetujui ikut ditampilkan sebagai contoh pemetaan.
    strict_1.default.ok(divisionRows.some((row) => String(row[0] ?? '') === 'Medkom' &&
        String(row[1] ?? '') === 'Media Komunikasi'), 'pemetaan yang sudah disetujui ditampilkan di sheet Divisi');
    // Sheet Petunjuk memuat dokumentasi kolom + contoh, di LUAR sheet Data.
    const guideRows = sheetRows(scopedBook, membership_import_template_1.TEMPLATE_GUIDE_SHEET);
    const guideText = guideRows.flat().map((cell) => String(cell ?? '')).join('\n');
    strict_1.default.match(guideText, /UPN Veteran Jatim/);
    strict_1.default.match(guideText, /2025\/2026/);
    strict_1.default.match(guideText, /BOLEH KOSONG/);
    strict_1.default.match(guideText, /dipetakan secara eksplisit/);
    for (const doc of (0, membership_import_template_1.membershipImportColumnDocs)(SCOPE))
        strict_1.default.ok(guideText.includes(doc.header), `petunjuk harus menyebut kolom ${doc.header}`);
    /* ---------------- dokumentasi kolom ---------------- */
    const docs = (0, membership_import_template_1.membershipImportColumnDocs)(SCOPE);
    strict_1.default.deepEqual(docs.map((doc) => doc.key), [...membership_import_service_1.REQUIRED_HEADERS], 'dokumentasi mengikuti kolom parser, bukan daftar terpisah');
    strict_1.default.equal(docs.find((doc) => doc.key === 'divisi')?.required, false);
    for (const key of ['komisariat', 'nama', 'jabatan', 'prodi'])
        strict_1.default.equal(docs.find((doc) => doc.key === key)?.required, true, key);
    const divisiDoc = docs.find((doc) => doc.key === 'divisi');
    strict_1.default.match(divisiDoc.rule, /Media Komunikasi/);
    strict_1.default.deepEqual(divisiDoc.examples.slice(0, 3), [
        'Media Komunikasi',
        'Pendidikan',
        'Ekonomi Kreatif',
    ]);
    // Contoh baris memakai Divisi scope, dan SATU baris sengaja tanpa Divisi
    // supaya operator melihat bahwa kolom kosong memang sah.
    const examples = (0, membership_import_template_1.membershipImportExampleRows)(SCOPE);
    strict_1.default.equal(examples.length, 3);
    strict_1.default.equal(examples[0][3], 'Media Komunikasi');
    strict_1.default.equal(examples[2][3], '');
    /* ---------------- panduan yang dikirim ke layar ---------------- */
    const payload = (0, membership_import_template_1.membershipImportGuidePayload)(SCOPE);
    strict_1.default.deepEqual(payload.scope, {
        commissariatName: 'UPN Veteran Jatim',
        periodLabel: '2025/2026',
    });
    strict_1.default.equal(payload.dataSheet, membership_import_template_1.TEMPLATE_DATA_SHEET);
    strict_1.default.deepEqual(payload.divisions, [
        'Media Komunikasi',
        'Pendidikan',
        'Ekonomi Kreatif',
    ]);
    strict_1.default.deepEqual(payload.approvedAliases, [
        { rawValue: 'Medkom', divisionName: 'Media Komunikasi' },
    ]);
    strict_1.default.deepEqual(payload.exampleHeaders, [...membership_import_template_1.TEMPLATE_HEADERS]);
    strict_1.default.deepEqual(payload.columns.map((column) => column.header), [...membership_import_template_1.TEMPLATE_HEADERS], 'layar dan berkas memakai dokumen kolom yang sama');
    // Tanpa scope, panduan tetap menjawab — bukan melempar.
    const bare = (0, membership_import_template_1.membershipImportGuidePayload)(null);
    strict_1.default.equal(bare.scope, null);
    strict_1.default.deepEqual(bare.divisions, []);
    /* ---------------- nama berkas menyebut scope ---------------- */
    strict_1.default.equal((0, membership_import_template_1.membershipImportTemplateFilename)(null), 'template-impor-awardee.xlsx');
    const scopedName = (0, membership_import_template_1.membershipImportTemplateFilename)(SCOPE);
    strict_1.default.match(scopedName, /^template-impor-awardee-upn-veteran-jatim-2025-2026\.xlsx$/);
    /* ---------------- gerbang baris: dua lapis ---------------- */
    strict_1.default.deepEqual([...membership_import_service_1.BLOCKING_IMPORT_CLASSIFICATIONS].sort(), ['AMBIGUOUS_MATCH', 'DUPLICATE_IN_FILE', 'INVALID']);
    strict_1.default.equal((0, membership_import_service_1.hasBlockingImportRows)({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), false);
    strict_1.default.equal((0, membership_import_service_1.hasBlockingImportRows)({ invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 }), true);
    strict_1.default.equal((0, membership_import_service_1.countBlockingClassificationRows)([
        { classification: 'NEW' },
        { classification: 'UNCHANGED' },
        { classification: 'INVALID' },
        { classification: 'DUPLICATE_IN_FILE' },
    ]), 2, 'UNCHANGED dan NEW bukan penghalang');
    /*
     * Lapisan kedua: counter pratinjau dapat tidak sinkron dengan barisnya, dan
     * commit membaca BARIS. Counter yang salah tidak boleh meloloskan batch
     * bermasalah.
     */
    strict_1.default.equal((0, membership_import_service_1.previewHasBlockingRows)({
        invalidCount: 0,
        ambiguousCount: 0,
        duplicateCount: 0,
        rows: [{ classification: 'INVALID' }],
    }), true, 'counter yang berbohong tidak meloloskan batch');
    strict_1.default.equal((0, membership_import_service_1.previewHasBlockingRows)({
        invalidCount: 0,
        ambiguousCount: 0,
        duplicateCount: 0,
        rows: [{ classification: 'NEW' }, { classification: 'UNCHANGED' }],
    }), false);
    /* ---------------- scope lengkap ---------------- */
    strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: 'c', periodId: 'p' }), true);
    strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: 'c', periodId: null }), false);
    strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)({ commissariatId: '', periodId: 'p' }), false);
    strict_1.default.equal((0, membership_import_service_1.isCompleteImportScope)(null), false);
    /* ---------------- klaim transisi = compare-and-set ---------------- */
    const claim = (0, membership_import_service_1.buildImportTransitionClaim)({
        previewId: 'preview-1',
        expectedStatus: 'SUBMITTED',
        nextStatus: 'APPROVED',
    });
    strict_1.default.deepEqual(claim.where, { id: 'preview-1', status: 'SUBMITTED' });
    strict_1.default.equal(claim.data.status, 'APPROVED');
    // Klaim kedua membaca status yang sudah berubah → count 0, bukan approval ganda.
    strict_1.default.notEqual(claim.where.status, 'APPROVED');
    const rejectClaim = (0, membership_import_service_1.buildImportTransitionClaim)({
        previewId: 'preview-1',
        expectedStatus: 'SUBMITTED',
        nextStatus: 'REJECTED',
        rejectionReason: 'Divisi salah',
    });
    strict_1.default.deepEqual(rejectClaim.data.finalReport, {
        rejectionReason: 'Divisi salah',
    });
    strict_1.default.equal((0, membership_import_service_1.buildImportTransitionClaim)({
        previewId: 'p',
        expectedStatus: 'COMMITTED',
        nextStatus: 'SUBMITTED',
    }).data.finalReport, undefined, 'pengajuan tidak menulis catatan penolakan');
    /* ---------------- baseline contentVersion ---------------- */
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(0), 0, 'nol adalah versi yang sah');
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(7), 7);
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(null), null);
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(undefined), null);
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(-1), null);
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)(1.5), null);
    strict_1.default.equal((0, membership_import_service_1.readBaselineContentVersion)('3'), null);
    /* ---------------- retensi ---------------- */
    // Batch yang menyimpan riwayat keputusan tidak pernah dibuang.
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'APPROVED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'SUBMITTED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
    // Pekerjaan hidup tidak dibuang walau tanpa usulan.
    for (const status of ['COMMITTED', 'SUBMITTED', 'PREVIEW_READY', 'STALE'])
        strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status, hasLinkedProposal: false }), 'RETAIN_STATUS', status);
    // Hanya batch final tanpa usulan yang dibuang.
    for (const status of ['EXPIRED', 'FAILED', 'APPROVED', 'REJECTED'])
        strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status, hasLinkedProposal: false }), 'PURGE', status);
    // Status tak dikenal tidak pernah dibuang (fail closed).
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'SESUATU_YANG_BARU', hasLinkedProposal: false }), 'RETAIN_STATUS');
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
        (0, node_path_1.resolve)(__dirname, '..', '..', 'src', 'services', 'membership-import.service.ts'),
        (0, node_path_1.resolve)(__dirname, '..', 'src', 'services', 'membership-import.service.ts'),
    ].find((candidate) => (0, node_fs_1.existsSync)(candidate));
    strict_1.default.ok(serviceRoot, 'sumber membership-import.service.ts harus ditemukan');
    const importSource = (0, node_fs_1.readFileSync)(serviceRoot, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
    const newBranch = /if \(row\.classification === "NEW"\) \{[\s\S]*?\n      \}/.exec(importSource);
    strict_1.default.ok(newBranch, 'cabang baris NEW harus ditemukan');
    strict_1.default.match(newBranch[0], /saveMembershipChangeTx\(/, 'baris NEW harus membuat usulan; tanpa itu batch disetujui tetapi tidak menerbitkan apa pun');
    strict_1.default.match(newBranch[0], /kind:\s*MembershipChangeKind\.CREATE/, 'usulan baris NEW harus berjenis CREATE');
    strict_1.default.match(newBranch[0], /source:\s*MembershipChangeSource\.IMPORT/, 'usulan baris NEW harus bersumber IMPORT supaya ikut dipromosikan saat batch disetujui');
    strict_1.default.match(newBranch[0], /sourceImportRowId:\s*row\.id/, 'usulan harus tertaut ke baris impor asalnya supaya jejaknya lengkap');
    console.log('t08-import-service-contract: ok');
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
