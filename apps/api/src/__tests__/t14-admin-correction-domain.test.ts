import assert from 'node:assert/strict';
import {
  ADMIN_CORRECTION_ACTIONS,
  ADMIN_CORRECTION_AUTHORITY,
  ADMIN_CORRECTION_ENTITY,
  ADMIN_CORRECTION_KINDS,
  ADMIN_CORRECTION_OUTCOMES,
  ADMIN_CORRECTION_REQUIRED_LIFECYCLE,
  CORRECTION_REASON_MAX,
  CORRECTION_REASON_MIN,
  CORRECTION_REQUIRED_PUBLICATION,
  CORRECTION_SUMMARY_TEXT_MAX,
  CORRECTION_TARGET_ENTITY,
  CorrectionMetadataUnsafeError,
  assertCorrectionMetadataSafe,
  awardeeCorrectionBaseline,
  changedCorrectionRows,
  correctionAuditDiff,
  correctionBaselineMatches,
  correctionDiffSummary,
  correctionMediaDiffRows,
  correctionMediaSummary,
  decideAdminCorrectionMutation,
  decideAdminCorrectionStart,
  findAdminCorrectionRecord,
  isAdminCorrectionKind,
  normalizeCorrectionReason,
  programCorrectionBaseline,
  reduceAdminCorrectionEvents,
  summarizeCorrectionFields,
  summarizeCorrectionText,
  type AdminCorrectionEventRow,
  type CorrectionDiffRow,
} from '../domain/admin-correction';

/*
 * Domain murni koreksi Admin periode tertutup (T14 / issue #128).
 *
 * Berkas ini TIDAK menyentuh database: seluruh keputusan yang paling mahal
 * akibatnya diuji sebagai fungsi murni. Yang dibuktikan di sini adalah
 * acceptance criteria yang dapat dinyatakan tanpa runtime:
 *
 *  - alasan koreksi wajib, tidak kosong, cukup panjang, dan bebas kredensial;
 *  - hanya ADMIN_GLOBAL yang boleh memulai/menyimpan/menerapkan;
 *  - hanya Periode CLOSED yang boleh dikoreksi;
 *  - hanya record yang SUDAH PERNAH terbit yang boleh dikoreksi;
 *  - baseline yang usang menjadi konflik, bukan penimpaan diam-diam;
 *  - koreksi yang sudah diterapkan bersifat final (tidak ada undo);
 *  - record koreksi dapat direkonstruksi dari peristiwa audit;
 *  - metadata audit tidak pernah memuat kredensial atau kunci storage privat.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu oleh koordinator.
 */

/* -------------------------------------------------------------------------- */
/* 1. Alasan koreksi: wajib, tidak kosong, bebas kredensial                   */
/* -------------------------------------------------------------------------- */

const VALID_REASON = 'Nama Awardee salah eja dibandingkan SK kepengurusan.';

assert.equal(
  normalizeCorrectionReason(`  ${VALID_REASON}  `),
  VALID_REASON,
  'alasan yang sah dikembalikan dalam bentuk terpangkas',
);

for (const [label, value] of [
  ['undefined', undefined],
  ['null', null],
  ['string kosong', ''],
  ['spasi saja', '     '],
  ['tab dan baris baru', '\n\t  \r\n'],
  ['bukan string', 12345],
  ['objek', { reason: 'x' }],
] as const) {
  assert.throws(
    () => normalizeCorrectionReason(value),
    (error: unknown) => {
      const api = error as { status?: number; code?: string; fields?: Record<string, string[]> };
      assert.equal(api.status, 400, `alasan ${label} harus ditolak sebagai 400`);
      assert.equal(api.code, 'VALIDATION_ERROR', `alasan ${label} harus VALIDATION_ERROR`);
      assert.deepEqual(
        api.fields?.reason,
        ['REQUIRED'],
        `alasan ${label} harus menandai field reason sebagai REQUIRED`,
      );
      return true;
    },
  );
}

/*
 * Alasan satu kata ditolak: "salah" tidak dapat dipakai memeriksa keputusan
 * setahun kemudian, dan itulah satu-satunya guna record ini.
 */
