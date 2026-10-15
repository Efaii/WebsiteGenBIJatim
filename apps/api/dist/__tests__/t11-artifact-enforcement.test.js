"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
/*
 * Penegakan sisi server untuk dokumen privat Program Kerja (T11 / #126).
 *
 * Uji domain (`t11-program-artifact.test.ts`) membuktikan KEPUTUSAN murninya.
 * Berkas ini membuktikan keputusan itu benar-benar DIPANGGIL di jalur yang
 * menanganinya, dan bahwa tidak ada jalur alternatif yang melewatinya:
 *
 * 1. Setiap mutasi dokumen lewat `assertProgramOwner` DAN
 *    `assertPeriodMutationAccess` di dalam transaksi yang sama.
 * 2. `storageKey` tidak pernah diproyeksikan ke client.
 * 3. Tidak ada route publik/statis untuk dokumen, dan tidak ada `unlink` /
 *    penyapuan direktori di mana pun pada permukaan dokumen.
 * 4. Penggantian dokumen terbit selalu melewati `planProgramArtifactWrite`.
 * 5. Unggahan tidak pernah menyentuh status publikasi/pelaksanaan.
 *
 * Karena controller memakai Prisma dan tidak dapat dijalankan tanpa database,
 * pemeriksaan ini bersifat source-level. Perilaku runtime (transaksi, kunci
 * Periode, header HTTP) dijalankan pada verifikasi terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
/** Uji unit berjalan dari `dist/__tests__`; sumber TypeScript dibaca dari akar. */
const sourceRoot = [
    (0, node_path_1.resolve)(__dirname, '..', '..', 'src'),
    (0, node_path_1.resolve)(__dirname, '..'),
].find((candidate) => (0, node_fs_1.existsSync)((0, node_path_1.resolve)(candidate, 'controllers', 'program.controller.ts')));
strict_1.default.ok(sourceRoot, 'akar sumber API harus ditemukan');
const readSource = (...segments) => (0, node_fs_1.readFileSync)((0, node_path_1.resolve)(sourceRoot, ...segments), 'utf8');
/**
 * Kode tanpa komentar.
 *
 * Beberapa aturan memang DIJELASKAN di komentar (mis. "di sini tidak ada
 * `unlink`"), sehingga memeriksa teks mentah akan menuduh dokumentasinya
 * sendiri. Pemeriksaan kode karena itu membuang komentar baris dan blok lebih
 * dulu, supaya yang diuji benar-benar pernyataan yang dieksekusi.
 */
const codeOnly = (source) => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const controllerRaw = readSource('controllers', 'program.controller.ts');
const controller = codeOnly(controllerRaw);
const routesRaw = readSource('routes', 'program.route.ts');
const routes = codeOnly(routesRaw);
const middleware = codeOnly(readSource('middlewares', 'upload.middleware.ts'));
const domain = codeOnly(readSource('domain', 'program-artifact.ts'));
/**
 * Ambil satu blok deklarasi tingkat atas sampai deklarasi berikutnya.
 *
 * Dipotong dari sumber TANPA komentar supaya pemeriksaan `doesNotMatch` tidak
 * menuduh penjelasan yang justru mendokumentasikan larangannya.
 */
const blockOf = (name) => {
    const declaration = new RegExp(`(?:^|\\n)(?:export )?(?:const|async function) ${name}\\b`);
    const match = declaration.exec(controllerRaw);
    strict_1.default.ok(match, `blok ${name} harus ada di controller`);
    const rest = controllerRaw.slice(match.index + 1);
    const candidates = [rest.indexOf('\nexport '), rest.indexOf('\nconst '), rest.indexOf('\n/*')].filter((index) => index !== -1);
    const next = candidates.length > 0 ? Math.min(...candidates) : -1;
    return codeOnly(next === -1 ? rest : rest.slice(0, next));
};
/* -------------------------------------------------------------------------- */
/* 1. Otorisasi pada SETIAP mutasi dokumen                                    */
/* -------------------------------------------------------------------------- */
/*
 * Inilah aturan yang paling mudah rusak saat menambah endpoint. Setiap handler
 * yang menulis dokumen harus memuat ketiganya, di dalam transaksi yang sama.
 */
