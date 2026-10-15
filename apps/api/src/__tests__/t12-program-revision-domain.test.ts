import assert from 'node:assert/strict';
import {
  ACTIVE_PROGRAM_REVISION_STATUSES,
  PROGRAM_REVISION_PROMOTION_STEPS,
  PROGRAM_REVISION_ROLLBACK_STEPS,
  canCreateProgramRevision,
  canEditProgramRevisionContent,
  decideProgramRevision,
  holdsProgramRevisionClaim,
  isRetainedProgramRevision,
  programContentRestore,
  programContentWrite,
  programRevisionClaimKey,
  programRevisionDiff,
  programRevisionDiffSummary,
  programRevisionHasChanges,
  programRevisionTransitions,
  programVersionSnapshot,
  promotionCleanupCandidates,
  type ProgramContentColumns,
} from '../domain/program-revision';

/*
 * Aturan domain revisi Program Kerja (T12 / issue #126) tanpa database.
 *
 * Yang diperiksa di sini adalah keputusan yang paling mahal bila salah:
 *
 *   - SIAPA yang boleh merevisi: pemilik pada Periode penugasannya, bukan
 *     sekretaris berikutnya pada histori lama, bukan Divisi lain, dan tidak
 *     pernah menebak kepemilikan baris warisan;
 *   - KAPAN revisi boleh dibuat/diajukan/diputuskan, dan mengapa `REJECTED`
 *     harus dapat diajukan ulang tanpa menghapus histori;
 *   - URUTAN promosi (baris media harus pindah sebelum baris revisi diarsipkan,
 *     karena FK `revisionId` ber-cascade);
 *   - apa yang DIPERTAHANKAN setelah promosi dan apa yang boleh dibersihkan;
 *   - PERBANDINGAN yang dibaca reviewer benar-benar mencerminkan kolom yang
 *     ikut dipromosikan.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

const program = (over: Partial<ProgramContentColumns> = {}): ProgramContentColumns => ({
  namaProker: 'Judul terbit',
  divisi: 'Media Komunikasi',
  deskripsiProker: 'Deskripsi terbit',
  formatPelaksanaan: 'Luring',
  kpiTukTarget: '<p>100 peserta</p>',
  dampak: '<p>Dampak terbit</p>',
  evaluasi: null,
  scheduleMode: 'SINGLE',
  dateLabel: null,
  startDate: new Date('2026-03-01T00:00:00.000Z'),
  endDate: null,
  tanggalProker: new Date('2026-03-01T00:00:00.000Z'),
  executionStatus: 'COMPLETED',
  objectives: ['Tujuan satu'],
  ...over,
});

/* -------------------------------------------------------------------------- */
/* 1. Siapa yang boleh membuat revisi                                         */
/* -------------------------------------------------------------------------- */

const owner = {
  programPublicationStatus: 'PUBLISHED',
  authorAccountId: 'account-owner',
  actorAccountId: 'account-owner',
  actorRole: 'SEKRETARIS_DIVISI',
  actorCommissariatId: 'kom-1',
  actorPeriodId: 'period-1',
  actorDivisionId: 'div-1',
  programCommissariatId: 'kom-1',
  programPeriodId: 'period-1',
  programDivisionId: 'div-1',
  periodLifecycleStatus: 'OPEN',
  activeRevisionCount: 0,
};

assert.deepEqual(canCreateProgramRevision(owner), { ok: true }, 'pemilik pada periode terbuka boleh merevisi');

/* Sekretaris BERIKUTNYA pada histori lama: pemiliknya akun lain. */
const successor = canCreateProgramRevision({ ...owner, actorAccountId: 'account-next' });
assert.equal(successor.ok, false);
assert.equal(successor.ok === false && successor.status, 403);
assert.match(
  successor.ok === false ? successor.message : '',
  /bukan milik akun penugasan ini/,
  'sekretaris berikutnya menerima pesan wewenang, bukan pesan tentang pekerjaan orang lain',
);

/* Baris warisan tanpa pemilik: ditolak eksplisit, TIDAK PERNAH diklaim. */
const legacy = canCreateProgramRevision({ ...owner, authorAccountId: null });
assert.equal(legacy.ok, false);
assert.equal(legacy.ok === false && legacy.status, 403);
assert.match(legacy.ok === false ? legacy.message : '', /tanpa pemilik akun tidak dapat direvisi/);