assert.throws(
  () => normalizeCorrectionReason('salah'),
  (error: unknown) => {
    const api = error as { status?: number; fields?: Record<string, string[]> };
    assert.equal(api.status, 400);
    assert.deepEqual(api.fields?.reason, [`MIN_${CORRECTION_REASON_MIN}`]);
    return true;
  },
  'alasan lebih pendek dari batas minimum harus ditolak',
);

assert.equal(
  normalizeCorrectionReason('a'.repeat(CORRECTION_REASON_MIN)).length,
  CORRECTION_REASON_MIN,
  'alasan tepat pada batas minimum diterima',
);

assert.throws(
  () => normalizeCorrectionReason('a'.repeat(CORRECTION_REASON_MAX + 1)),
  (error: unknown) => {
    const api = error as { status?: number; fields?: Record<string, string[]> };
    assert.equal(api.status, 400);
    assert.deepEqual(api.fields?.reason, [`MAX_${CORRECTION_REASON_MAX}`]);
    return true;
  },
  'alasan melebihi batas maksimum harus ditolak',
);

/*
 * Kredensial DITOLAK, bukan disimpan diam-diam: alasan ikut ke audit, dan
 * operator yang buru-buru dapat menempelkan kata sandi sementara ke dalamnya.
 */
const SECRET_REASONS: Array<[string, string]> = [
  ['kata sandi eksplisit', 'Perbaikan nama; password: Rahasia123'],
  ['kata sandi Indonesia', 'Perbaikan nama, kata sandi = Rahasia123'],
  ['token', 'Sinkronisasi ulang karena token=abcd1234'],
  ['bearer', 'Perbaikan data. Authorization: Bearer zzzz9999'],
  ['api key', 'Perbaikan data api_key=abcdef123456'],
  ['private key', 'Perbaikan data private-key=abcdef123456'],
  ['JWT', 'Perbaikan data eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0'],
  ['hex panjang', 'Perbaikan data 0123456789abcdef0123456789abcdef'],
  ['nama cookie sesi', 'Perbaikan data genbi_cms_session bocor'],
];

for (const [label, reason] of SECRET_REASONS) {
  assert.throws(
    () => normalizeCorrectionReason(reason),
    (error: unknown) => {
      const api = error as { status?: number; code?: string; fields?: Record<string, string[]> };
      assert.equal(api.status, 400, `alasan dengan ${label} harus ditolak`);
      assert.equal(api.code, 'VALIDATION_ERROR');
      assert.ok(
        (api.fields?.reason?.[0] ?? '').length > 0,
        `alasan dengan ${label} harus menamai alasan tolakannya`,
      );
      return true;
    },
    `alasan yang memuat ${label} tidak boleh diterima`,
  );
}

/* Alasan operasional biasa tetap diterima. */
for (const reason of [
  'Perbaikan nama sesuai SK kepengurusan yang benar.',
  'Divisi dipindahkan karena surat keputusan revisi kedua.',
  'Judul program kerja salah ketik pada laporan tahunan.',
]) {
  assert.equal(normalizeCorrectionReason(reason), reason, `alasan operasional harus diterima: ${reason}`);
}

/* -------------------------------------------------------------------------- */
/* 2. Metadata audit tidak pernah memuat kredensial / kunci privat            */
/* -------------------------------------------------------------------------- */

assertCorrectionMetadataSafe({
  kind: 'AWARDEE',
  reason: VALID_REASON,
  scope: { periodLabel: '2025/2026' },
  diff: [{ field: 'name', before: 'A', after: 'B', changed: true }],
});

for (const key of [
  'password',
  'passwordHash',
  'temporaryPassword',
  'token',
  'tokenHash',
  'accessToken',
  'secret',
  'apiKey',
  'api_key',
  'privateKey',
  'ciphertext',
  'encryptionKey',
  'credential',
  'credentials',
  'storageKey',
  'otp',
]) {
  assert.throws(
    () => assertCorrectionMetadataSafe({ nested: { [key]: 'value' } }),
    (error: unknown) => error instanceof CorrectionMetadataUnsafeError,
    `metadata dengan kunci ${key} harus gagal keras, bukan dibersihkan diam-diam`,
  );
}

