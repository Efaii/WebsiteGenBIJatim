"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const program_artifact_1 = require("../domain/program-artifact");
/*
 * Siklus hidup dokumen privat Program Kerja (T11 / #126).
 *
 * Yang diuji di sini adalah keputusan yang paling mahal akibatnya bila salah:
 *
 * 1. Berkas yang diterima benar-benar PDF (magic bytes), bukan sekadar bernama
 *    .pdf atau mengaku `application/pdf`.
 * 2. Mengganti dokumen pada program TERBIT tidak pernah langsung berlaku; ia
 *    menjadi usulan yang menunggu revisi, sehingga dokumen yang tayang utuh.
 * 3. Promosi hanya menyentuh baris usulan milik revisi itu, dan pensiun tanpa
 *    menghapus.
 * 4. Kelayakan baca/unduh tetap seperti aturan yang sudah berlaku, ditambah
 *    satu pembatas untuk usulan.
 * 5. Reklamasi sadar rujukan: tidak ada baris terbit/draft-aktif yang masuk
 *    daftar reclaimable, dan tidak ada fungsi di sini yang menghapus berkas.
 *
 * Semua fungsi diuji sebagai fungsi MURNI: tidak ada Prisma, tidak ada disk,
 * tidak ada koneksi MySQL. Bukti runtime (transaksi, kunci Periode, HTTP)
 * dijalankan pada verifikasi terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
/* -------------------------------------------------------------------------- */
/* 1. Validasi berkas yang sebenarnya                                         */
/* -------------------------------------------------------------------------- */
const pdfBuffer = (extra = '') => Buffer.from(`%PDF-1.7\n${extra}\n%%EOF\n`, 'utf8');
const accepted = (0, program_artifact_1.validateProgramArtifactFile)({
    mimetype: 'application/pdf',
    originalname: 'proposal.pdf',
    size: 1024,
    buffer: pdfBuffer(),
});
strict_1.default.equal(accepted.ok, true, 'PDF sah harus diterima');
strict_1.default.equal(accepted.ok && accepted.byteSize, pdfBuffer().length);
/*
 * Inti aturan: NAMA dan MIMETYPE tidak cukup. Berkas yang mengaku PDF tetapi
 * isinya bukan PDF harus DITOLAK, karena itulah satu-satunya cara mencegah
 * berkas sembarang disajikan sebagai dokumen.
 */
