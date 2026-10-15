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

import assert from 'node:assert/strict';
import { ImportRowClassification } from '@prisma/client';
import {
  countBlockingImportRows,
  detectImportBaselineDrift,
  detectImportContentDrift,
  hasBlockingImportRows,
  importPreviewExpiresAt,
  importRawValueKey,
  IMPORT_PREVIEW_TTL_MS,
  isImportPeriodReady,
  isImportPreviewExpired,
  isPreviewScopeCompatible,
  LARGE_IMPORT_ROW_THRESHOLD,
  matchImportIdentity,
  normalizeImportRawValue,
  planImportAliasPromotion,
  planImportBatchGate,
  planImportMappingDecisions,
  purgeRetentionDecision,
  resolveImportDivision,
  tallyImportRowCounts,
  toImportCountColumns,
  toImportRowCounts,
} from '../domain/membership-import';

const CATALOG = [
  { id: 'div-media', name: 'Media Komunikasi' },
  { id: 'div-pend', name: 'Pendidikan' },
  { id: 'div-ekraf', name: 'Ekonomi Kreatif' },
];

const main = async () => {
  /* ---------------- normalisasi nilai mentah ---------------- */

  assert.equal(normalizeImportRawValue('  Media   Komunikasi '), 'Media Komunikasi');
  assert.equal(normalizeImportRawValue('Media\tKomunikasi'), 'Media Komunikasi');
  assert.equal(normalizeImportRawValue(null), '');
  assert.equal(normalizeImportRawValue(undefined), '');
  assert.equal(normalizeImportRawValue(42), '42');
  assert.equal(importRawValueKey(' MEDKOM '), 'medkom');
  assert.equal(importRawValueKey('Medkom'), importRawValueKey('medkom'));

  /* ---------------- resolusi Divisi ---------------- */

  // 1. Nama resmi persis.
  const exact = resolveImportDivision({
    rawValue: 'Media Komunikasi',
    catalog: CATALOG,
  });
  assert.equal(exact.status, 'EXACT');
  assert.equal(exact.divisionId, 'div-media');

  // 2. Beda huruf besar/kecil dan spasi berlebih tetap nama resmi yang sama.
  const loose = resolveImportDivision({
    rawValue: '  media   KOMUNIKASI ',
    catalog: CATALOG,
  });
  assert.equal(loose.status, 'EXACT');
  assert.equal(loose.divisionId, 'div-media');

  // 3. Kosong berarti TANPA Divisi, dan itu sah.
  const blank = resolveImportDivision({ rawValue: '   ', catalog: CATALOG });
  assert.equal(blank.status, 'BLANK');
  assert.equal(blank.divisionId, null);

  // 4. Nilai nonempty yang tidak dikenal TIDAK menjadi kosong dan TIDAK ditebak.
  const unknown = resolveImportDivision({ rawValue: 'Medkom', catalog: CATALOG });
  assert.equal(unknown.status, 'UNKNOWN');
  assert.equal(unknown.divisionId, null);

  // 5. Tidak ada pencocokan sebagian / jarak edit.
  assert.equal(
    resolveImportDivision({ rawValue: 'Media', catalog: CATALOG }).status,
    'UNKNOWN',
  );
  assert.equal(
    resolveImportDivision({ rawValue: 'Media Komunikasii', catalog: CATALOG })
      .status,
    'UNKNOWN',
  );

  // 6. Alias scope yang sudah disetujui dipakai.
  const viaAlias = resolveImportDivision({
    rawValue: 'Medkom',
    catalog: CATALOG,
    aliases: [{ rawValue: 'Medkom', divisionId: 'div-media', scoped: true }],
  });
  assert.equal(viaAlias.status, 'ALIAS');
  assert.equal(viaAlias.divisionId, 'div-media');
  assert.equal(viaAlias.aliasScope, 'SCOPE');

  // 7. Alias yang menunjuk Divisi di LUAR katalog scope ini diabaikan:
  //    pemetaan tidak boleh bocor antar Komisariat–Periode.
  const foreignAlias = resolveImportDivision({
    rawValue: 'Medkom',
    catalog: CATALOG,
    aliases: [{ rawValue: 'Medkom', divisionId: 'div-lain', scoped: true }],
  });
  assert.equal(foreignAlias.status, 'UNKNOWN');

  // 8. Pilihan operator pada pratinjau menang atas alias (ia melihat berkasnya).
  const chosen = resolveImportDivision({
    rawValue: 'Medkom',
    catalog: CATALOG,
    aliases: [{ rawValue: 'Medkom', divisionId: 'div-pend', scoped: true }],
    mappings: [
      { rawValue: 'medkom', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
    ],
  });
  assert.equal(chosen.status, 'CHOSEN');
  assert.equal(chosen.divisionId, 'div-media');

  // 9. Nama resmi tetap menang atas pilihan operator: tidak ada yang bisa
  //    memetakan "Pendidikan" ke Divisi lain.
  const exactWins = resolveImportDivision({
    rawValue: 'Pendidikan',
    catalog: CATALOG,
    mappings: [
      { rawValue: 'Pendidikan', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
    ],
  });
  assert.equal(exactWins.status, 'EXACT');
  assert.equal(exactWins.divisionId, 'div-pend');

  /* ---------------- keputusan pemetaan ---------------- */

  const decisions = planImportMappingDecisions({
    rows: [
      { rawValue: 'Medkom', rowNumber: 2 },
      { rawValue: 'medkom ', rowNumber: 5 },
      { rawValue: 'Media Komunikasi', rowNumber: 3 },
      { rawValue: '', rowNumber: 4 },
      { rawValue: 'Humas', rowNumber: 6 },
    ],
    catalog: CATALOG,
  });
  assert.equal(decisions.length, 2);
  assert.deepEqual(
    decisions.map((item) => item.rawValue).sort(),
    ['Humas', 'Medkom'],
  );
  const medkom = decisions.find((item) => item.rawValue === 'Medkom')!;
  assert.deepEqual(medkom.rowNumbers, [2, 5], 'baris dengan nilai setara digabung');
  assert.equal(medkom.choices.length, CATALOG.length);

  /* ---------------- identitas: tidak menggabungkan orang ---------------- */

  const candidates = [
    { id: 'm1', name: 'Andi Pratama', studyProgram: 'Teknik Informatika' },
    { id: 'm2', name: 'andi pratama', studyProgram: 'teknik informatika' },
  ];
  const ambiguous = matchImportIdentity(
    { nama: 'Andi Pratama', prodi: 'Teknik Informatika' },
    candidates,
  );
  assert.equal(ambiguous.kind, 'AMBIGUOUS');
  assert.equal(ambiguous.membershipId, null);
  assert.equal(ambiguous.candidateCount, 2);

  const single = matchImportIdentity(
    { nama: 'Andi Pratama', prodi: 'Teknik Informatika' },
    [candidates[0]],
  );
  assert.equal(single.kind, 'ONE');
  assert.equal(single.membershipId, 'm1');

  const none = matchImportIdentity(
    { nama: 'Orang Baru', prodi: 'Manajemen' },
    candidates,
  );
  assert.equal(none.kind, 'NONE');
  assert.equal(none.membershipId, null);

  // Nama sama + prodi BEDA bukan orang yang sama.
  assert.equal(
    matchImportIdentity({ nama: 'Andi Pratama', prodi: 'Manajemen' }, candidates)
      .kind,
    'NONE',
  );

  /* ---------------- hitungan & penghalang ---------------- */

  const counts = tallyImportRowCounts([
    { classification: ImportRowClassification.NEW },
    { classification: ImportRowClassification.NEW },
    { classification: ImportRowClassification.UPDATED },
    { classification: ImportRowClassification.UNCHANGED },
    { classification: ImportRowClassification.INVALID },
    { classification: ImportRowClassification.AMBIGUOUS_MATCH },
    { classification: ImportRowClassification.DUPLICATE_IN_FILE },
  ]);
  assert.equal(counts.totalRows, 7);
  assert.equal(counts.newCount, 2);
  assert.equal(counts.updatedCount, 1);
  assert.equal(counts.unchangedCount, 1);
  assert.equal(counts.invalidCount, 1);
  assert.equal(counts.ambiguousCount, 1);
  assert.equal(counts.duplicateCount, 1);
  assert.equal(countBlockingImportRows(counts), 3);
  assert.equal(hasBlockingImportRows(counts), true);
  // UNCHANGED bukan masalah: baris tidak berubah bukan kesalahan.
  assert.equal(
    hasBlockingImportRows({ invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 }),
    false,
  );

  // Perjalanan bolak-balik domain ↔ kolom database tidak kehilangan angka.
  assert.deepEqual(toImportColumnRoundTrip(counts), toImportCountColumns(counts));

  /* ---------------- ketersediaan & kedaluwarsa ---------------- */

  assert.equal(isImportPeriodReady({ divisionCount: 3, lifecycleStatus: 'OPEN' }), true);
  assert.equal(isImportPeriodReady({ divisionCount: 0, lifecycleStatus: 'OPEN' }), false);
  assert.equal(isImportPeriodReady({ divisionCount: 2, lifecycleStatus: 'CLOSED' }), false);
  assert.equal(isImportPeriodReady({}), true, 'tanpa info Divisi tidak dipalsukan');

  assert.equal(
    isPreviewScopeCompatible(
      { commissariatId: 'c1', periodId: 'p1' },
      { commissariatId: 'c1', periodId: 'p1' },
    ),
    true,
  );
  assert.equal(
    isPreviewScopeCompatible(
      { commissariatId: 'c1', periodId: 'p1' },
      { commissariatId: 'c1', periodId: 'p2' },
    ),
    false,
  );
  assert.equal(
    isPreviewScopeCompatible(null, { commissariatId: 'c1', periodId: 'p1' }),
    false,
  );

  const created = new Date('2026-01-01T00:00:00.000Z');
  const expiresAt = importPreviewExpiresAt(created);
  assert.equal(expiresAt.getTime() - created.getTime(), IMPORT_PREVIEW_TTL_MS);
  assert.equal(
    isImportPreviewExpired({ expiresAt, now: new Date(created.getTime() + 1) }),
    false,
  );
  assert.equal(isImportPreviewExpired({ expiresAt, now: expiresAt }), true);

  /* ---------------- baseline: contentVersion, bukan updatedAt ---------------- */

  const live = {
    id: 'm1',
    contentVersion: 4,
    name: 'Andi',
    position: 'Anggota',
    studyProgram: 'Informatika',
    divisionId: 'div-media',
  };
  assert.equal(
    detectImportBaselineDrift({ baselineContentVersion: 4, current: live }).stale,
    false,
  );
  const drifted = detectImportBaselineDrift({ baselineContentVersion: 3, current: live });
  assert.equal(drifted.stale, true);
  assert.deepEqual(drifted.reasons, ['CONTENT_VERSION_CHANGED']);
  // Baseline yang TIDAK DIKETAHUI diperlakukan usang (fail closed).
  assert.equal(
    detectImportBaselineDrift({ baselineContentVersion: null, current: live }).stale,
    true,
  );
  // `updatedAt` sengaja bukan masukan: sebuah simpan draft menaikkannya tanpa
  // mengubah terbit, dan batch yang sehat tidak boleh ditandai usang karenanya.
  assert.equal(
    detectImportBaselineDrift({ baselineContentVersion: 4, current: live }).stale,
    false,
    'updatedAt tidak pernah ikut dihitung',
  );

  const contentDrift = detectImportContentDrift({
    snapshot: {
      name: 'Andi',
      position: 'Anggota',
      studyProgram: 'Informatika',
      divisionId: 'div-media',
    },
    current: live,
  });
  assert.equal(contentDrift.stale, false);
  assert.equal(
    detectImportContentDrift({
      snapshot: {
        name: 'Andi',
        position: 'Ketua',
        studyProgram: 'Informatika',
        divisionId: 'div-media',
      },
      current: live,
    }).stale,
    true,
  );

  /* ---------------- gerbang aksi batch ---------------- */

  const clean = { invalidCount: 0, ambiguousCount: 0, duplicateCount: 0 };
  const now = new Date('2026-01-01T00:00:00.000Z');
  const future = new Date(now.getTime() + 60_000);

  const ready = planImportBatchGate({
    status: 'PREVIEW_READY',
    expiresAt: future,
    counts: clean,
    now,
  });
  assert.equal(ready.canCommit, true);
  assert.equal(ready.canSubmit, false);
  assert.equal(ready.canApprove, false);
  assert.equal(ready.blockedBy, null);

  // Satu baris bermasalah memblokir SELURUH batch.
  const blockedRows = planImportBatchGate({
    status: 'PREVIEW_READY',
    expiresAt: future,
    counts: { invalidCount: 1, ambiguousCount: 0, duplicateCount: 0 },
    now,
  });
  assert.equal(blockedRows.canCommit, false);
  assert.equal(blockedRows.blockedBy, 'BLOCKING_ROWS');
  assert.match(blockedRows.message ?? '', /seluruhnya atau tidak sama sekali/);

  // Satu nilai Divisi yang belum dipetakan juga memblokir.
  const blockedMapping = planImportBatchGate({
    status: 'PREVIEW_READY',
    expiresAt: future,
    counts: clean,
    unresolvedDivisionValues: ['Medkom'],
    now,
  });
  assert.equal(blockedMapping.canCommit, false);
  assert.equal(blockedMapping.blockedBy, 'UNMAPPED_DIVISION');
  assert.match(blockedMapping.message ?? '', /Pilih Divisi resminya/);

  // Pratinjau kedaluwarsa menjelaskan bahwa pemetaan lama TIDAK dipakai ulang.
  const expired = planImportBatchGate({
    status: 'PREVIEW_READY',
    expiresAt: new Date(now.getTime() - 1),
    counts: clean,
    now,
  });
  assert.equal(expired.canCommit, false);
  assert.equal(expired.blockedBy, 'PREVIEW_EXPIRED');
  assert.match(expired.message ?? '', /pemetaan lama tidak dipakai ulang/i);

  // STALE menyuruh membuat pratinjau baru, bukan menyimpan.
  const stale = planImportBatchGate({
    status: 'STALE',
    expiresAt: future,
    counts: clean,
    now,
  });
  assert.equal(stale.canCommit, false);
  assert.equal(stale.blockedBy, 'PREVIEW_STALE');

  assert.equal(
    planImportBatchGate({ status: 'COMMITTED', expiresAt: future, counts: clean, now })
      .canSubmit,
    true,
  );
  assert.equal(
    planImportBatchGate({ status: 'SUBMITTED', expiresAt: future, counts: clean, now })
      .canApprove,
    true,
  );
  // APPROVED tidak menawarkan aksi apa pun lagi.
  const approved = planImportBatchGate({
    status: 'APPROVED',
    expiresAt: future,
    counts: clean,
    now,
  });
  assert.equal(approved.canCommit, false);
  assert.equal(approved.canSubmit, false);
  assert.equal(approved.canApprove, false);

  /* ---------------- promosi alias hanya pada persetujuan ---------------- */

  const promotions = planImportAliasPromotion({
    mappings: [
      { rawValue: 'Medkom', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
      { rawValue: ' medkom ', divisionId: 'div-media', divisionName: 'Media Komunikasi' },
      { rawValue: 'Humas', divisionId: 'div-luar-scope', divisionName: 'Luar' },
      { rawValue: '', divisionId: 'div-pend', divisionName: 'Pendidikan' },
    ],
    catalog: CATALOG,
  });
  assert.equal(promotions.length, 1);
  assert.equal(promotions[0].rawValue, 'Medkom');
  assert.equal(promotions[0].divisionId, 'div-media');
  assert.equal(promotions[0].kind, 'DIVISION');

  /* ---------------- retensi ---------------- */

  // Batch yang masih memuat pekerjaan hidup TIDAK PERNAH dibuang.
  assert.equal(purgeRetentionDecision({ status: 'SUBMITTED', hasLinkedProposal: false }), 'RETAIN_STATUS');
  assert.equal(purgeRetentionDecision({ status: 'COMMITTED', hasLinkedProposal: false }), 'RETAIN_STATUS');
  assert.equal(purgeRetentionDecision({ status: 'PREVIEW_READY', hasLinkedProposal: false }), 'RETAIN_STATUS');
  assert.equal(purgeRetentionDecision({ status: 'STALE', hasLinkedProposal: false }), 'RETAIN_STATUS');
  // Riwayat keputusan menang atas retensi, apa pun statusnya.
  assert.equal(purgeRetentionDecision({ status: 'APPROVED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
  assert.equal(purgeRetentionDecision({ status: 'REJECTED', hasLinkedProposal: true }), 'RETAIN_PROPOSAL');
  // Hanya batch lama tanpa usulan yang benar-benar dibuang.
  assert.equal(purgeRetentionDecision({ status: 'APPROVED', hasLinkedProposal: false }), 'PURGE');
  assert.equal(purgeRetentionDecision({ status: 'EXPIRED', hasLinkedProposal: false }), 'PURGE');
  assert.equal(purgeRetentionDecision({ status: 'FAILED', hasLinkedProposal: false }), 'PURGE');
  assert.equal(purgeRetentionDecision({ status: 'REJECTED', hasLinkedProposal: false }), 'PURGE');

  /* ---------------- ambang batch besar ---------------- */

  assert.equal(LARGE_IMPORT_ROW_THRESHOLD, 100);
  assert.equal(
    planImportBatchGate({
      status: 'PREVIEW_READY',
      expiresAt: future,
      counts: clean,
      now,
    }).canCommit,
    true,
    'ambang baris besar bukan urusan gerbang ini: konfirmasi backup diperiksa terpisah',
  );

  console.log('t08-import-mapping: ok');
};

/** Bantu: pastikan penerjemahan hitungan bolak-balik tidak kehilangan angka. */
const toImportColumnRoundTrip = (counts: ReturnType<typeof tallyImportRowCounts>) => {
  const domain = toImportRowCounts(toImportCountColumns(counts));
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