assert.throws(
  () => assertCorrectionMetadataSafe({ diff: [{ field: 'x', storageKey: 'private/program/a.pdf' }] }),
  (error: unknown) => error instanceof CorrectionMetadataUnsafeError,
  'kunci terlarang di dalam array harus ikut ditolak',
);
assert.throws(
  () => assertCorrectionMetadataSafe({ a: { b: { c: { storageKey: 'x' } } } }),
  (error: unknown) => error instanceof CorrectionMetadataUnsafeError,
  'kunci terlarang pada objek bersarang harus ikut ditolak',
);

/* Pesan galat menamai jalurnya supaya dapat diperbaiki, bukan sekadar gagal. */
assert.throws(
  () => assertCorrectionMetadataSafe({ nested: { storageKey: 'x' } }),
  (error: unknown) => {
    assert.match((error as Error).message, /nested\.storageKey/);
    return true;
  },
);

/* -------------------------------------------------------------------------- */
/* 3. Gerbang "mulai koreksi"                                                 */
/* -------------------------------------------------------------------------- */

const PERIOD_ID = '11111111-1111-4111-8111-111111111111';
const COMMISSARIAT_ID = 'kom-its';
const TARGET_ID = '33333333-3333-4333-8333-333333333333';
const BASELINE = awardeeCorrectionBaseline(7);

const closedPeriod = {
  id: PERIOD_ID,
  commissariatId: COMMISSARIAT_ID,
  lifecycleStatus: ADMIN_CORRECTION_REQUIRED_LIFECYCLE,
};

const publishedAwardee = {
  id: TARGET_ID,
  commissariatId: COMMISSARIAT_ID,
  periodId: PERIOD_ID,
  publicationStatus: CORRECTION_REQUIRED_PUBLICATION,
  currentBaselineVersion: BASELINE,
};

const startGate = (
  overrides: Partial<Parameters<typeof decideAdminCorrectionStart>[0]> = {},
) =>
  decideAdminCorrectionStart({
    actorRole: ADMIN_CORRECTION_AUTHORITY,
    kind: 'AWARDEE',
    period: closedPeriod,
    requestedCommissariatId: COMMISSARIAT_ID,
    target: publishedAwardee,
    requestedBaselineVersion: BASELINE,
    ...overrides,
  });

assert.deepEqual(startGate(), { ok: true }, 'Admin Global pada periode tertutup dan target terbit boleh mulai');

/*
 * Sekretaris DITOLAK pada gerbang pertama — sebelum bentuk payload dinilai —
 * sehingga keberadaan data tidak bocor lewat pesan validasi.
 */
for (const role of ['SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI', '', 'admin_global', 'SUPER_ADMIN']) {
  const decision = startGate({ actorRole: role });
  assert.equal(decision.ok, false, `peran ${role} tidak boleh memulai koreksi`);
  if (decision.ok) continue;
  assert.equal(decision.status, 403, `peran ${role} harus menerima 403`);
  assert.equal(decision.code, 'FORBIDDEN');
}

/* Periode harus NYATA dan harus CLOSED. */
const noPeriod = startGate({ period: null });
assert.equal(noPeriod.ok, false);
if (!noPeriod.ok) assert.equal(noPeriod.status, 404, 'periode tidak ada harus 404, bukan 403');

const openPeriod = startGate({ period: { ...closedPeriod, lifecycleStatus: 'OPEN' } });
assert.equal(openPeriod.ok, false, 'periode terbuka tidak boleh menerima koreksi');
if (!openPeriod.ok) {
  assert.equal(openPeriod.status, 409);
  assert.equal(openPeriod.code, 'CONFLICT');
  assert.match(openPeriod.message, /review biasa/i, 'pesan harus menunjuk alur yang benar');
}

const unknownLifecycle = startGate({ period: { ...closedPeriod, lifecycleStatus: 'ARCHIVED' } });
assert.equal(unknownLifecycle.ok, false, 'status lifecycle yang tidak dikenal tidak boleh lolos');