for (const [name, file] of [
    ['mimetype PDF tapi isi teks', { mimetype: 'application/pdf', originalname: 'x.pdf', size: 20, buffer: Buffer.from('bukan pdf sama sekali') }],
    ['ekstensi .pdf tapi isi ZIP', { mimetype: 'application/pdf', originalname: 'x.pdf', size: 4, buffer: Buffer.from('PK\u0003\u0004') }],
    ['ekstensi .pdf tapi isi PNG', { mimetype: 'application/pdf', originalname: 'x.pdf', size: 8, buffer: Buffer.from('\u0089PNG\r\n\u001a\n', 'binary') }],
    ['header PDF di tengah berkas', { mimetype: 'application/pdf', originalname: 'x.pdf', size: 16, buffer: Buffer.from('padding%PDF-1.7') }],
]) {
    const result = (0, program_artifact_1.validateProgramArtifactFile)(file);
    strict_1.default.equal(result.ok, false, `${name} harus ditolak`);
    strict_1.default.equal(result.ok === false && result.status, 415, `${name} harus 415`);
    strict_1.default.equal(result.ok === false && result.code, 'UNSUPPORTED_MEDIA_TYPE');
}
/* Nama atau mimetype yang salah juga ditolak, walaupun isinya PDF sah. */
for (const [name, file] of [
    ['mimetype salah', { mimetype: 'text/plain', originalname: 'x.pdf', size: 20, buffer: pdfBuffer() }],
    ['bukan .pdf', { mimetype: 'application/pdf', originalname: 'x.docx', size: 20, buffer: pdfBuffer() }],
    ['tanpa ekstensi', { mimetype: 'application/pdf', originalname: 'x', size: 20, buffer: pdfBuffer() }],
]) {
    const result = (0, program_artifact_1.validateProgramArtifactFile)(file);
    strict_1.default.equal(result.ok, false, `${name} harus ditolak`);
    strict_1.default.equal(result.ok === false && result.status, 415);
}
/* Berkas kosong dan berkas yang hilang tidak pernah lolos. */
strict_1.default.equal((0, program_artifact_1.validateProgramArtifactFile)(null).ok, false);
strict_1.default.equal((0, program_artifact_1.validateProgramArtifactFile)(undefined).ok, false);
strict_1.default.equal((0, program_artifact_1.validateProgramArtifactFile)({ mimetype: 'application/pdf', originalname: 'x.pdf' }).ok, false);
const emptyResult = (0, program_artifact_1.validateProgramArtifactFile)({
    mimetype: 'application/pdf',
    originalname: 'x.pdf',
    size: 0,
    buffer: Buffer.alloc(0),
});
strict_1.default.equal(emptyResult.ok, false);
strict_1.default.equal(emptyResult.ok === false && emptyResult.status, 400);
/* Batas ukuran: tepat 10 MB diterima, satu byte lebih ditolak dengan 415. */
const atLimit = (0, program_artifact_1.validateProgramArtifactFile)({
    mimetype: 'application/pdf',
    originalname: 'besar.pdf',
    size: program_artifact_1.PROGRAM_ARTIFACT_MAX_BYTES,
    buffer: pdfBuffer(),
});
strict_1.default.equal(atLimit.ok, true, 'tepat 10 MB masih diterima');
const overLimit = (0, program_artifact_1.validateProgramArtifactFile)({
    mimetype: 'application/pdf',
    originalname: 'besar.pdf',
    size: program_artifact_1.PROGRAM_ARTIFACT_MAX_BYTES + 1,
    buffer: pdfBuffer(),
});
strict_1.default.equal(overLimit.ok, false);
strict_1.default.equal(overLimit.ok === false && overLimit.status, 415);
/* Pesan menyebut batas yang berlaku supaya pengguna tahu angkanya. */
strict_1.default.match(overLimit.ok === false ? overLimit.message : '', /10 MB/);
/* Ukuran dipercaya dari `size`, tetapi jatuh ke panjang buffer bila tidak ada. */
const sizeFromBuffer = (0, program_artifact_1.validateProgramArtifactFile)({
    mimetype: 'application/pdf',
    originalname: 'x.pdf',
    buffer: pdfBuffer(),
});
strict_1.default.equal(sizeFromBuffer.ok, true);
strict_1.default.equal(sizeFromBuffer.ok && sizeFromBuffer.byteSize, pdfBuffer().length);
/* Tanda tangan yang dipakai adalah `%PDF-` pada byte 0. */
strict_1.default.equal(program_artifact_1.PDF_MAGIC_BYTES.toString('utf8'), '%PDF-');
strict_1.default.equal((0, program_artifact_1.formatArtifactBytes)(9.5 * 1024 * 1024), '9.5 MB');
strict_1.default.equal((0, program_artifact_1.formatArtifactBytes)(2048), '2 KB');
strict_1.default.equal((0, program_artifact_1.formatArtifactBytes)(10), '1 KB', 'pembulatan terkecil tetap 1 KB');
/* -------------------------------------------------------------------------- */
/* 2. Matriks tulis: LIVE vs STAGED vs tolak                                  */
/* -------------------------------------------------------------------------- */
const plan = (input) => (0, program_artifact_1.planProgramArtifactWrite)(input);
/* Jenis berkas tidak dikenal: 400, bukan diabaikan. */
for (const kind of ['', 'dokumen', 'PROPOSAL', 'proposal ']) {
    const result = plan({ kind, publicationStatus: 'DRAFT', hasLiveArtifact: false, activeRevisionId: null });
    strict_1.default.equal(result.ok, false, `kind ${JSON.stringify(kind)} harus ditolak`);
    strict_1.default.equal(result.ok === false && result.status, 400);
}
/* Baseline: Proposal pada draft/penolakan langsung berlaku. */
for (const status of ['DRAFT', 'REJECTED']) {
    const result = plan({ kind: 'proposal', publicationStatus: status, hasLiveArtifact: false, activeRevisionId: null });
    strict_1.default.equal(result.ok, true, `Proposal pada ${status} harus boleh`);
    strict_1.default.equal(result.ok && result.visibility, 'LIVE');
    strict_1.default.equal(result.ok && result.revisionId, null);
    strict_1.default.equal(result.ok && result.supersedeLive, true, 'dokumen lama belum terbit dipensiunkan, bukan dihapus');
}
/* Baseline: Proposal TIDAK boleh pada status lain. */
for (const status of ['SUBMITTED', 'APPROVED', 'PUBLISHED', 'ARCHIVED']) {
    const result = plan({ kind: 'proposal', publicationStatus: status, hasLiveArtifact: false, activeRevisionId: null });
    strict_1.default.equal(result.ok, false, `Proposal pada ${status} harus ditolak`);
    strict_1.default.equal(result.ok === false && result.status, 403);
}
/* Baseline: LPJ hanya setelah disetujui/terbit. */
for (const status of ['DRAFT', 'REJECTED', 'SUBMITTED', 'ARCHIVED']) {
    const result = plan({ kind: 'lpj', publicationStatus: status, hasLiveArtifact: false, activeRevisionId: null });
    strict_1.default.equal(result.ok, false, `LPJ pada ${status} harus ditolak`);
    strict_1.default.equal(result.ok === false && result.status, 403);
    strict_1.default.match(result.ok === false ? result.message : '', /disetujui/);
}
/*
 * LPJ PERTAMA pada program terbit: melengkapi, bukan mengganti. Tidak ada
 * dokumen terbit yang dilindungi, jadi langsung berlaku — operator tidak
 * dipaksa membuat revisi hanya untuk mengunggah LPJ pertama.
 */
