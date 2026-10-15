"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const program_revision_1 = require("../domain/program-revision");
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
const program = (over = {}) => ({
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
strict_1.default.deepEqual((0, program_revision_1.canCreateProgramRevision)(owner), { ok: true }, 'pemilik pada periode terbuka boleh merevisi');
/* Sekretaris BERIKUTNYA pada histori lama: pemiliknya akun lain. */
const successor = (0, program_revision_1.canCreateProgramRevision)({ ...owner, actorAccountId: 'account-next' });
strict_1.default.equal(successor.ok, false);
strict_1.default.equal(successor.ok === false && successor.status, 403);
strict_1.default.match(successor.ok === false ? successor.message : '', /bukan milik akun penugasan ini/, 'sekretaris berikutnya menerima pesan wewenang, bukan pesan tentang pekerjaan orang lain');
/* Baris warisan tanpa pemilik: ditolak eksplisit, TIDAK PERNAH diklaim. */
const legacy = (0, program_revision_1.canCreateProgramRevision)({ ...owner, authorAccountId: null });
strict_1.default.equal(legacy.ok, false);
strict_1.default.equal(legacy.ok === false && legacy.status, 403);
strict_1.default.match(legacy.ok === false ? legacy.message : '', /tanpa pemilik akun tidak dapat direvisi/);
/* Divisi lain pada periode yang sama. */
const otherDivision = (0, program_revision_1.canCreateProgramRevision)({ ...owner, actorDivisionId: 'div-2' });
strict_1.default.equal(otherDivision.ok, false);
strict_1.default.match(otherDivision.ok === false ? otherDivision.message : '', /Divisi lain/);
/* Periode lain (histori) pada komisariat yang sama. */
const otherPeriod = (0, program_revision_1.canCreateProgramRevision)({ ...owner, actorPeriodId: 'period-2' });
strict_1.default.equal(otherPeriod.ok, false);
strict_1.default.equal(otherPeriod.ok === false && otherPeriod.status, 403);
strict_1.default.match(otherPeriod.ok === false ? otherPeriod.message : '', /Periode lain/);
/* Komisariat lain. */
const otherCommissariat = (0, program_revision_1.canCreateProgramRevision)({ ...owner, actorCommissariatId: 'kom-2' });
strict_1.default.equal(otherCommissariat.ok, false);
strict_1.default.match(otherCommissariat.ok === false ? otherCommissariat.message : '', /Komisariat penugasan/);
/* Periode tertutup memblokir revisi - TANPA menghancurkan versi terbit. */
const closed = (0, program_revision_1.canCreateProgramRevision)({ ...owner, periodLifecycleStatus: 'CLOSED' });
strict_1.default.equal(closed.ok, false);
strict_1.default.equal(closed.ok === false && closed.status, 403);
strict_1.default.match(closed.ok === false ? closed.message : '', /Periode sudah ditutup/);
strict_1.default.match(closed.ok === false ? closed.message : '', /histori/i, 'pesan menyebut bahwa periode tertutup tetap dapat dibaca');
/* Program belum terbit: tidak ada versi terbit untuk dibandingkan. */
const draft = (0, program_revision_1.canCreateProgramRevision)({ ...owner, programPublicationStatus: 'DRAFT' });
strict_1.default.equal(draft.ok, false);
strict_1.default.equal(draft.ok === false && draft.status, 409);
/* Sudah ada revisi aktif: konflik yang dapat dipulihkan, bukan penggabungan. */
const busy = (0, program_revision_1.canCreateProgramRevision)({ ...owner, activeRevisionCount: 1, ownActiveRevisionCount: 1 });
strict_1.default.equal(busy.ok, false);
strict_1.default.equal(busy.ok === false && busy.status, 409);
strict_1.default.match(busy.ok === false ? busy.message : '', /revisi aktif/i);
/* Admin Global tidak terikat kepemilikan, tetapi tetap terikat keadaan. */
strict_1.default.deepEqual((0, program_revision_1.canCreateProgramRevision)({
    ...owner,
    actorRole: 'ADMIN_GLOBAL',
    actorAccountId: 'admin-1',
    actorCommissariatId: null,
    actorPeriodId: null,
    actorDivisionId: null,
    periodLifecycleStatus: 'CLOSED',
}), { ok: true }, 'Admin Global dapat membuat revisi walau di luar penugasan; jalur koreksi tertutupnya terpisah (T14)');
strict_1.default.equal((0, program_revision_1.canCreateProgramRevision)({
    ...owner,
    actorRole: 'ADMIN_GLOBAL',
    actorAccountId: 'admin-1',
    activeRevisionCount: 2,
}).ok, false, 'klaim satu-revisi-aktif berlaku untuk SEMUA peran, termasuk Admin Global');
/* -------------------------------------------------------------------------- */
/* 2. Status aktif, sunting, dan klaim database                               */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual([...program_revision_1.ACTIVE_PROGRAM_REVISION_STATUSES], ['DRAFT', 'SUBMITTED', 'APPROVED'], 'REJECTED tidak menahan revisi baru supaya pengaju dapat memperbaiki dan mengajukan ulang');
strict_1.default.equal((0, program_revision_1.canEditProgramRevisionContent)('DRAFT'), true);
strict_1.default.equal((0, program_revision_1.canEditProgramRevisionContent)('REJECTED'), true, 'revisi yang ditolak harus dapat diperbaiki');
strict_1.default.equal((0, program_revision_1.canEditProgramRevisionContent)('SUBMITTED'), false, 'revisi yang sedang ditinjau tidak boleh berubah di bawah tangan reviewer');
strict_1.default.equal((0, program_revision_1.canEditProgramRevisionContent)('PUBLISHED'), false);
strict_1.default.equal((0, program_revision_1.canEditProgramRevisionContent)('ARCHIVED'), false);
const claimKey = (0, program_revision_1.programRevisionClaimKey)('program-1');
strict_1.default.equal(claimKey, 'program-1:ACTIVE', 'kunci klaim stabil per program');
strict_1.default.equal((0, program_revision_1.programRevisionClaimKey)('program-2') === claimKey, false, 'program berbeda tidak pernah berbagi kunci klaim');
strict_1.default.equal((0, program_revision_1.holdsProgramRevisionClaim)({ publicationStatus: 'DRAFT', activeClaimKey: claimKey }), true);
strict_1.default.equal((0, program_revision_1.holdsProgramRevisionClaim)({ publicationStatus: 'REJECTED', activeClaimKey: claimKey }), false, 'revisi yang ditolak tidak lagi menahan klaim');
strict_1.default.equal((0, program_revision_1.holdsProgramRevisionClaim)({
    publicationStatus: 'DRAFT',
    cancelledAt: new Date(),
    activeClaimKey: claimKey,
}), false, 'revisi yang dibatalkan tidak lagi menahan klaim');
strict_1.default.equal((0, program_revision_1.holdsProgramRevisionClaim)({ publicationStatus: 'PUBLISHED', activeClaimKey: null }), false, 'baris yang sudah terbit melepas klaimnya');
/* -------------------------------------------------------------------------- */
/* 3. Transisi status revisi                                                  */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual([...(0, program_revision_1.programRevisionTransitions)('DRAFT')], ['SUBMITTED']);
strict_1.default.deepEqual([...(0, program_revision_1.programRevisionTransitions)('SUBMITTED')], ['APPROVED', 'REJECTED', 'PUBLISHED'], 'penerbitan diterima langsung dari SUBMITTED supaya tidak ada pengajuan tersangkut di APPROVED');
strict_1.default.deepEqual([...(0, program_revision_1.programRevisionTransitions)('REJECTED')], ['DRAFT', 'SUBMITTED'], 'penolakan tidak menutup jalan perbaikan');
strict_1.default.deepEqual([...(0, program_revision_1.programRevisionTransitions)('PUBLISHED')], [], 'revisi yang sudah terbit bersifat final; perubahan berikutnya adalah revisi baru');
const submitByOwner = (0, program_revision_1.decideProgramRevision)({ from: 'DRAFT', to: 'SUBMITTED', role: 'SEKRETARIS_DIVISI' });
strict_1.default.deepEqual(submitByOwner, { ok: true });
const approveByOwner = (0, program_revision_1.decideProgramRevision)({ from: 'SUBMITTED', to: 'APPROVED', role: 'SEKRETARIS_DIVISI' });
strict_1.default.equal(approveByOwner.ok, false);
strict_1.default.equal(approveByOwner.ok === false && approveByOwner.status, 403);
strict_1.default.match(approveByOwner.ok === false ? approveByOwner.message : '', /Hanya Admin Global/);
const publishByAdmin = (0, program_revision_1.decideProgramRevision)({ from: 'SUBMITTED', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' });
strict_1.default.deepEqual(publishByAdmin, { ok: true });
const rejectWithoutReason = (0, program_revision_1.decideProgramRevision)({ from: 'SUBMITTED', to: 'REJECTED', role: 'ADMIN_GLOBAL' });
strict_1.default.equal(rejectWithoutReason.ok, false);
strict_1.default.equal(rejectWithoutReason.ok === false && rejectWithoutReason.status, 400);
strict_1.default.match(rejectWithoutReason.ok === false ? rejectWithoutReason.message : '', /Alasan penolakan wajib/);
const rejectWhitespace = (0, program_revision_1.decideProgramRevision)({
    from: 'SUBMITTED',
    to: 'REJECTED',
    role: 'ADMIN_GLOBAL',
    rejectionReason: '   ',
});
strict_1.default.equal(rejectWhitespace.ok, false, 'alasan berisi spasi dianggap kosong');
strict_1.default.deepEqual((0, program_revision_1.decideProgramRevision)({ from: 'SUBMITTED', to: 'REJECTED', role: 'ADMIN_GLOBAL', rejectionReason: 'Perbaiki jadwal.' }), { ok: true });
/* Keputusan ganda: yang kedua menerima keadaan terbaru, bukan sukses palsu. */
const doubleReject = (0, program_revision_1.decideProgramRevision)({
    from: 'REJECTED',
    to: 'REJECTED',
    role: 'ADMIN_GLOBAL',
    rejectionReason: 'Perbaiki jadwal.',
});
strict_1.default.equal(doubleReject.ok, false);
strict_1.default.equal(doubleReject.ok === false && doubleReject.status, 409);
strict_1.default.match(doubleReject.ok === false ? doubleReject.message : '', /sudah berstatus REJECTED/);
const publishAfterPublish = (0, program_revision_1.decideProgramRevision)({ from: 'PUBLISHED', to: 'SUBMITTED', role: 'ADMIN_GLOBAL' });
strict_1.default.equal(publishAfterPublish.ok, false);
strict_1.default.match(publishAfterPublish.ok === false ? publishAfterPublish.message : '', /sudah diterbitkan/);
const publishArchived = (0, program_revision_1.decideProgramRevision)({ from: 'ARCHIVED', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' });
strict_1.default.equal(publishArchived.ok, false);
strict_1.default.match(publishArchived.ok === false ? publishArchived.message : '', /diarsipkan/);
/* -------------------------------------------------------------------------- */
/* 4. Urutan promosi dan rollback                                             */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual([...program_revision_1.PROGRAM_REVISION_PROMOTION_STEPS], [
    'period-guard',
    'reload-and-claim',
    'content',
    'gallery',
    'artifacts',
    'retain-previous-version',
    'archive-and-release-claim',
    'audit',
], 'urutan promosi adalah kontrak, bukan urutan pemanggilan yang kebetulan');
strict_1.default.ok(program_revision_1.PROGRAM_REVISION_PROMOTION_STEPS.indexOf('period-guard') === 0, 'gerbang Periode T02 selalu lebih dulu');
strict_1.default.ok(program_revision_1.PROGRAM_REVISION_PROMOTION_STEPS.indexOf('reload-and-claim') <
    program_revision_1.PROGRAM_REVISION_PROMOTION_STEPS.indexOf('content'), 'klaim keadaan diambil sebelum satu pun kolom ditulis');
strict_1.default.equal(program_revision_1.PROGRAM_REVISION_ROLLBACK_STEPS.at(-1), 'content-snapshot', 'teks/jadwal dipulihkan dari snapshot yang dibaca sebelum langkah pertama');
/* -------------------------------------------------------------------------- */
/* 5. Snapshot versi lama + apa yang ditulis/dipulihkan                       */
/* -------------------------------------------------------------------------- */
const snapshot = (0, program_revision_1.programVersionSnapshot)({
    program: program(),
    gallery: ['/uploads/program/p1/a.webp', '/uploads/program/p1/b.webp'],
    cover: '/uploads/program/p1/b.webp',
    mediaAssetIds: ['media-a', 'media-b'],
    artifacts: { proposal: 'artifact-1' },
});
strict_1.default.equal(snapshot.namaProker, 'Judul terbit');
strict_1.default.equal(snapshot.startDate, '2026-03-01', 'tanggal disimpan sebagai tanggal kalender UTC');
strict_1.default.deepEqual(snapshot.objectives, ['Tujuan satu']);
strict_1.default.deepEqual(snapshot.gallery, ['/uploads/program/p1/a.webp', '/uploads/program/p1/b.webp']);
strict_1.default.equal(snapshot.cover, '/uploads/program/p1/b.webp');
strict_1.default.deepEqual(snapshot.mediaAssetIds, ['media-a', 'media-b']);
strict_1.default.deepEqual(snapshot.artifacts, { proposal: 'artifact-1' });
strict_1.default.equal(snapshot.executionStatus, 'COMPLETED');
/* Snapshot tidak boleh berbagi array dengan pemanggil (mutasi tidak bocor). */
const galleryInput = ['/uploads/program/p1/x.webp'];
const snapshotShared = (0, program_revision_1.programVersionSnapshot)({
    program: program(),
    gallery: galleryInput,
    cover: null,
    mediaAssetIds: [],
    artifacts: {},
});
galleryInput.push('/uploads/program/p1/y.webp');
strict_1.default.deepEqual(snapshotShared.gallery, ['/uploads/program/p1/x.webp']);
/* Snapshot dengan nilai kosong tetap sah: revisi tidak boleh mengarang isi. */
const emptySnapshot = (0, program_revision_1.programVersionSnapshot)({
    program: program({ kpiTukTarget: null, dampak: null, evaluasi: null, objectives: null, startDate: null }),
    gallery: [],
    cover: null,
    mediaAssetIds: [],
    artifacts: {},
});
strict_1.default.equal(emptySnapshot.kpiTukTarget, null);
strict_1.default.deepEqual(emptySnapshot.objectives, [], 'objectives non-array menjadi daftar kosong, bukan nilai karangan');
strict_1.default.equal(emptySnapshot.startDate, null);
/* Kolom yang ditulis saat promosi. */
const write = (0, program_revision_1.programContentWrite)({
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
}, snapshot);
strict_1.default.equal(write.namaProker, 'Judul usulan');
strict_1.default.equal(write.publicationStatus, 'PUBLISHED');
strict_1.default.equal(write.rejectionReason, null);
strict_1.default.equal('executionStatus' in write, false, 'status pelaksanaan TIDAK dipromosikan: publikasi dan pelaksanaan adalah dua hal berbeda');
strict_1.default.deepEqual(write.objectives, ['Tujuan usulan']);
/* Usulan tanpa objectives memakai snapshot, bukan array kosong yang menghapus tujuan. */
const writeWithoutObjectives = (0, program_revision_1.programContentWrite)({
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
}, snapshot);
strict_1.default.deepEqual(writeWithoutObjectives.objectives, ['Tujuan satu'], 'objectives null pada baris revisi berarti "tidak diubah", bukan "kosongkan"');
/* Pemulihan mengembalikan kolom APA ADANYA, termasuk status pelaksanaan. */
const restore = (0, program_revision_1.programContentRestore)(snapshot);
strict_1.default.equal(restore.namaProker, 'Judul terbit');
strict_1.default.equal(restore.executionStatus, 'COMPLETED');
strict_1.default.equal(restore.publicationStatus, 'PUBLISHED');
strict_1.default.equal(restore.startDate.toISOString(), '2026-03-01T00:00:00.000Z');
strict_1.default.equal(restore.endDate, null);
/* -------------------------------------------------------------------------- */
/* 6. Perbandingan yang dibaca reviewer                                       */
/* -------------------------------------------------------------------------- */
const diff = (0, program_revision_1.programRevisionDiff)({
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
strict_1.default.equal(byField.get('title')?.changed, true);
strict_1.default.equal(byField.get('description')?.changed, false);
strict_1.default.equal(byField.get('schedule')?.changed, true);
strict_1.default.equal(byField.get('gallery')?.changed, true);
strict_1.default.equal(byField.get('cover')?.changed, true);
strict_1.default.equal(byField.get('artifact.proposal')?.changed, true);
strict_1.default.equal(byField.get('evaluasi')?.changed, true);
strict_1.default.equal(byField.get('artifact.lpj')?.changed, false, 'dokumen yang sama di kedua sisi tidak dilaporkan berubah');
strict_1.default.equal(byField.get('schedule')?.before, '2026-03-01');
strict_1.default.equal(byField.get('schedule')?.after, '2026-04-01 - 2026-04-03');
/* Setiap kolom yang dipromosikan HARUS muncul di perbandingan. */
for (const field of ['title', 'description', 'objectives', 'format', 'schedule', 'kpiTukTarget', 'dampak', 'evaluasi', 'gallery', 'cover']) {
    strict_1.default.ok(byField.has(field), `perbandingan harus memuat bagian "${field}"`);
}
/* Kolom kosong ditampilkan jujur, bukan sebagai string kosong yang ambigu. */
const emptyDiff = (0, program_revision_1.programRevisionDiff)({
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
strict_1.default.deepEqual(emptyDiff.filter((entry) => entry.changed), [], 'revisi yang belum disentuh tidak melaporkan perubahan palsu');
strict_1.default.equal((0, program_revision_1.programRevisionHasChanges)(emptyDiff), false);
strict_1.default.ok((0, program_revision_1.programRevisionHasChanges)(diff));
strict_1.default.equal((0, program_revision_1.programRevisionDiffSummary)(emptyDiff), 'Tidak ada perubahan isi dibanding versi terbit.');
strict_1.default.match((0, program_revision_1.programRevisionDiffSummary)(diff), /bagian berubah:/);
/* -------------------------------------------------------------------------- */
/* 7. Pembersihan sadar-rujukan setelah promosi                               */
/* -------------------------------------------------------------------------- */
const candidates = (0, program_revision_1.promotionCleanupCandidates)({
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
strict_1.default.deepEqual(candidates, ['/uploads/program/p1/lama.webp'], 'hanya berkas kelolaan yang benar-benar tidak lagi dipakai yang menjadi kandidat');
strict_1.default.ok(!candidates.some((key) => key.startsWith('/uploads/proker/')), 'arsip hasil rekonsiliasi tidak pernah dapat disentuh jalur pembersihan ini');
strict_1.default.ok(!candidates.some((key) => key.startsWith('/assets/')), 'aset statis repo tidak pernah dapat disentuh');
/* Kunci staging yang sudah dipromosikan boleh dibersihkan setelah tidak dirujuk. */
strict_1.default.deepEqual((0, program_revision_1.promotionCleanupCandidates)({
    previousGalleryKeys: ['program/p1/tahanan.webp'],
    promotedGalleryKeys: [],
    managedPublicPrefix: '/uploads/program/',
    managedStagingPrefix: 'program/',
}), ['program/p1/tahanan.webp']);
/* Kunci staging dengan pola mencurigakan tidak pernah masuk daftar. */
strict_1.default.deepEqual((0, program_revision_1.promotionCleanupCandidates)({
    previousGalleryKeys: ['program/../rahasia.webp', '/program/p1/x.webp'],
    promotedGalleryKeys: [],
    managedPublicPrefix: '/uploads/program/',
    managedStagingPrefix: 'program/',
}), [], 'kunci yang keluar dari storage kelolaan tidak pernah menjadi kandidat');
/* -------------------------------------------------------------------------- */
/* 8. Versi yang pernah tayang tidak pernah dianggap sampah                   */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_revision_1.isRetainedProgramRevision)({ publicationStatus: 'PUBLISHED' }), true);
strict_1.default.equal((0, program_revision_1.isRetainedProgramRevision)({ publicationStatus: 'ARCHIVED' }), true);
strict_1.default.equal((0, program_revision_1.isRetainedProgramRevision)({ publicationStatus: 'DRAFT', publishedAt: new Date() }), true, 'baris yang pernah tayang tetap dipertahankan walau statusnya sudah berubah');
strict_1.default.equal((0, program_revision_1.isRetainedProgramRevision)({ publicationStatus: 'DRAFT' }), false);
strict_1.default.equal((0, program_revision_1.isRetainedProgramRevision)({ publicationStatus: 'REJECTED' }), false);