/* Komisariat yang disebut klien tidak boleh menggantikan Komisariat Periode. */
const wrongCommissariat = startGate({ requestedCommissariatId: 'kom-unair' });
assert.equal(wrongCommissariat.ok, false);
if (!wrongCommissariat.ok)
  assert.equal(wrongCommissariat.status, 404, 'komisariat yang tidak cocok harus 404 (non-disclosure)');

/* Target harus ada dan berada di scope Periode yang sudah diverifikasi. */
const noTarget = startGate({ target: null });
assert.equal(noTarget.ok, false);
if (!noTarget.ok) assert.equal(noTarget.status, 404);

for (const [label, target] of [
  ['komisariat berbeda', { ...publishedAwardee, commissariatId: 'kom-unair' }],
  ['periode berbeda', { ...publishedAwardee, periodId: '22222222-2222-4222-8222-222222222222' }],
  ['periode null', { ...publishedAwardee, periodId: null }],
] as const) {
  const decision = startGate({ target });
  assert.equal(decision.ok, false, `target dengan ${label} tidak boleh dikoreksi`);
  if (!decision.ok) assert.equal(decision.status, 404, `target dengan ${label} harus 404`);
}

/*
 * INTI acceptance criterion "record yang belum pernah terbit tidak terbit
 * otomatis": karena promosi T07 selalu menulis PUBLISHED, target yang belum
 * terbit akan terbit hanya karena dikoreksi. Gerbang ini yang mencegahnya.
 */
for (const status of ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ARCHIVED']) {
  const decision = startGate({ target: { ...publishedAwardee, publicationStatus: status } });
  assert.equal(decision.ok, false, `target berstatus ${status} tidak boleh dikoreksi`);
  if (!decision.ok) {
    assert.equal(decision.status, 409, `target berstatus ${status} harus 409`);
    assert.match(
      decision.message,
      /belum pernah terbit/i,
      'pesan harus menyatakan bahwa koreksi tidak menerbitkan record baru',
    );
  }
}

/* Baseline usang = konflik yang dapat dipulihkan, bukan penimpaan diam-diam. */
for (const [label, requested] of [
  ['kosong', ''],
  ['berbeda', awardeeCorrectionBaseline(8)],
  ['jenis token lain', programCorrectionBaseline(new Date('2026-01-01T00:00:00.000Z'))],
  ['bukan string', undefined as unknown as string],
] as const) {
  const decision = startGate({ requestedBaselineVersion: requested });
  assert.equal(decision.ok, false, `baseline ${label} harus ditolak`);
  if (!decision.ok) {
    assert.equal(decision.status, 409, `baseline ${label} harus 409`);
    assert.match(decision.message, /sudah berubah/i);
  }
}

/* -------------------------------------------------------------------------- */
/* 4. Gerbang "simpan / terapkan / batalkan"                                  */
/* -------------------------------------------------------------------------- */

for (const action of ['save', 'commit', 'cancel'] as const) {
  assert.deepEqual(
    decideAdminCorrectionMutation({
      actorRole: ADMIN_CORRECTION_AUTHORITY,
      outcome: 'PREVIEW_READY',
      action,
    }),
    { ok: true },
    `koreksi yang belum diterapkan boleh ${action}`,
  );

  const asSecretary = decideAdminCorrectionMutation({
    actorRole: 'SEKRETARIS_UMUM',
    outcome: 'PREVIEW_READY',
    action,
  });
  assert.equal(asSecretary.ok, false, `sekretaris tidak boleh ${action}`);
  if (!asSecretary.ok) assert.equal(asSecretary.status, 403);
}

/*
 * KOREKSI YANG SUDAH DITERAPKAN BERSIFAT FINAL. Memperbaikinya berarti memulai
 * koreksi BARU, sehingga jejaknya terbaca sebagai dua keputusan — bukan satu
 * keputusan yang ditimpa. Inilah yang melarang "undo approval".
 */