for (const status of ['APPROVED', 'PUBLISHED']) {
    const result = plan({ kind: 'lpj', publicationStatus: status, hasLiveArtifact: false, activeRevisionId: null });
    strict_1.default.equal(result.ok, true, `LPJ pertama pada ${status} harus boleh langsung`);
    strict_1.default.equal(result.ok && result.visibility, 'LIVE');
}
/* -------------------------------------------------------------------------- */
/* 3. INTI: mengganti dokumen terbit TIDAK PERNAH menimpa                    */
/* -------------------------------------------------------------------------- */
/*
 * Proposal pada program terbit yang SUDAH punya dokumen berlaku: inilah
 * penggantian. Tanpa revisi aktif, permintaan ditolak dengan penjelasan yang
 * dapat ditindaklanjuti — bukan diam-diam menimpa berkas yang dilayani.
 */
const replacePublishedNoRevision = plan({
    kind: 'proposal',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: true,
    activeRevisionId: null,
});
strict_1.default.equal(replacePublishedNoRevision.ok, false, 'penggantian tanpa revisi harus ditolak');
strict_1.default.equal(replacePublishedNoRevision.ok === false && replacePublishedNoRevision.status, 403);
strict_1.default.match(replacePublishedNoRevision.ok === false ? replacePublishedNoRevision.message : '', /revisi/i, 'pesan harus menyebut revisi sebagai jalan keluarnya');
/* LPJ pada program terbit yang sudah punya LPJ: sama, ini penggantian. */
const replaceLpjNoRevision = plan({
    kind: 'lpj',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: true,
    activeRevisionId: null,
});
strict_1.default.equal(replaceLpjNoRevision.ok, false);
strict_1.default.equal(replaceLpjNoRevision.ok === false && replaceLpjNoRevision.status, 403);
/*
 * URUTAN PEMERIKSAAN.
 *
 * Kasus penggantian harus diperiksa SEBELUM gerbang status baseline. Bila
 * terbalik, mengganti Proposal pada program terbit akan ditolak sebagai
 * "Proposal hanya untuk draft" — pesan yang salah dan jalan keluar yang hilang.
 * Uji ini mengunci urutannya: pesannya harus menyebut revisi, bukan draft.
 */