/* Divisi lain pada periode yang sama. */
const otherDivision = canCreateProgramRevision({ ...owner, actorDivisionId: 'div-2' });
assert.equal(otherDivision.ok, false);
assert.match(otherDivision.ok === false ? otherDivision.message : '', /Divisi lain/);

/* Periode lain (histori) pada komisariat yang sama. */
const otherPeriod = canCreateProgramRevision({ ...owner, actorPeriodId: 'period-2' });
assert.equal(otherPeriod.ok, false);
assert.equal(otherPeriod.ok === false && otherPeriod.status, 403);
assert.match(otherPeriod.ok === false ? otherPeriod.message : '', /Periode lain/);

/* Komisariat lain. */
const otherCommissariat = canCreateProgramRevision({ ...owner, actorCommissariatId: 'kom-2' });
assert.equal(otherCommissariat.ok, false);
assert.match(otherCommissariat.ok === false ? otherCommissariat.message : '', /Komisariat penugasan/);

/* Periode tertutup memblokir revisi - TANPA menghancurkan versi terbit. */
const closed = canCreateProgramRevision({ ...owner, periodLifecycleStatus: 'CLOSED' });
assert.equal(closed.ok, false);
assert.equal(closed.ok === false && closed.status, 403);
assert.match(closed.ok === false ? closed.message : '', /Periode sudah ditutup/);
assert.match(
  closed.ok === false ? closed.message : '',
  /histori/i,
  'pesan menyebut bahwa periode tertutup tetap dapat dibaca',
);

/* Program belum terbit: tidak ada versi terbit untuk dibandingkan. */
const draft = canCreateProgramRevision({ ...owner, programPublicationStatus: 'DRAFT' });
assert.equal(draft.ok, false);
assert.equal(draft.ok === false && draft.status, 409);

/* Sudah ada revisi aktif: konflik yang dapat dipulihkan, bukan penggabungan. */
const busy = canCreateProgramRevision({ ...owner, activeRevisionCount: 1, ownActiveRevisionCount: 1 });
assert.equal(busy.ok, false);
assert.equal(busy.ok === false && busy.status, 409);
assert.match(busy.ok === false ? busy.message : '', /revisi aktif/i);

/* Admin Global tidak terikat kepemilikan, tetapi tetap terikat keadaan. */
assert.deepEqual(
  canCreateProgramRevision({
    ...owner,
    actorRole: 'ADMIN_GLOBAL',
    actorAccountId: 'admin-1',
    actorCommissariatId: null,
    actorPeriodId: null,
    actorDivisionId: null,
    periodLifecycleStatus: 'CLOSED',
  }),
  { ok: true },
  'Admin Global dapat membuat revisi walau di luar penugasan; jalur koreksi tertutupnya terpisah (T14)',
);
assert.equal(
  canCreateProgramRevision({
    ...owner,
    actorRole: 'ADMIN_GLOBAL',
    actorAccountId: 'admin-1',
    activeRevisionCount: 2,
  }).ok,
  false,
  'klaim satu-revisi-aktif berlaku untuk SEMUA peran, termasuk Admin Global',
);

/* -------------------------------------------------------------------------- */
/* 2. Status aktif, sunting, dan klaim database                               */
/* -------------------------------------------------------------------------- */

assert.deepEqual(
  [...ACTIVE_PROGRAM_REVISION_STATUSES],
  ['DRAFT', 'SUBMITTED', 'APPROVED'],
  'REJECTED tidak menahan revisi baru supaya pengaju dapat memperbaiki dan mengajukan ulang',
);

assert.equal(canEditProgramRevisionContent('DRAFT'), true);
assert.equal(
  canEditProgramRevisionContent('REJECTED'),
  true,
  'revisi yang ditolak harus dapat diperbaiki',
);
assert.equal(
  canEditProgramRevisionContent('SUBMITTED'),
  false,
  'revisi yang sedang ditinjau tidak boleh berubah di bawah tangan reviewer',
);
assert.equal(canEditProgramRevisionContent('PUBLISHED'), false);
assert.equal(canEditProgramRevisionContent('ARCHIVED'), false);

const claimKey = programRevisionClaimKey('program-1');
assert.equal(claimKey, 'program-1:ACTIVE', 'kunci klaim stabil per program');
assert.equal(
  programRevisionClaimKey('program-2') === claimKey,
  false,
  'program berbeda tidak pernah berbagi kunci klaim',
);