for (const action of ['save', 'commit', 'cancel'] as const) {
  const decision = decideAdminCorrectionMutation({
    actorRole: ADMIN_CORRECTION_AUTHORITY,
    outcome: 'APPLIED',
    action,
  });
  assert.equal(decision.ok, false, `koreksi yang sudah diterapkan tidak boleh di-${action}`);
  if (!decision.ok) {
    assert.equal(decision.status, 409);
    assert.match(decision.message, /histori/i);
  }
}

/* Koreksi yang dibatalkan hanya boleh dibatalkan lagi (idempoten), bukan ditulis ulang. */
const cancelAfterCancel = decideAdminCorrectionMutation({
  actorRole: ADMIN_CORRECTION_AUTHORITY,
  outcome: 'CANCELLED',
  action: 'cancel',
});
assert.deepEqual(cancelAfterCancel, { ok: true }, 'pembatalan ulang bersifat idempoten');

for (const action of ['save', 'commit'] as const) {
  const decision = decideAdminCorrectionMutation({
    actorRole: ADMIN_CORRECTION_AUTHORITY,
    outcome: 'CANCELLED',
    action,
  });
  assert.equal(decision.ok, false, `koreksi yang dibatalkan tidak boleh di-${action}`);
  if (!decision.ok) assert.equal(decision.status, 409);
}

/* -------------------------------------------------------------------------- */
/* 5. Bentuk kontrak yang dipakai UI & audit                                  */
/* -------------------------------------------------------------------------- */

assert.deepEqual(ADMIN_CORRECTION_KINDS, ['AWARDEE', 'PROGRAM']);
assert.equal(isAdminCorrectionKind('AWARDEE'), true);
assert.equal(isAdminCorrectionKind('PROGRAM'), true);
assert.equal(isAdminCorrectionKind('MEMBERSHIP'), false);
assert.equal(isAdminCorrectionKind(undefined), false);

assert.equal(CORRECTION_TARGET_ENTITY.AWARDEE, 'MEMBERSHIP');
assert.equal(CORRECTION_TARGET_ENTITY.PROGRAM, 'PROGRAM');
assert.equal(ADMIN_CORRECTION_ENTITY, 'ADMIN_CORRECTION', 'record koreksi hidup pada entity tersendiri');
assert.equal(ADMIN_CORRECTION_REQUIRED_LIFECYCLE, 'CLOSED');
assert.equal(CORRECTION_REQUIRED_PUBLICATION, 'PUBLISHED');
assert.ok(
  (ADMIN_CORRECTION_OUTCOMES as readonly string[]).includes('SAVED'),
  'keadaan "sudah disimpan tetapi belum diterapkan" harus ada, agar commit tidak menerapkan koreksi kosong',
);

/* Token baseline Awardee memakai contentVersion; Program memakai updatedAt (T12). */
assert.equal(awardeeCorrectionBaseline(0), 'contentVersion:0');
assert.equal(awardeeCorrectionBaseline(12), 'contentVersion:12');
assert.equal(
  programCorrectionBaseline(new Date('2026-05-01T10:20:30.000Z')),
  'updatedAt:2026-05-01T10:20:30.000Z',
);
assert.equal(correctionBaselineMatches('contentVersion:7', 'contentVersion:7'), true);
assert.equal(correctionBaselineMatches('contentVersion:7', 'contentVersion:8'), false);
assert.equal(correctionBaselineMatches('', 'contentVersion:7'), false, 'token kosong tidak pernah cocok');
assert.equal(correctionBaselineMatches('contentVersion:7', ''), false);

/* -------------------------------------------------------------------------- */
/* 6. Ringkasan & diff                                                        */
/* -------------------------------------------------------------------------- */

assert.equal(summarizeCorrectionText('<p>Halo <strong>dunia</strong></p>'), 'Halo dunia');
assert.equal(summarizeCorrectionText(['satu', 'dua']), 'satu | dua');
assert.equal(summarizeCorrectionText(null), '');
assert.ok(
  summarizeCorrectionText('x'.repeat(CORRECTION_SUMMARY_TEXT_MAX + 50)).endsWith('…'),
  'teks yang dipotong harus ditandai, bukan tampak lengkap',
);
assert.equal(
  summarizeCorrectionText('x'.repeat(CORRECTION_SUMMARY_TEXT_MAX)).length,
  CORRECTION_SUMMARY_TEXT_MAX,
  'teks tepat pada batas tidak dipotong',
);