/*
 * Hasil disimpan pada variabel bertipe union secara eksplisit, dan kedua cabang
 * diperiksa SEBELUM `assert.equal` dipanggil.
 *
 * `assert.equal(hasil.ok, true)` di @types/node adalah assertion signature yang
 * MENYEMPITKAN tipe; kalau dipanggil lebih dulu, cabang `else` menjadi `never`
 * dan tidak dapat dikompilasi. Karena itu percabangannya didahulukan.
 */
const replaceProposalOrdering = plan({
    kind: 'proposal',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: true,
    activeRevisionId: 'rev-1',
});
if (replaceProposalOrdering.ok) {
    strict_1.default.equal(replaceProposalOrdering.visibility, 'STAGED', 'penggantian Proposal pada program terbit harus menjadi usulan');
}
else {
    strict_1.default.fail(`penggantian Proposal pada program terbit harus diterima, bukan ditolak: ${replaceProposalOrdering.message}`);
}
/*
 * Gerbang status baseline TETAP berlaku bila belum ada dokumen berlaku:
 * Proposal pada program terbit tanpa Proposal tetap ditolak.
 */
const proposalOnPublishedWithoutLive = plan({
    kind: 'proposal',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: false,
    activeRevisionId: 'rev-1',
});
strict_1.default.equal(proposalOnPublishedWithoutLive.ok, false, 'Proposal baru pada program terbit tetap ditolak');
strict_1.default.equal(proposalOnPublishedWithoutLive.ok === false && proposalOnPublishedWithoutLive.status, 403);
strict_1.default.match(proposalOnPublishedWithoutLive.ok === false ? proposalOnPublishedWithoutLive.message : '', /draft/);
/*
 * APPROVED: dokumen BELUM dilayani publik, dan `createProgramRevision` hanya
 * menerima program PUBLISHED — sehingga menuntut revisi di sini akan membuat
 * operator buntu tanpa jalan keluar. Karena itu penggantian pada APPROVED tetap
 * langsung berlaku, dengan dokumen lama dipensiunkan (dipertahankan, bukan
 * dihapus). Begitu program terbit, aturan ketat di atas berlaku.
 *
 * Konsekuensinya dicatat jujur: mengganti dokumen saat APPROVED membatalkan
 * pembacaan reviewer sebelumnya, dan dokumen lama tetap dapat diunduh.
 */
const replaceLpjApproved = plan({
    kind: 'lpj',
    publicationStatus: 'APPROVED',
    hasLiveArtifact: true,
    activeRevisionId: null,
});
strict_1.default.equal(replaceLpjApproved.ok, true, 'APPROVED belum tayang, jadi penggantian langsung masih dapat dilayani');
strict_1.default.equal(replaceLpjApproved.ok && replaceLpjApproved.visibility, 'LIVE');
strict_1.default.equal(replaceLpjApproved.ok && replaceLpjApproved.supersedeLive, true, 'dokumen lama dipensiunkan, bukan ditimpa atau dihapus');
/* Batasnya jelas: begitu PUBLISHED, penggantian tanpa revisi ditolak. */
strict_1.default.equal((0, program_artifact_1.hasPublishedVersion)('APPROVED'), false);
strict_1.default.equal((0, program_artifact_1.hasPublishedVersion)('PUBLISHED'), true);
strict_1.default.equal((0, program_artifact_1.hasPublishedVersion)('DRAFT'), false);
/*
 * Kombinasi lengkap untuk LPJ: satu-satunya jalur STAGED adalah program terbit
 * yang dokumennya sudah ada.
 */
const stagedLpj = plan({
    kind: 'lpj',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: true,
    activeRevisionId: 'rev-1',
});
strict_1.default.equal(stagedLpj.ok && stagedLpj.visibility, 'STAGED');
/*
 * Dengan revisi aktif, penggantinya menjadi USULAN: dokumen yang tayang TIDAK
 * disentuh (`supersedeLive: false`), dan usulan dirujuk revisi itu.
 */