assert.equal(
  holdsProgramRevisionClaim({ publicationStatus: 'DRAFT', activeClaimKey: claimKey }),
  true,
);
assert.equal(
  holdsProgramRevisionClaim({ publicationStatus: 'REJECTED', activeClaimKey: claimKey }),
  false,
  'revisi yang ditolak tidak lagi menahan klaim',
);
assert.equal(
  holdsProgramRevisionClaim({
    publicationStatus: 'DRAFT',
    cancelledAt: new Date(),
    activeClaimKey: claimKey,
  }),
  false,
  'revisi yang dibatalkan tidak lagi menahan klaim',
);
assert.equal(
  holdsProgramRevisionClaim({ publicationStatus: 'PUBLISHED', activeClaimKey: null }),
  false,
  'baris yang sudah terbit melepas klaimnya',
);

/* -------------------------------------------------------------------------- */
/* 3. Transisi status revisi                                                  */
/* -------------------------------------------------------------------------- */

assert.deepEqual([...programRevisionTransitions('DRAFT')], ['SUBMITTED']);
assert.deepEqual(
  [...programRevisionTransitions('SUBMITTED')],
  ['APPROVED', 'REJECTED', 'PUBLISHED'],
  'penerbitan diterima langsung dari SUBMITTED supaya tidak ada pengajuan tersangkut di APPROVED',
);
assert.deepEqual(
  [...programRevisionTransitions('REJECTED')],
  ['DRAFT', 'SUBMITTED'],
  'penolakan tidak menutup jalan perbaikan',
);
assert.deepEqual(
  [...programRevisionTransitions('PUBLISHED')],
  [],
  'revisi yang sudah terbit bersifat final; perubahan berikutnya adalah revisi baru',
);

const submitByOwner = decideProgramRevision({ from: 'DRAFT', to: 'SUBMITTED', role: 'SEKRETARIS_DIVISI' });
assert.deepEqual(submitByOwner, { ok: true });

const approveByOwner = decideProgramRevision({ from: 'SUBMITTED', to: 'APPROVED', role: 'SEKRETARIS_DIVISI' });
assert.equal(approveByOwner.ok, false);
assert.equal(approveByOwner.ok === false && approveByOwner.status, 403);
assert.match(
  approveByOwner.ok === false ? approveByOwner.message : '',
  /Hanya Admin Global/,
);