const summarized = summarizeCorrectionFields({
  name: 'Andi',
  contentVersion: 3,
  divisionId: null,
  description: '<p>Panjang</p>',
});
assert.equal(summarized.name, 'Andi');
assert.equal(summarized.contentVersion, 3, 'angka tetap angka, bukan dipotong menjadi teks');
assert.equal(summarized.divisionId, null, 'null dipertahankan supaya "tanpa divisi" dapat dibedakan');
assert.equal(summarized.description, 'Panjang');

const rows: CorrectionDiffRow[] = [
  { field: 'name', label: 'Nama', before: 'A', after: 'B', changed: true },
  { field: 'position', label: 'Jabatan', before: 'C', after: 'C', changed: false },
  { field: 'gallery', label: 'Galeri', before: '1 | 2', after: '1', changed: true },
  { field: 'cover', label: 'Cover', before: 'a', after: 'b', changed: true },
  { field: 'artifact.proposal', label: 'Dokumen Proposal', before: 'p.pdf', after: 'q.pdf', changed: true },
];

assert.deepEqual(
  changedCorrectionRows(rows).map((row) => row.field),
  ['name', 'gallery', 'cover', 'artifact.proposal'],
);

/*
 * Audit TIDAK memuat path galeri maupun nama dokumen privat: keduanya hanya
 * berguna di layar, dan audit bukan salinan kedua galeri. Jumlahnya dicatat
 * terpisah lewat `correctionMediaSummary`.
 */
const auditRows = correctionAuditDiff(rows);
assert.deepEqual(
  auditRows.map((row) => row.field),
  ['name', 'position'],
  'audit membuang baris galeri/cover/dokumen',
);

assert.match(correctionDiffSummary(rows), /4 dari 5 bagian berubah/);
assert.match(
  correctionDiffSummary([{ field: 'a', label: 'A', before: 'x', after: 'x', changed: false }]),
  /tidak mengubah apa pun/i,
);

const media = correctionMediaSummary({
  galleryBefore: ['a', 'b', 'c'],
  galleryAfter: ['a'],
  coverBefore: 'a',
  coverAfter: null,
  artifactsBefore: { proposal: 'p.pdf' },
  artifactsAfter: { proposal: 'p.pdf', lpj: 'l.pdf' },
});
assert.deepEqual(media, {
  galleryBefore: 3,
  galleryAfter: 1,
  coverBefore: true,
  coverAfter: false,
  artifactsBefore: 1,
  artifactsAfter: 2,
});
const mediaRows = correctionMediaDiffRows(media);
assert.equal(mediaRows.length, 3);
assert.equal(mediaRows[0].changed, true, 'jumlah galeri berubah harus terlihat');
assert.equal(mediaRows[1].changed, true, 'cover yang hilang harus terlihat');
assert.equal(mediaRows[2].changed, true, 'jumlah dokumen berubah harus terlihat');
assert.ok(
  mediaRows.every((row) => !/[a-z]\.pdf|storageKey/.test(`${row.before}${row.after}`)),
  'ringkasan media tidak pernah membawa nama berkas atau kunci storage',
);

/* -------------------------------------------------------------------------- */
/* 7. Rekonstruksi record dari peristiwa audit                                */
/* -------------------------------------------------------------------------- */

const CORRECTION_ID = 'KLPC-AWARDEE-abc123';
const at = (minutes: number) => new Date(Date.UTC(2026, 4, 1, 10, minutes, 0));