for (const kind of ['proposal', 'lpj']) {
    const result = plan({
        kind,
        publicationStatus: 'PUBLISHED',
        hasLiveArtifact: true,
        activeRevisionId: 'rev-1',
    });
    strict_1.default.equal(result.ok, true, `${kind} dengan revisi aktif harus boleh sebagai usulan`);
    strict_1.default.equal(result.ok && result.visibility, 'STAGED');
    strict_1.default.equal(result.ok && result.revisionId, 'rev-1');
    strict_1.default.equal(result.ok && result.supersedeLive, false, 'jalur usulan TIDAK BOLEH menyentuh baris LIVE');
}
/* Usulan tidak ditumpuk: satu usulan menunggu sudah cukup. */
const duplicateStaged = plan({
    kind: 'proposal',
    publicationStatus: 'PUBLISHED',
    hasLiveArtifact: true,
    activeRevisionId: 'rev-1',
    stagedCount: 1,
});
strict_1.default.equal(duplicateStaged.ok, false, 'usulan kedua harus ditolak');
strict_1.default.equal(duplicateStaged.ok === false && duplicateStaged.status, 409);
/* -------------------------------------------------------------------------- */
/* 4. Baris, keadaan, dan pemilihan dokumen yang berlaku                      */
/* -------------------------------------------------------------------------- */
const row = (overrides = {}) => ({
    id: 'a1',
    programKerjaId: 'p1',
    kind: 'proposal',
    storageKey: 'private/program/p1/secret.pdf',
    originalFilename: 'proposal.pdf',
    mimeType: 'application/pdf',
    byteSize: 1000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    visibility: 'LIVE',
    revisionId: null,
    ...overrides,
});
/*
 * Baris WARISAN tidak punya nilai `visibility` (kolomnya baru). Ia harus
 * diperlakukan LIVE: dokumen lama tidak boleh tampak "hilang" hanya karena
 * kolom barunya belum ada.
 */
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)(null), 'LIVE');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)(undefined), 'LIVE');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)(''), 'LIVE');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)('entah'), 'LIVE');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)('live'), 'LIVE', 'nilai kecil dinormalkan');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)('staged'), 'STAGED');
strict_1.default.equal((0, program_artifact_1.normalizeArtifactVisibility)('SUPERSEDED'), 'SUPERSEDED');
/* Dokumen berlaku = LIVE terbaru per jenis. */
const rows = [
    row({ id: 'old', createdAt: new Date('2026-01-01T00:00:00.000Z'), visibility: 'SUPERSEDED' }),
    row({ id: 'live', createdAt: new Date('2026-02-01T00:00:00.000Z'), visibility: 'LIVE' }),
    row({
        id: 'staged',
        createdAt: new Date('2026-03-01T00:00:00.000Z'),
        visibility: 'STAGED',
        revisionId: 'rev-1',
    }),
    row({ id: 'lpj-live', kind: 'lpj', visibility: 'LIVE' }),
];
strict_1.default.equal((0, program_artifact_1.currentProgramArtifact)(rows, 'proposal')?.id, 'live');
strict_1.default.equal((0, program_artifact_1.currentProgramArtifact)(rows, 'proposal')?.id === 'staged', false, 'usulan bukan dokumen berlaku');
strict_1.default.equal((0, program_artifact_1.currentProgramArtifact)(rows, 'lpj')?.id, 'lpj-live');
strict_1.default.equal((0, program_artifact_1.currentProgramArtifact)(rows, 'tidak-ada'), null);
strict_1.default.equal((0, program_artifact_1.stagedProgramArtifact)(rows, 'proposal')?.id, 'staged');
strict_1.default.equal((0, program_artifact_1.stagedProgramArtifact)(rows, 'proposal', 'rev-1')?.id, 'staged');
strict_1.default.equal((0, program_artifact_1.stagedProgramArtifact)(rows, 'proposal', 'rev-lain'), null, 'usulan milik revisi lain tidak terlihat');
const slot = (0, program_artifact_1.programArtifactSlot)(rows, 'proposal');
strict_1.default.equal(slot.live?.id, 'live');
strict_1.default.equal(slot.staged?.id, 'staged');
strict_1.default.equal(slot.historyCount, 1, 'dokumen lama dihitung sebagai riwayat, bukan dihapus');
/* Sisa unggahan berganda baseline: yang terbaru berlaku, yang lama tetap ada. */
const duplicates = [
    row({ id: 'v1', createdAt: new Date('2026-01-01T00:00:00.000Z') }),
    row({ id: 'v2', createdAt: new Date('2026-01-02T00:00:00.000Z') }),
];
strict_1.default.equal((0, program_artifact_1.currentProgramArtifact)(duplicates, 'proposal')?.id, 'v2');
/* -------------------------------------------------------------------------- */
/* 5. Promosi & rollback — seam yang dipakai T12                              */
/* -------------------------------------------------------------------------- */
const promotionRows = [
    row({ id: 'live-proposal', visibility: 'LIVE' }),
    row({ id: 'staged-proposal', visibility: 'STAGED', revisionId: 'rev-1' }),
    row({ id: 'other-revision', visibility: 'STAGED', revisionId: 'rev-2' }),
    row({ id: 'lpj-live', kind: 'lpj', visibility: 'LIVE' }),
];
const promotion = (0, program_artifact_1.planProgramArtifactPromotion)(promotionRows, 'rev-1');
strict_1.default.deepEqual(promotion.promote, ['staged-proposal'], 'hanya usulan revisi ini yang naik');
strict_1.default.deepEqual(promotion.supersede, ['live-proposal'], 'hanya dokumen berlaku kind itu yang dipensiunkan');
strict_1.default.equal(promotion.promote.includes('other-revision'), false, 'usulan revisi lain TIDAK BOLEH ikut dipromosikan');
strict_1.default.equal(promotion.supersede.includes('lpj-live'), false, 'kind lain TIDAK BOLEH ikut dipensiunkan');
/* Revisi tanpa usulan: tidak ada yang berubah, bukan menghapus dokumen. */
const emptyPromotion = (0, program_artifact_1.planProgramArtifactPromotion)([row({ id: 'only' })], 'rev-9');
strict_1.default.deepEqual(emptyPromotion.promote, []);
strict_1.default.deepEqual(emptyPromotion.supersede, []);
/* Rollback membalik tepat apa yang dipromosikan. */
const rollback = (0, program_artifact_1.planProgramArtifactRollback)(promotion);
strict_1.default.deepEqual(rollback.demote, ['staged-proposal']);
strict_1.default.deepEqual(rollback.restore, ['live-proposal']);
/* -------------------------------------------------------------------------- */
/* 6. Kelayakan baca & unduh                                                  */
/* -------------------------------------------------------------------------- */
const readBase = {
    role: 'ADMIN_GLOBAL',
    publicationStatus: 'DRAFT',
    programCommissariatId: 'kom-1',
    authorAccountId: 'acc-owner',
    actorAccountId: 'acc-owner',
    actorCommissariatId: 'kom-1',
    actorPeriodId: 'per-1',
    programPeriodId: 'per-1',
    actorDivisionId: 'div-1',
    programDivisionId: 'div-1',
};
/* Admin Global selalu boleh membaca metadata. */
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)(readBase), true);
/* Lintas Komisariat hanya konten terbit (kelayakan yang sudah berlaku). */
for (const status of ['APPROVED', 'PUBLISHED']) {
    strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({
        ...readBase,
        role: 'SEKRETARIS_UMUM',
        publicationStatus: status,
        actorCommissariatId: 'kom-lain',
        actorAccountId: 'acc-lain',
    }), true, `konten ${status} boleh dibaca lintas Komisariat`);
}
for (const status of ['DRAFT', 'SUBMITTED', 'REJECTED', 'ARCHIVED']) {
    strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({
        ...readBase,
        role: 'SEKRETARIS_UMUM',
        publicationStatus: status,
        actorCommissariatId: 'kom-lain',
        actorAccountId: 'acc-lain',
    }), false, `metadata ${status} scope lain TIDAK BOLEH terbaca`);
}
/* Pemilik pada penugasan tulisnya boleh membaca draft-nya sendiri. */
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_DIVISI', publicationStatus: 'DRAFT' }), true);
/* Cross-Komisariat, cross-Periode, cross-Divisi: ditolak. */
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_DIVISI', publicationStatus: 'DRAFT', actorCommissariatId: 'kom-2' }), false);
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_DIVISI', publicationStatus: 'DRAFT', actorPeriodId: 'per-2' }), false);
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_DIVISI', publicationStatus: 'DRAFT', actorDivisionId: 'div-2' }), false);
/* Sekretaris umum tidak terikat Divisi saat menulis. */
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_UMUM', publicationStatus: 'DRAFT', actorDivisionId: null }), true);
/* Baris warisan tanpa pemilik: TIDAK PERNAH ditebak. */
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'SEKRETARIS_DIVISI', publicationStatus: 'DRAFT', authorAccountId: null }), false, 'baris tanpa authorAccountId tidak boleh menjadi milik siapa pun');
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: null, publicationStatus: 'PUBLISHED' }), false, 'tanpa peran ditolak');
strict_1.default.equal((0, program_artifact_1.canReadProgramArtifacts)({ ...readBase, role: 'REVIEWER', publicationStatus: 'PUBLISHED' }), false, 'peran tak dikenal ditolak');
/*
 * Unduh: aturan lama dipertahankan, usulan hanya untuk Admin Global.
 * `eligible` di sini adalah hasil `canDownloadProgramArtifact` yang sudah diuji
 * di `cms-program-detail.test.ts`; lapisan ini hanya mempersempit.
 */
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: true, visibility: 'LIVE', role: 'SEKRETARIS_UMUM' }), true);
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: true, visibility: 'SUPERSEDED', role: 'SEKRETARIS_UMUM' }), true, 'dokumen lama tidak dicabut aksesnya');
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: true, visibility: 'STAGED', role: 'SEKRETARIS_UMUM' }), false, 'usulan tidak terbuka untuk sekretaris');
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: true, visibility: 'STAGED', role: 'SEKRETARIS_DIVISI' }), false);
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: true, visibility: 'STAGED', role: 'ADMIN_GLOBAL' }), true, 'Admin Global boleh memeriksa usulan saat review');
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: false, visibility: 'LIVE', role: 'ADMIN_GLOBAL' }), false, 'kelayakan dasar tetap mengikat');
strict_1.default.equal((0, program_artifact_1.canDownloadProgramArtifactRow)({ eligible: false, visibility: 'STAGED', role: 'ADMIN_GLOBAL' }), false);
/* -------------------------------------------------------------------------- */
/* 7. Reklamasi sadar rujukan                                                 */
/* -------------------------------------------------------------------------- */
const retentionRows = [
    row({ id: 'live', visibility: 'LIVE' }),
    row({ id: 'superseded', visibility: 'SUPERSEDED' }),
    row({ id: 'staged-active', visibility: 'STAGED', revisionId: 'rev-active' }),
    row({ id: 'staged-orphan', visibility: 'STAGED', revisionId: 'rev-dead' }),
    row({ id: 'staged-no-revision', visibility: 'STAGED', revisionId: null }),
];
const retention = (0, program_artifact_1.reclaimableProgramArtifacts)(retentionRows, ['rev-active']);
const reclaimedIds = retention.reclaimable.map((item) => item.id).sort();
const retainedIds = retention.retain.map((item) => item.id).sort();
strict_1.default.deepEqual(retainedIds, ['live', 'staged-active'], 'dokumen berlaku dan usulan revisi aktif WAJIB dipertahankan');
strict_1.default.deepEqual(reclaimedIds, ['staged-no-revision', 'staged-orphan', 'superseded'], 'hanya riwayat dan usulan yatim yang boleh direklamasi');
strict_1.default.equal(retention.retain.some((item) => item.visibility === 'LIVE'), true, 'tidak ada baris LIVE yang boleh direklamasi');
strict_1.default.equal(retention.reclaimable.some((item) => item.visibility === 'LIVE'), false, 'reklamasi tidak pernah menyentuh dokumen berlaku');
