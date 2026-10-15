"use strict";
/*
 * T08 / #122 — resolusi Divisi, pemetaan eksplisit, dan gerbang batch.
 *
 * Domain murni: tanpa database, tanpa Express, tanpa MySQL. Setiap kasus di
 * sini menjaga satu janji yang disebut ticket:
 *
 *   - nama resmi yang sama dikenali (termasuk beda huruf besar/kecil & spasi);
 *   - nilai nonempty yang tidak dikenal TIDAK PERNAH menjadi Divisi kosong dan
 *     tidak pernah ditebak;
 *   - anggota tanpa Divisi tetap sah;
 *   - alias hanya berlaku pada scope-nya;
 *   - satu baris bermasalah membatalkan SELURUH batch;
 *   - staleness memakai `contentVersion`, bukan `updatedAt`.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const membership_import_1 = require("../domain/membership-import");
const CATALOG = [
    { id: 'div-media', name: 'Media Komunikasi' },
    { id: 'div-pend', name: 'Pendidikan' },
    { id: 'div-ekraf', name: 'Ekonomi Kreatif' },
];
const main = async () => {
    /* ---------------- normalisasi nilai mentah ---------------- */
    strict_1.default.equal((0, membership_import_1.normalizeImportRawValue)('  Media   Komunikasi '), 'Media Komunikasi');
    strict_1.default.equal((0, membership_import_1.normalizeImportRawValue)('Media\tKomunikasi'), 'Media Komunikasi');
    strict_1.default.equal((0, membership_import_1.normalizeImportRawValue)(null), '');
    strict_1.default.equal((0, membership_import_1.normalizeImportRawValue)(undefined), '');
    strict_1.default.equal((0, membership_import_1.normalizeImportRawValue)(42), '42');
    strict_1.default.equal((0, membership_import_1.importRawValueKey)(' MEDKOM '), 'medkom');
    strict_1.default.equal((0, membership_import_1.importRawValueKey)('Medkom'), (0, membership_import_1.importRawValueKey)('medkom'));
    /* ---------------- resolusi Divisi ---------------- */
    // 1. Nama resmi persis.
    const exact = (0, membership_import_1.resolveImportDivision)({
        rawValue: 'Media Komunikasi',
        catalog: CATALOG,
    });
    strict_1.default.equal(exact.status, 'EXACT');
    strict_1.default.equal(exact.divisionId, 'div-media');
    // 2. Beda huruf besar/kecil dan spasi berlebih tetap nama resmi yang sama.
    const loose = (0, membership_import_1.resolveImportDivision)({
        rawValue: '  media   KOMUNIKASI ',
        catalog: CATALOG,
    });
    strict_1.default.equal(loose.status, 'EXACT');
    strict_1.default.equal(loose.divisionId, 'div-media');
    // 3. Kosong berarti TANPA Divisi, dan itu sah.
    const blank = (0, membership_import_1.resolveImportDivision)({ rawValue: '   ', catalog: CATALOG });
    strict_1.default.equal(blank.status, 'BLANK');
    strict_1.default.equal(blank.divisionId, null);
    // 4. Nilai nonempty yang tidak dikenal TIDAK menjadi kosong dan TIDAK ditebak.
    const unknown = (0, membership_import_1.resolveImportDivision)({ rawValue: 'Medkom', catalog: CATALOG });
    strict_1.default.equal(unknown.status, 'UNKNOWN');
    strict_1.default.equal(unknown.divisionId, null);
    // 5. Tidak ada pencocokan sebagian / jarak edit.
    strict_1.default.equal((0, membership_import_1.resolveImportDivision)({ rawValue: 'Media', catalog: CATALOG }).status, 'UNKNOWN');
    strict_1.default.equal((0, membership_import_1.resolveImportDivision)({ rawValue: 'Media Komunikasii', catalog: CATALOG })
        .status, 'UNKNOWN');
    // 6. Alias scope yang sudah disetujui dipakai.
    const viaAlias = (0, membership_import_1.resolveImportDivision)({
        rawValue: 'Medkom',
        catalog: CATALOG,
        aliases: [{ rawValue: 'Medkom', divisionId: 'div-media', scoped: true }],
    });
    strict_1.default.equal(viaAlias.status, 'ALIAS');
    strict_1.default.equal(viaAlias.divisionId, 'div-media');
    strict_1.default.equal(viaAlias.aliasScope, 'SCOPE');
    // 7. Alias yang menunjuk Divisi di LUAR katalog scope ini diabaikan:
    //    pemetaan tidak boleh bocor antar Komisariat–Periode.
    const foreignAlias = (0, membership_import_1.resolveImportDivision)({
        rawValue: 'Medkom',
        catalog: CATALOG,
        aliases: [{ rawValue: 'Medkom', divisionId: 'div-lain', scoped: true }],
    });
    strict_1.default.equal(foreignAlias.status, 'UNKNOWN');
    // 8. Pilihan operator pada pratinjau menang atas alias (ia melihat berkasnya).
    const chosen = (0, membership_import_1.resolveImportDivision)({
        rawValue: 'Medkom',
        catalog: CATALOG,
        aliases: [{ rawValue: 'Medkom', divisionId: 'div-pend', scoped: true }],
        mappings: [
            { rawValue: 'medkom', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
        ],
    });
    strict_1.default.equal(chosen.status, 'CHOSEN');
    strict_1.default.equal(chosen.divisionId, 'div-media');
    // 9. Nama resmi tetap menang atas pilihan operator: tidak ada yang bisa
    //    memetakan "Pendidikan" ke Divisi lain.
    const exactWins = (0, membership_import_1.resolveImportDivision)({
        rawValue: 'Pendidikan',
        catalog: CATALOG,
        mappings: [
            { rawValue: 'Pendidikan', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
        ],
    });
    strict_1.default.equal(exactWins.status, 'EXACT');
    strict_1.default.equal(exactWins.divisionId, 'div-pend');
    /* ---------------- keputusan pemetaan ---------------- */
    const decisions = (0, membership_import_1.planImportMappingDecisions)({
        rows: [
            { rawValue: 'Medkom', rowNumber: 2 },
            { rawValue: 'medkom ', rowNumber: 5 },
            { rawValue: 'Media Komunikasi', rowNumber: 3 },
            { rawValue: '', rowNumber: 4 },
            { rawValue: 'Humas', rowNumber: 6 },
        ],
        catalog: CATALOG,
    });
    strict_1.default.equal(decisions.length, 2);
    strict_1.default.deepEqual(decisions.map((item) => item.rawValue).sort(), ['Humas', 'Medkom']);
    const medkom = decisions.find((item) => item.rawValue === 'Medkom');
    strict_1.default.deepEqual(medkom.rowNumbers, [2, 5], 'baris dengan nilai setara digabung');
    strict_1.default.equal(medkom.choices.length, CATALOG.length);
    /* ---------------- identitas: tidak menggabungkan orang ---------------- */
    const candidates = [
        { id: 'm1', name: 'Andi Pratama', studyProgram: 'Teknik Informatika' },
        { id: 'm2', name: 'andi pratama', studyProgram: 'teknik informatika' },
    ];
    const ambiguous = (0, membership_import_1.matchImportIdentity)({ nama: 'Andi Pratama', prodi: 'Teknik Informatika' }, candidates);
    strict_1.default.equal(ambiguous.kind, 'AMBIGUOUS');
    strict_1.default.equal(ambiguous.membershipId, null);
    strict_1.default.equal(ambiguous.candidateCount, 2);
    const single = (0, membership_import_1.matchImportIdentity)({ nama: 'Andi Pratama', prodi: 'Teknik Informatika' }, [candidates[0]]);
    strict_1.default.equal(single.kind, 'ONE');
    strict_1.default.equal(single.membershipId, 'm1');
    const none = (0, membership_import_1.matchImportIdentity)({ nama: 'Orang Baru', prodi: 'Manajemen' }, candidates);
    strict_1.default.equal(none.kind, 'NONE');
    strict_1.default.equal(none.membershipId, null);
    // Nama sama + prodi BEDA bukan orang yang sama.
    strict_1.default.equal((0, membership_import_1.matchImportIdentity)({ nama: 'Andi Pratama', prodi: 'Manajemen' }, candidates)
        .kind, 'NONE');
    /* ---------------- hitungan & penghalang ---------------- */
    const counts = (0, membership_import_1.tallyImportRowCounts)([
        { classification: client_1.ImportRowClassification.NEW },
        { classification: client_1.ImportRowClassification.NEW },
        { classification: client_1.ImportRowClassification.UPDATED },
        { classification: client_1.ImportRowClassification.UNCHANGED },
        { classification: client_1.ImportRowClassification.INVALID },
        { classification: client_1.ImportRowClassification.AMBIGUOUS_MATCH },
        { classification: client_1.ImportRowClassification.DUPLICATE_IN_FILE },
    ]);
    strict_1.default.equal(counts.totalRows, 7);
    strict_1.default.equal(counts.newCount, 2);
    strict_1.default.equal(counts.updatedCount, 1);
    strict_1.default.equal(counts.unchangedCount, 1);
    strict_1.default.equal(counts.invalidCount, 1);
    strict_1.default.equal(counts.ambiguousCount, 1);
    strict_1.default.equal(counts.duplicateCount, 1);
    strict_1.default.equal((0, membership_import_1.countBlockingImportRows)(counts), 3);
    strict_1.default.equal((0, membership_import_1.hasBlockingImportRows)(counts), true);
    // UNCHANGED bukan masalah: baris tidak berubah bukan kesalahan.
    strict_1.default.equal((0, membership_import_1.hasBlockingImportRows)({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }), false);
    // Perjalanan bolak-balik domain ↔ kolom database tidak kehilangan angka.
    strict_1.default.deepEqual(toImportColumnRoundTrip(counts), (0, membership_import_1.toImportCountColumns)(counts));
    /* ---------------- ketersediaan & kedaluwarsa ---------------- */
    strict_1.default.equal((0, membership_import_1.isImportPeriodReady)({ divisionCount: 3, lifecycleStatus: 'OPEN' }), true);
    strict_1.default.equal((0, membership_import_1.isImportPeriodReady)({ divisionCount: 0, lifecycleStatus: 'OPEN' }), false);
    strict_1.default.equal((0, membership_import_1.isImportPeriodReady)({ divisionCount: 2, lifecycleStatus: 'CLOSED' }), false);
    strict_1.default.equal((0, membership_import_1.isImportPeriodReady)({}), true, 'tanpa info Divisi tidak dipalsukan');
    strict_1.default.equal((0, membership_import_1.isPreviewScopeCompatible)({ commissariatId: 'c1', periodId: 'p1' }, { commissariatId: 'c1', periodId: 'p1' }), true);
    strict_1.default.equal((0, membership_import_1.isPreviewScopeCompatible)({ commissariatId: 'c1', periodId: 'p1' }, { commissariatId: 'c1', periodId: 'p2' }), false);
    strict_1.default.equal((0, membership_import_1.isPreviewScopeCompatible)(null, { commissariatId: 'c1', periodId: 'p1' }), false);
    const created = new Date('2026-01-01T00:00:00.000Z');
    const expiresAt = (0, membership_import_1.importPreviewExpiresAt)(created);
    strict_1.default.equal(expiresAt.getTime() - created.getTime(), membership_import_1.IMPORT_PREVIEW_TTL_MS);
    strict_1.default.equal((0, membership_import_1.isImportPreviewExpired)({ expiresAt, now: new Date(created.getTime() + 1) }), false);
    strict_1.default.equal((0, membership_import_1.isImportPreviewExpired)({ expiresAt, now: expiresAt }), true);
    /* ---------------- baseline: contentVersion, bukan updatedAt ---------------- */
    const live = {
        id: 'm1',
        contentVersion: 4,
        name: 'Andi',
        position: 'Anggota',
        studyProgram: 'Informatika',
        divisionId: 'div-media',
    };
    strict_1.default.equal((0, membership_import_1.detectImportBaselineDrift)({ baselineContentVersion: 4, current: live }).stale, false);
    const drifted = (0, membership_import_1.detectImportBaselineDrift)({ baselineContentVersion: 3, current: live });
    strict_1.default.equal(drifted.stale, true);
    strict_1.default.deepEqual(drifted.reasons, ['CONTENT_VERSION_CHANGED']);
    // Baseline yang TIDAK DIKETAHUI diperlakukan usang (fail closed).
    strict_1.default.equal((0, membership_import_1.detectImportBaselineDrift)({ baselineContentVersion: null, current: live }).stale, true);
    // `updatedAt` sengaja bukan masukan: sebuah simpan draft menaikkannya tanpa
    // mengubah terbit, dan batch yang sehat tidak boleh ditandai usang karenanya.
    strict_1.default.equal((0, membership_import_1.detectImportBaselineDrift)({ baselineContentVersion: 4, current: live }).stale, false, 'updatedAt tidak pernah ikut dihitung');
    const contentDrift = (0, membership_import_1.detectImportContentDrift)({
        snapshot: {
            name: 'Andi',
            position: 'Anggota',
            studyProgram: 'Informatika',
            divisionId: 'div-media',
        },
        current: live,
    });
    strict_1.default.equal(contentDrift.stale, false);
    strict_1.default.equal((0, membership_import_1.detectImportContentDrift)({
        snapshot: {
            name: 'Andi',
            position: 'Ketua',
            studyProgram: 'Informatika',
            divisionId: 'div-media',
        },
        current: live,
    }).stale, true);
    /* ---------------- gerbang aksi batch ---------------- */
    const clean = { invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 };
    const now = new Date('2026-01-01T00:00:00.000Z');
    const future = new Date(now.getTime() + 60000);
    const ready = (0, membership_import_1.planImportBatchGate)({
        status: 'PREVIEW_READY',
        expiresAt: future,
        counts: clean,
        now,
    });
    strict_1.default.equal(ready.canCommit, true);
    strict_1.default.equal(ready.canSubmit, false);
    strict_1.default.equal(ready.canApprove, false);
    strict_1.default.equal(ready.blockedBy, null);
    // Satu baris bermasalah memblokir SELURUH batch.
    const blockedRows = (0, membership_import_1.planImportBatchGate)({
        status: 'PREVIEW_READY',
        expiresAt: future,
        counts: { invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 },
        now,
    });
    strict_1.default.equal(blockedRows.canCommit, false);
    strict_1.default.equal(blockedRows.blockedBy, 'BLOCKING_ROWS');
    strict_1.default.match(blockedRows.message ?? '', /seluruhnya atau tidak sama sekali/);
    // Satu nilai Divisi yang belum dipetakan juga memblokir.
    const blockedMapping = (0, membership_import_1.planImportBatchGate)({
        status: 'PREVIEW_READY',
        expiresAt: future,
        counts: clean,
        unresolvedDivisionValues: ['Medkom'],
        now,
    });
    strict_1.default.equal(blockedMapping.canCommit, false);
    strict_1.default.equal(blockedMapping.blockedBy, 'UNMAPPED_DIVISION');
    strict_1.default.match(blockedMapping.message ?? '', /Pilih Divisi resminya/);
    // Pratinjau kedaluwarsa menjelaskan bahwa pemetaan lama TIDAK dipakai ulang.
    const expired = (0, membership_import_1.planImportBatchGate)({
        status: 'PREVIEW_READY',
        expiresAt: new Date(now.getTime() - 1),
        counts: clean,
        now,
    });
    strict_1.default.equal(expired.canCommit, false);
    strict_1.default.equal(expired.blockedBy, 'PREVIEW_EXPIRED');
    strict_1.default.match(expired.message ?? '', /pemetaan lama tidak dipakai ulang/i);
    // STALE menyuruh membuat pratinjau baru, bukan menyimpan.
    const stale = (0, membership_import_1.planImportBatchGate)({
        status: 'STALE',
        expiresAt: future,
        counts: clean,
        now,
    });
    strict_1.default.equal(stale.canCommit, false);
    strict_1.default.equal(stale.blockedBy, 'PREVIEW_STALE');
    strict_1.default.equal((0, membership_import_1.planImportBatchGate)({ status: 'COMMITTED', expiresAt: future, counts: clean, now })
        .canSubmit, true);
    strict_1.default.equal((0, membership_import_1.planImportBatchGate)({ status: 'SUBMITTED', expiresAt: future, counts: clean, now })
        .canApprove, true);
    // APPROVED tidak menawarkan aksi apa pun lagi.
    const approved = (0, membership_import_1.planImportBatchGate)({
        status: 'APPROVED',
        expiresAt: future,
        counts: clean,
        now,
    });
    strict_1.default.equal(approved.canCommit, false);
    strict_1.default.equal(approved.canSubmit, false);
    strict_1.default.equal(approved.canApprove, false);
    /* ---------------- promosi alias hanya pada persetujuan ---------------- */
    const promotions = (0, membership_import_1.planImportAliasPromotion)({
        mappings: [
            { rawValue: 'Medkom', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
            { rawValue: ' medkom ', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
            { rawValue: 'Humas', divisionId: 'div-luar-scope', divisionName: 'Luar' },
            { rawValue: '', divisionId: 'div-pend', divisionName: 'Pendidikan' },
        ],
        catalog: CATALOG,
    });
    strict_1.default.equal(promotions.length, 1);
    strict_1.default.equal(promotions[0].rawValue, 'Medkom');
    strict_1.default.equal(promotions[0].divisionId, 'div-media');
    strict_1.default.equal(promotions[0].kind, 'DIVISION');
    /* ---------------- retensi ---------------- */
    // Batch yang masih memuat pekerjaan hidup TIDAK PERNAH dibuang.
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'SUBMITTED', hasLinkedProposal: false }), 'RETAIN_STATUS');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'COMMITTED', hasLinkedProposal: false }), 'RETAIN_STATUS');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'PREVIEW_READY', hasLinkedProposal: false }), 'RETAIN_STATUS');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'STALE', hasLinkedProposal: false }), 'RETAIN_STATUS');
    // Riwayat keputusan menang atas retensi, apa pun statusnya.
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'APPROVED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'REJECTED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
    // Hanya batch lama tanpa usulan yang benar-benar dibuang.
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'APPROVED', hasLinkedProposal: false }), 'PURGE');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'EXPIRED', hasLinkedProposal: false }), 'PURGE');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'FAILED', hasLinkedProposal: false }), 'PURGE');
    strict_1.default.equal((0, membership_import_1.purgeRetentionDecision)({ status: 'REJECTED', hasLinkedProposal: false }), 'PURGE');
    /* ---------------- ambang batch besar ---------------- */
    strict_1.default.equal(membership_import_1.LARGE_IMPORT_ROW_THRESHOLD, 100);
    strict_1.default.equal((0, membership_import_1.planImportBatchGate)({
        status: 'PREVIEW_READY',
        expiresAt: future,
        counts: clean,
        now,
    }).canCommit, true, 'ambang baris besar bukan urusan gerbang ini: konfirmasi backup diperiksa terpisah');
    console.log('t08-import-mapping: ok');
};
/** Bantu: pastikan penerjemahan hitungan bolak-balik tidak kehilangan angka. */
const toImportColumnRoundTrip = (counts) => {
    const domain = (0, membership_import_1.toImportRowCounts)((0, membership_import_1.toImportCountColumns)(counts));
    return {
        newCount: domain.newCount,
        updatedCount: domain.updatedCount,
        unchangedCount: domain.unchangedCount,
        invalidCount: domain.invalidCount,
        ambiguousCount: domain.ambiguousCount,
        duplicateCount: domain.duplicateCount,
    };
};
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