const started: AdminCorrectionEventRow = {
  id: 'e1',
  action: ADMIN_CORRECTION_ACTIONS.STARTED,
  entityId: CORRECTION_ID,
  cmsAccountId: 'admin-1',
  commissariatId: COMMISSARIAT_ID,
  periodId: PERIOD_ID,
  createdAt: at(0),
  metadata: {
    kind: 'AWARDEE',
    reason: VALID_REASON,
    accountName: 'Admin Global',
    baselineVersion: BASELINE,
    scope: {
      commissariatId: COMMISSARIAT_ID,
      commissariatName: 'ITS',
      periodId: PERIOD_ID,
      periodLabel: '2025/2026',
      lifecycleStatus: 'CLOSED',
    },
    target: { entity: 'MEMBERSHIP', id: TARGET_ID, label: 'Andi Pratama' },
    staged: { proposalId: null, revisionId: null, editVersion: null, stagedVersion: '', publicationStatus: null },
    before: { name: 'Andi Pratama' },
    after: { name: 'Andi Pratama' },
    diff: [],
  },
};

/* Record tanpa peristiwa STARTED dilewati, bukan ditebak. */
assert.deepEqual(reduceAdminCorrectionEvents([]), []);
assert.deepEqual(
  reduceAdminCorrectionEvents([
    { ...started, id: 'x', action: ADMIN_CORRECTION_ACTIONS.APPLIED, metadata: {} },
  ]),
  [],
  'peristiwa tanpa STARTED tidak boleh menghasilkan record setengah jadi',
);
assert.deepEqual(
  reduceAdminCorrectionEvents([{ ...started, entityId: null }]),
  [],
  'peristiwa tanpa entityId bukan bagian record koreksi',
);
assert.deepEqual(
  reduceAdminCorrectionEvents([{ ...started, action: 'MEMBERSHIP_CHANGE_APPROVED' }]),
  [],
  'peristiwa modul lain tidak boleh ikut terbaca sebagai koreksi',
);
assert.deepEqual(
  reduceAdminCorrectionEvents([{ ...started, metadata: { kind: 'UNKNOWN' } }]),
  [],
  'kind yang tidak dikenal tidak menghasilkan record',
);

const justStarted = reduceAdminCorrectionEvents([started]);
assert.equal(justStarted.length, 1);
assert.equal(justStarted[0].outcome, 'PREVIEW_READY');
assert.equal(justStarted[0].reason, VALID_REASON);
assert.equal(justStarted[0].authority, ADMIN_CORRECTION_AUTHORITY);
assert.equal(justStarted[0].accountId, 'admin-1');
assert.equal(justStarted[0].accountName, 'Admin Global');
assert.equal(justStarted[0].target.entity, 'MEMBERSHIP');
assert.equal(justStarted[0].scope.periodLabel, '2025/2026');
assert.equal(justStarted[0].scope.lifecycleStatus, 'CLOSED', 'record menyatakan periode memang tertutup');
assert.equal(justStarted[0].baselineVersion, BASELINE);
assert.equal(justStarted[0].appliedAt, null);
assert.equal(justStarted[0].cancelledAt, null);

const savedEvent: AdminCorrectionEventRow = {
  id: 'e2',
  action: ADMIN_CORRECTION_ACTIONS.SAVED,
  entityId: CORRECTION_ID,
  cmsAccountId: 'admin-1',
  commissariatId: COMMISSARIAT_ID,
  periodId: PERIOD_ID,
  createdAt: at(5),
  metadata: {
    after: { name: 'Andi Pratama, S.Kom.' },
    diff: [{ field: 'name', label: 'Nama', before: 'Andi Pratama', after: 'Andi Pratama, S.Kom.', changed: true }],
    staged: {
      proposalId: 'proposal-1',
      revisionId: null,
      editVersion: 1,
      stagedVersion: BASELINE,
      publicationStatus: 'DRAFT',
    },
  },
};

const afterSave = reduceAdminCorrectionEvents([started, savedEvent])[0];
assert.equal(afterSave.outcome, 'SAVED', 'menyimpan belum berarti menerapkan');
assert.equal(afterSave.staged.proposalId, 'proposal-1');
assert.equal(afterSave.staged.editVersion, 1);
assert.equal(afterSave.after.name, 'Andi Pratama, S.Kom.');
assert.equal(afterSave.appliedAt, null);