for (const handler of ['uploadProgramArtifact', 'deleteProgramArtifact']) {
    const block = blockOf(handler);
    strict_1.default.match(block, /assertProgramOwner\(req, program\)/, `${handler} harus memeriksa kepemilikan`);
    strict_1.default.match(block, /assertPeriodMutationAccess\(/, `${handler} harus melewati kebijakan periode`);
    strict_1.default.match(block, /authorAccountId/, `${handler} harus menangani baris warisan tanpa pemilik`);
    strict_1.default.match(block, /Program Kerja lama tanpa pemilik akun tidak dapat diubah/, `${handler} tidak boleh menebak kepemilikan baris warisan`);
    /* Mutasi harus berjalan di dalam transaksi supaya kunci Periode berlaku. */
    strict_1.default.match(block, /\$transaction\(/, `${handler} harus berjalan di dalam transaksi`);
    /*
     * Status publikasi dibaca ULANG di dalam transaksi, bukan dari klien: itulah
     * yang membuat formulir basi tidak dapat mengganti dokumen yang sudah terbit.
     */
    strict_1.default.doesNotMatch(block, /req\.body[^\n]*publicationStatus/, `${handler} tidak boleh menerima status publikasi dari klien`);
}
/* -------------------------------------------------------------------------- */
/* 2. Penggantian dokumen terbit selalu lewat domain                          */
/* -------------------------------------------------------------------------- */
const uploadBlock = blockOf('uploadProgramArtifact');
strict_1.default.match(uploadBlock, /planProgramArtifactWrite\(/, 'LIVE/STAGED harus diputuskan `planProgramArtifactWrite`, bukan di controller');
/*
 * `plan.visibility` yang dipakai saat menulis, sehingga tidak ada cara menulis
 * `LIVE` langsung tanpa melewati keputusan itu.
 */
strict_1.default.match(uploadBlock, /visibility:\s*plan\.visibility/);
/* Jalur usulan tidak boleh menyentuh baris LIVE. */
strict_1.default.match(uploadBlock, /if \(plan\.supersedeLive\)/, 'pensiun dokumen lama hanya pada jalur yang bukan usulan');
strict_1.default.match(uploadBlock, /visibility:\s*'SUPERSEDED'/);
/* Validasi berkas memakai domain bersama, bukan pemeriksaan lokal. */
strict_1.default.match(uploadBlock, /validateProgramArtifactFile\(/, 'validasi berkas harus memakai domain bersama');
strict_1.default.doesNotMatch(uploadBlock, /subarray\(0, 5\)/, 'pemeriksaan magic bytes tidak boleh diduplikasi di controller');
/* -------------------------------------------------------------------------- */
/* 3. Tidak ada kebocoran storageKey                                          */
/* -------------------------------------------------------------------------- */
/*
 * Proyeksi metadata adalah satu-satunya bentuk dokumen yang dikirim ke client.
 * `storageKey` tidak boleh ada di dalamnya, dan tidak boleh ada proyeksi lain
 * yang dibuat di tempat lain.
 */
const projectionBlock = blockOf('projectProgramArtifact');
strict_1.default.doesNotMatch(projectionBlock, /storageKey/, 'proyeksi dokumen TIDAK BOLEH menyertakan storageKey');
strict_1.default.match(projectionBlock, /state:/, 'proyeksi harus menyebut keadaan dokumen secara eksplisit');
/* Pemilihan kolom untuk dibaca juga tidak pernah mengambil `storageKey`. */
const selectStart = controllerRaw.indexOf('export const PROGRAM_ARTIFACT_ROW_SELECT');
strict_1.default.ok(selectStart !== -1, 'PROGRAM_ARTIFACT_ROW_SELECT harus ada');
const selectBlock = codeOnly(controllerRaw.slice(selectStart, controllerRaw.indexOf('};', selectStart)));
strict_1.default.doesNotMatch(selectBlock, /storageKey/, 'storageKey tidak boleh dipilih untuk proyeksi client');
/* Kolom yang diproyeksikan justru yang dibutuhkan UI, bukan kunci storage. */
for (const column of ['id', 'kind', 'originalFilename', 'byteSize', 'visibility', 'revisionId']) {
    strict_1.default.match(selectBlock, new RegExp(`${column}:\\s*true`), `${column} harus ikut dipilih`);
}
/*
 * Daftar CMS: pemilihan artifact TIDAK boleh menyertakan `storageKey`.
 *
 * Diperiksa pada blok `select`-nya, bukan seluruh fungsi: komentarnya memang
 * menyebut kata itu untuk menjelaskan bahwa kolomnya sengaja tidak diambil.
 */
const listBlock = blockOf('listCmsPrograms');
const listSelectStart = listBlock.indexOf('artifacts: {');
strict_1.default.ok(listSelectStart !== -1, 'daftar CMS harus memilih metadata artifact');
const listSelectBlock = listBlock.slice(listSelectStart, listBlock.indexOf('},', listSelectStart));
strict_1.default.doesNotMatch(listSelectBlock, /storageKey/, 'daftar/detail CMS tidak boleh mengambil storageKey');
/* Tidak ada endpoint atau berkas yang menyajikan dokumen secara statis. */
for (const [name, source] of [['routes', routes], ['controller', controller]]) {
    strict_1.default.doesNotMatch(source, /express\.static|res\.sendFile\(\s*privateStoragePath/, `${name} tidak boleh menyajikan dokumen lewat jalur statis`);
}
/* Satu-satunya jalur unduh memakai `res.download` + aturan domain. */
const downloadBlock = blockOf('downloadProgramArtifact');
strict_1.default.match(downloadBlock, /canDownloadProgramArtifact\(/, 'kelayakan dasar tetap dipakai');
strict_1.default.match(downloadBlock, /canDownloadProgramArtifactRow\(/, 'pembatas usulan harus dipakai pada jalur unduh');
strict_1.default.match(downloadBlock, /res\.download\(/);
/* -------------------------------------------------------------------------- */
/* 4. Tidak ada penghapusan berkas fisik                                      */
/* -------------------------------------------------------------------------- */
/*
 * Permintaan eksplisit tiket: pembersihan sadar rujukan, tanpa menyapu storage
 * bersama. Karena itu tidak boleh ada `unlink`/`rm` pada permukaan dokumen, dan
 * pembatalan usulan hanya menghapus BARIS.
 */
for (const [name, source] of [
    ['controller', controller],
    ['domain', domain],
]) {
    strict_1.default.doesNotMatch(source, /\bunlink\b/, `${name} tidak boleh menghapus berkas fisik`);
    strict_1.default.doesNotMatch(source, /\bfs\.rm\b/, `${name} tidak boleh menyapu direktori storage`);
    strict_1.default.doesNotMatch(source, /rmdir/, `${name} tidak boleh menyapu direktori storage`);
}
const deleteBlock = blockOf('deleteProgramArtifact');
strict_1.default.match(deleteBlock, /deleteMany\(/, 'pembatalan usulan menghapus BARIS, bukan berkas');
strict_1.default.match(deleteBlock, /visibility:\s*'STAGED'/, 'hanya usulan yang boleh dihapus');
strict_1.default.match(deleteBlock, /Hanya usulan pengganti yang belum disetujui dapat dibatalkan/, 'dokumen berlaku harus ditolak dengan penjelasan');
/* Riwayat dan dokumen berlaku tidak pernah dihapus. */
strict_1.default.doesNotMatch(deleteBlock, /visibility:\s*'(LIVE|SUPERSEDED)'[\s\S]{0,80}delete/, 'dokumen LIVE/SUPERSEDED tidak boleh dihapus');
/* -------------------------------------------------------------------------- */
/* 5. Seam promosi T12                                                        */
/* -------------------------------------------------------------------------- */
strict_1.default.match(controller, /export const promoteProgramArtifactsForRevision/, 'seam promosi harus diekspor untuk T12');
strict_1.default.match(controller, /export const rollbackProgramArtifactsForRevision/, 'seam rollback harus diekspor untuk T12');
const promoteBlock = blockOf('promoteProgramArtifactsForRevision');
strict_1.default.match(promoteBlock, /planProgramArtifactPromotion\(/, 'promosi memakai rencana domain, bukan logika kedua');
strict_1.default.match(promoteBlock, /tx:\s*Prisma\.TransactionClient/, 'promosi harus menerima transaksi pemanggil');
strict_1.default.match(promoteBlock, /visibility:\s*'SUPERSEDED'/, 'dokumen lama dipensiunkan, bukan dihapus');
/* -------------------------------------------------------------------------- */
/* 6. Unggahan tidak pernah mengubah status                                   */
/* -------------------------------------------------------------------------- */
/*
 * Unggahan TIDAK BOLEH mengajukan atau menerbitkan. Menyentuh status publikasi
 * atau pelaksanaan dari jalur dokumen akan melewati keputusan review.
 */
for (const handler of ['uploadProgramArtifact', 'deleteProgramArtifact']) {
    const block = blockOf(handler);
    for (const forbidden of [/publicationStatus:\s*PublicationStatus\./, /executionStatus:\s*ExecutionStatus\./]) {
        strict_1.default.doesNotMatch(block, forbidden, `${handler} tidak boleh menulis ${forbidden}`);
    }
}
/* -------------------------------------------------------------------------- */
/* 7. Rute: sesi + peran, dan cakupan baca yang terpisah                      */
/* -------------------------------------------------------------------------- */
/* Semua rute dokumen memerlukan sesi CMS. */
const artifactRoutes = routes
    .split('\n')
    .filter((line) => line.includes("'/:id/artifacts"));
strict_1.default.equal(artifactRoutes.length, 4, 'empat rute dokumen didaftarkan');
for (const line of artifactRoutes) {
    strict_1.default.match(line, /requireCmsSession/, `rute dokumen harus bersesi: ${line.trim()}`);
    strict_1.default.match(line, /requireCmsRole\(/, `rute dokumen harus dibatasi peran: ${line.trim()}`);
}
/* Metadata: ketiga peran (aturan baca). Mutasi: hanya Admin + Sekretaris divisi. */
const listRoute = artifactRoutes.find((line) => line.includes("router.get('/:id/artifacts',"));
strict_1.default.ok(listRoute, 'rute metadata harus ada');
strict_1.default.match(listRoute, /artifactReaders/);
const uploadRoute = artifactRoutes.find((line) => line.includes("router.post('/:id/artifacts',"));
strict_1.default.ok(uploadRoute, 'rute unggah harus ada');
strict_1.default.match(uploadRoute, /artifactWriters/);
strict_1.default.match(uploadRoute, /uploadProgramArtifactFile\.single\('file'\)/, 'satu berkas per permintaan');
/*
 * Sekretaris umum TIDAK boleh menulis dokumen: `artifactWriters` hanya berisi
 * ADMIN_GLOBAL dan SEKRETARIS_DIVISI.
 */
const writersLine = routes.split('\n').find((line) => line.includes('const artifactWriters'));
strict_1.default.ok(writersLine, 'artifactWriters harus ada');
strict_1.default.doesNotMatch(writersLine, /SEKRETARIS_UMUM/, 'Sekretaris umum tidak boleh memutasi dokumen');
strict_1.default.match(writersLine, /ADMIN_GLOBAL/);
strict_1.default.match(writersLine, /SEKRETARIS_DIVISI/);
/* Unggahan/ganti TIDAK menerima `revisionId` dari klien (server yang memilih). */
const uploadRouteLine = uploadRoute;
strict_1.default.doesNotMatch(uploadRouteLine, /revisionId/, 'revisi yang dirujuk ditentukan server, bukan dari path/permintaan');
strict_1.default.match(controller, /findActiveProgramRevisionId/, 'server mencari sendiri revisi aktif program');
/* Urutan: rute `:artifactId` didaftarkan SETELAH rute `artifacts` yang lebih spesifik. */
const artifactsListIndex = routes.indexOf("router.get('/:id/artifacts',");
const artifactIdIndex = routes.indexOf("router.get('/:id/artifacts/:artifactId'");
strict_1.default.ok(artifactsListIndex !== -1 && artifactIdIndex !== -1);
strict_1.default.ok(artifactsListIndex < artifactIdIndex, 'rute metadata harus mendahului rute ber-:artifactId');
/* -------------------------------------------------------------------------- */
/* 8. Middleware unggah: batas yang diinformasikan                            */
/* -------------------------------------------------------------------------- */
strict_1.default.match(middleware, /export const uploadProgramArtifactFile/, 'unggahan dokumen memakai middleware tersendiri');
const middlewareBlock = middleware.slice(middleware.indexOf('export const uploadProgramArtifactFile'));
strict_1.default.match(middlewareBlock, /PROGRAM_ARTIFACT_MAX_BYTES/, 'batas ukuran berasal dari domain bersama');
strict_1.default.match(middlewareBlock, /files:\s*1/, 'satu berkas per permintaan');
strict_1.default.match(middlewareBlock, /memoryStorage/, 'berkas ditahan di memori, bukan ditulis sebelum divalidasi');
/* Ekspor lama tetap ada supaya pemanggil lain tidak rusak. */
for (const existing of [
    'uploadCanonicalNewsCover',
    'uploadHomeMediaFile',
    'uploadProfileMediaFile',
    'uploadProgramMediaFile',
]) {
    strict_1.default.match(middleware, new RegExp(`export const ${existing}\\b`), `${existing} harus tetap diekspor`);
}
/* -------------------------------------------------------------------------- */
/* 9. Domain tidak bergantung I/O                                             */
/* -------------------------------------------------------------------------- */
/*
 * Domain harus tetap dapat diuji tanpa database. Impor Prisma/Express/fs di
 * dalamnya akan membuat uji murni ini tidak lagi murni.
 */
strict_1.default.doesNotMatch(domain, /from '@prisma\/client'/, 'domain tidak boleh mengimpor Prisma');
strict_1.default.doesNotMatch(domain, /from 'express'/, 'domain tidak boleh mengimpor Express');
strict_1.default.doesNotMatch(domain, /from 'fs/, 'domain tidak boleh menyentuh berkas');
strict_1.default.doesNotMatch(domain, /from '\.\.\/lib\/prisma'/, 'domain tidak boleh mengimpor klien Prisma');