const publishByAdmin = decideProgramRevision({ from: 'SUBMITTED', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' });
assert.deepEqual(publishByAdmin, { ok: true });

const rejectWithoutReason = decideProgramRevision({ from: 'SUBMITTED', to: 'REJECTED', role: 'ADMIN_GLOBAL' });
assert.equal(rejectWithoutReason.ok, false);
assert.equal(rejectWithoutReason.ok === false && rejectWithoutReason.status, 400);
assert.match(rejectWithoutReason.ok === false ? rejectWithoutReason.message : '', /Alasan penolakan wajib/);

const rejectWhitespace = decideProgramRevision({
  from: 'SUBMITTED',
  to: 'REJECTED',
  role: 'ADMIN_GLOBAL',
  rejectionReason: '   ',
});
assert.equal(rejectWhitespace.ok, false, 'alasan berisi spasi dianggap kosong');

assert.deepEqual(
  decideProgramRevision({ from: 'SUBMITTED', to: 'REJECTED', role: 'ADMIN_GLOBAL', rejectionReason: 'Perbaiki jadwal.' }),
  { ok: true },
);

/* Keputusan ganda: yang kedua menerima keadaan terbaru, bukan sukses palsu. */
const doubleReject = decideProgramRevision({
  from: 'REJECTED',
  to: 'REJECTED',
  role: 'ADMIN_GLOBAL',
  rejectionReason: 'Perbaiki jadwal.',
});
assert.equal(doubleReject.ok, false);
assert.equal(doubleReject.ok === false && doubleReject.status, 409);
assert.match(doubleReject.ok === false ? doubleReject.message : '', /sudah berstatus REJECTED/);

const publishAfterPublish = decideProgramRevision({ from: 'PUBLISHED', to: 'SUBMITTED', role: 'ADMIN_GLOBAL' });
assert.equal(publishAfterPublish.ok, false);
assert.match(publishAfterPublish.ok === false ? publishAfterPublish.message : '', /sudah diterbitkan/);

const publishArchived = decideProgramRevision({ from: 'ARCHIVED', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' });
assert.equal(publishArchived.ok, false);
assert.match(publishArchived.ok === false ? publishArchived.message : '', /diarsipkan/);

/* -------------------------------------------------------------------------- */
/* 4. Urutan promosi dan rollback                                             */
/* -------------------------------------------------------------------------- */

assert.deepEqual(
  [...PROGRAM_REVISION_PROMOTION_STEPS],
  [
    'period-guard',
    'reload-and-claim',
    'content',
    'gallery',
    'artifacts',
    'retain-previous-version',
    'archive-and-release-claim',
    'audit',
  ],
  'urutan promosi adalah kontrak, bukan urutan pemanggilan yang kebetulan',
);
assert.ok(
  PROGRAM_REVISION_PROMOTION_STEPS.indexOf('period-guard') === 0,
  'gerbang Periode T02 selalu lebih dulu',
);
assert.ok(
  PROGRAM_REVISION_PROMOTION_STEPS.indexOf('reload-and-claim') <
    PROGRAM_REVISION_PROMOTION_STEPS.indexOf('content'),
  'klaim keadaan diambil sebelum satu pun kolom ditulis',
);
assert.equal(
  PROGRAM_REVISION_ROLLBACK_STEPS.at(-1),
  'content-snapshot',
  'teks/jadwal dipulihkan dari snapshot yang dibaca sebelum langkah pertama',
);

/* -------------------------------------------------------------------------- */
/* 5. Snapshot versi lama + apa yang ditulis/dipulihkan                       */
/* -------------------------------------------------------------------------- */

const snapshot = programVersionSnapshot({
  program: program(),
  gallery: ['/uploads/program/p1/a.webp', '/uploads/program/p1/b.webp'],
  cover: '/uploads/program/p1/b.webp',
  mediaAssetIds: ['media-a', 'media-b'],
  artifacts: { proposal: 'artifact-1' },
});

assert.equal(snapshot.namaProker, 'Judul terbit');
assert.equal(snapshot.startDate, '2026-03-01', 'tanggal disimpan sebagai tanggal kalender UTC');
assert.deepEqual(snapshot.objectives, ['Tujuan satu']);
assert.deepEqual(snapshot.gallery, ['/uploads/program/p1/a.webp', '/uploads/program/p1/b.webp']);
assert.equal(snapshot.cover, '/uploads/program/p1/b.webp');
assert.deepEqual(snapshot.mediaAssetIds, ['media-a', 'media-b']);
assert.deepEqual(snapshot.artifacts, { proposal: 'artifact-1' });
assert.equal(snapshot.executionStatus, 'COMPLETED');

/* Snapshot tidak boleh berbagi array dengan pemanggil (mutasi tidak bocor). */
const galleryInput = ['/uploads/program/p1/x.webp'];
const snapshotShared = programVersionSnapshot({
  program: program(),
  gallery: galleryInput,
  cover: null,
  mediaAssetIds: [],
  artifacts: {},
});
galleryInput.push('/uploads/program/p1/y.webp');
assert.deepEqual(snapshotShared.gallery, ['/uploads/program/p1/x.webp']);

/* Snapshot dengan nilai kosong tetap sah: revisi tidak boleh mengarang isi. */
const emptySnapshot = programVersionSnapshot({
  program: program({ kpiTukTarget: null, dampak: null, evaluasi: null, objectives: null, startDate: null }),
  gallery: [],
  cover: null,
  mediaAssetIds: [],
  artifacts: {},
});
assert.equal(emptySnapshot.kpiTukTarget, null);
assert.deepEqual(emptySnapshot.objectives, [], 'objectives non-array menjadi daftar kosong, bukan nilai karangan');
assert.equal(emptySnapshot.startDate, null);

/* Kolom yang ditulis saat promosi. */
const write = programContentWrite(
  {
    namaProker: 'Judul usulan',
    divisi: 'Media Komunikasi',
    deskripsiProker: 'Deskripsi usulan',
    formatPelaksanaan: 'Daring',
    kpiTukTarget: '<p>200 peserta</p>',
    dampak: '<p>Dampak usulan</p>',
    evaluasi: '<p>Evaluasi usulan</p>',
    scheduleMode: 'RANGE',
    dateLabel: null,
    startDate: new Date('2026-04-01T00:00:00.000Z'),
    endDate: new Date('2026-04-03T00:00:00.000Z'),
    tanggalProker: new Date('2026-04-03T00:00:00.000Z'),
    objectives: ['Tujuan usulan'],
  },
  snapshot,
);

assert.equal(write.namaProker, 'Judul usulan');
assert.equal(write.publicationStatus, 'PUBLISHED');
assert.equal(write.rejectionReason, null);
assert.equal(
  'executionStatus' in write,
  false,
  'status pelaksanaan TIDAK dipromosikan: publikasi dan pelaksanaan adalah dua hal berbeda',
);
assert.deepEqual(write.objectives, ['Tujuan usulan']);

/* Usulan tanpa objectives memakai snapshot, bukan array kosong yang menghapus tujuan. */
const writeWithoutObjectives = programContentWrite(
  {
    namaProker: 'Judul usulan',
    divisi: 'Media Komunikasi',
    deskripsiProker: 'Deskripsi usulan',
    formatPelaksanaan: 'Daring',
    kpiTukTarget: null,
    dampak: null,
    evaluasi: null,
    scheduleMode: 'TEXT',
    dateLabel: 'Setiap hari Senin',
    startDate: null,
    endDate: null,
    tanggalProker: null,
    objectives: null,
  },
  snapshot,
);
assert.deepEqual(
  writeWithoutObjectives.objectives,
  ['Tujuan satu'],
  'objectives null pada baris revisi berarti "tidak diubah", bukan "kosongkan"',
);

/* Pemulihan mengembalikan kolom APA ADANYA, termasuk status pelaksanaan. */
const restore = programContentRestore(snapshot);
assert.equal(restore.namaProker, 'Judul terbit');
assert.equal(restore.executionStatus, 'COMPLETED');
assert.equal(restore.publicationStatus, 'PUBLISHED');
assert.equal((restore.startDate as Date).toISOString(), '2026-03-01T00:00:00.000Z');
assert.equal(restore.endDate, null);

/* -------------------------------------------------------------------------- */
/* 6. Perbandingan yang dibaca reviewer                                       */
/* -------------------------------------------------------------------------- */

const diff = programRevisionDiff({
  program: program(),
  revision: {
    namaProker: 'Judul usulan',
    divisi: 'Media Komunikasi',
    deskripsiProker: 'Deskripsi terbit',
    formatPelaksanaan: 'Luring',
    kpiTukTarget: '<p>100 peserta</p>',
    dampak: '<p>Dampak terbit</p>',
    evaluasi: '<p>Evaluasi baru</p>',
    scheduleMode: 'RANGE',
    dateLabel: null,
    startDate: new Date('2026-04-01T00:00:00.000Z'),
    endDate: new Date('2026-04-03T00:00:00.000Z'),
    tanggalProker: new Date('2026-04-03T00:00:00.000Z'),
    objectives: ['Tujuan satu'],
  },
  liveGallery: ['/uploads/program/p1/a.webp'],
  revisionGallery: ['/uploads/program/p1/b.webp', '/uploads/program/p1/a.webp'],
  liveCover: '/uploads/program/p1/a.webp',
  revisionCover: '/uploads/program/p1/b.webp',
  liveArtifacts: { proposal: 'proposal-lama.pdf', lpj: null },
  revisionArtifacts: { proposal: 'proposal-baru.pdf', lpj: null },
});

const byField = new Map(diff.map((entry) => [entry.field, entry]));
assert.equal(byField.get('title')?.changed, true);
assert.equal(byField.get('description')?.changed, false);
assert.equal(byField.get('schedule')?.changed, true);
assert.equal(byField.get('gallery')?.changed, true);
assert.equal(byField.get('cover')?.changed, true);
assert.equal(byField.get('artifact.proposal')?.changed, true);
assert.equal(byField.get('evaluasi')?.changed, true);
assert.equal(
  byField.get('artifact.lpj')?.changed,
  false,
  'dokumen yang sama di kedua sisi tidak dilaporkan berubah',
);
assert.equal(byField.get('schedule')?.before, '2026-03-01');
assert.equal(byField.get('schedule')?.after, '2026-04-01 - 2026-04-03');

/* Setiap kolom yang dipromosikan HARUS muncul di perbandingan. */
for (const field of ['title', 'description', 'objectives', 'format', 'schedule', 'kpiTukTarget', 'dampak', 'evaluasi', 'gallery', 'cover']) {
  assert.ok(byField.has(field), `perbandingan harus memuat bagian "${field}"`);
}

/* Kolom kosong ditampilkan jujur, bukan sebagai string kosong yang ambigu. */
const emptyDiff = programRevisionDiff({
  program: program({ evaluasi: null, kpiTukTarget: null, dampak: null }),
  revision: {
    namaProker: 'Judul terbit',
    divisi: 'Media Komunikasi',
    deskripsiProker: 'Deskripsi terbit',
    formatPelaksanaan: 'Luring',
    kpiTukTarget: null,
    dampak: null,
    evaluasi: null,
    scheduleMode: 'SINGLE',
    dateLabel: null,
    startDate: new Date('2026-03-01T00:00:00.000Z'),
    endDate: null,
    tanggalProker: new Date('2026-03-01T00:00:00.000Z'),
    objectives: ['Tujuan satu'],
  },
  liveGallery: [],
  revisionGallery: [],
  liveCover: null,
  revisionCover: null,
  liveArtifacts: {},
  revisionArtifacts: {},
});
assert.deepEqual(
  emptyDiff.filter((entry) => entry.changed),
  [],
  'revisi yang belum disentuh tidak melaporkan perubahan palsu',
);
assert.equal(programRevisionHasChanges(emptyDiff), false);
assert.ok(programRevisionHasChanges(diff));
assert.equal(
  programRevisionDiffSummary(emptyDiff),
  'Tidak ada perubahan isi dibanding versi terbit.',
);
assert.match(programRevisionDiffSummary(diff), /bagian berubah:/);

/* -------------------------------------------------------------------------- */
/* 7. Pembersihan sadar-rujukan setelah promosi                               */
/* -------------------------------------------------------------------------- */

const candidates = promotionCleanupCandidates({
  previousGalleryKeys: [
    '/uploads/program/p1/lama.webp',
    '/uploads/program/p1/dipakai-ulang.webp',
    '/uploads/proker/p1/warisan.webp',
    '/assets/struktur/bph.webp',
    '/uploads/profil/a.webp',
  ],
  promotedGalleryKeys: ['/uploads/program/p1/dipakai-ulang.webp', '/uploads/program/p1/baru.webp'],
  managedPublicPrefix: '/uploads/program/',
  managedStagingPrefix: 'program/',
});
assert.deepEqual(
  candidates,
  ['/uploads/program/p1/lama.webp'],
  'hanya berkas kelolaan yang benar-benar tidak lagi dipakai yang menjadi kandidat',
);
assert.ok(
  !candidates.some((key) => key.startsWith('/uploads/proker/')),
  'arsip hasil rekonsiliasi tidak pernah dapat disentuh jalur pembersihan ini',
);
assert.ok(
  !candidates.some((key) => key.startsWith('/assets/')),
  'aset statis repo tidak pernah dapat disentuh',
);

/* Kunci staging yang sudah dipromosikan boleh dibersihkan setelah tidak dirujuk. */
assert.deepEqual(
  promotionCleanupCandidates({
    previousGalleryKeys: ['program/p1/tahanan.webp'],
    promotedGalleryKeys: [],
    managedPublicPrefix: '/uploads/program/',
    managedStagingPrefix: 'program/',
  }),
  ['program/p1/tahanan.webp'],
);
/* Kunci staging dengan pola mencurigakan tidak pernah masuk daftar. */
assert.deepEqual(
  promotionCleanupCandidates({
    previousGalleryKeys: ['program/../rahasia.webp', '/program/p1/x.webp'],
    promotedGalleryKeys: [],
    managedPublicPrefix: '/uploads/program/',
    managedStagingPrefix: 'program/',
  }),
  [],
  'kunci yang keluar dari storage kelolaan tidak pernah menjadi kandidat',
);

/* -------------------------------------------------------------------------- */
/* 8. Versi yang pernah tayang tidak pernah dianggap sampah                   */
/* -------------------------------------------------------------------------- */

assert.equal(isRetainedProgramRevision({ publicationStatus: 'PUBLISHED' }), true);
assert.equal(isRetainedProgramRevision({ publicationStatus: 'ARCHIVED' }), true);
assert.equal(
  isRetainedProgramRevision({ publicationStatus: 'DRAFT', publishedAt: new Date() }),
  true,
  'baris yang pernah tayang tetap dipertahankan walau statusnya sudah berubah',
);
assert.equal(isRetainedProgramRevision({ publicationStatus: 'DRAFT' }), false);
assert.equal(isRetainedProgramRevision({ publicationStatus: 'REJECTED' }), false);