const appliedEvent: AdminCorrectionEventRow = {
  id: 'e3',
  action: ADMIN_CORRECTION_ACTIONS.APPLIED,
  entityId: CORRECTION_ID,
  cmsAccountId: 'admin-1',
  commissariatId: COMMISSARIAT_ID,
  periodId: PERIOD_ID,
  createdAt: at(9),
  metadata: {
    after: { name: 'Andi Pratama, S.Kom.' },
    applied: { proposalId: 'proposal-1' },
    diff: [{ field: 'name', label: 'Nama', before: 'Andi Pratama', after: 'Andi Pratama, S.Kom.', changed: true }],
  },
};

const afterApply = reduceAdminCorrectionEvents([started, savedEvent, appliedEvent])[0];
assert.equal(afterApply.outcome, 'APPLIED');
assert.equal(afterApply.appliedAt, at(9).toISOString());
assert.deepEqual(afterApply.applied, { proposalId: 'proposal-1' });
assert.deepEqual(
  afterApply.events.map((event) => event.action),
  [
    ADMIN_CORRECTION_ACTIONS.STARTED,
    ADMIN_CORRECTION_ACTIONS.SAVED,
    ADMIN_CORRECTION_ACTIONS.APPLIED,
  ],
  'riwayat peristiwa terbaca berurutan',
);

const cancelledEvent: AdminCorrectionEventRow = {
  id: 'e4',
  action: ADMIN_CORRECTION_ACTIONS.CANCELLED,
  entityId: CORRECTION_ID,
  cmsAccountId: 'admin-1',
  createdAt: at(20),
  metadata: { reason: 'Tidak jadi dikoreksi.' },
};
const afterCancel = reduceAdminCorrectionEvents([started, savedEvent, cancelledEvent])[0];
assert.equal(afterCancel.outcome, 'CANCELLED');
assert.equal(afterCancel.cancelledAt, at(20).toISOString());

/* Beberapa koreksi dikelompokkan terpisah dan diurutkan terbaru lebih dulu. */
const otherId = 'KLPC-PROGRAM-xyz789';
const otherStarted: AdminCorrectionEventRow = {
  ...started,
  id: 'e9',
  entityId: otherId,
  createdAt: at(30),
  metadata: { ...(started.metadata as Record<string, unknown>), kind: 'PROGRAM' },
};
const many = reduceAdminCorrectionEvents([started, savedEvent, otherStarted]);
assert.equal(many.length, 2, 'dua koreksi menghasilkan dua record');
assert.equal(many[0].correctionId, otherId, 'koreksi terbaru lebih dulu');
assert.equal(many[1].correctionId, CORRECTION_ID);
assert.equal(many[0].kind, 'PROGRAM');

/* Urutan masukan tidak menentukan hasil: peristiwanya yang diurutkan. */
assert.deepEqual(
  reduceAdminCorrectionEvents([appliedEvent, started, savedEvent]),
  reduceAdminCorrectionEvents([started, savedEvent, appliedEvent]),
  'urutan baris dari database tidak boleh mengubah record',
);

assert.equal(
  findAdminCorrectionRecord([started, savedEvent], CORRECTION_ID)?.outcome,
  'SAVED',
);
assert.equal(findAdminCorrectionRecord([started], 'tidak-ada'), null);

/* -------------------------------------------------------------------------- */
/* 8. Batas yang tidak boleh dilanggar struktur                               */
/* -------------------------------------------------------------------------- */

/*
 * `PREVIEW_READY` dan `SAVED` sama-sama berarti "belum diterapkan". Keduanya
 * harus ada, kalau tidak layar tidak dapat membedakan koreksi yang masih kosong
 * dari koreksi yang sudah siap diterapkan — dan commit akan menerapkan koreksi
 * kosong.
 */
assert.deepEqual(
  [...ADMIN_CORRECTION_OUTCOMES].sort(),
  ['APPLIED', 'CANCELLED', 'PREVIEW_READY', 'SAVED'],
);

console.log('t14-admin-correction-domain: seluruh pemeriksaan lulus');
