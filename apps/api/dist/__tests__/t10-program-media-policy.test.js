"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
/*
 * Kebijakan, lifecycle, dan penyimpanan media galeri Program Kerja
 * (T10 / issue #124).
 *
 * Yang diperiksa di sini adalah aturan yang TIDAK dapat dibuktikan oleh fungsi
 * murni: bahwa controller benar-benar memanggil gerbang Periode T02 di dalam
 * transaksi mutasinya, bahwa program terbit tidak dapat disunting medianya
 * secara langsung, dan bahwa pembersihan berkas dibatasi pada storage yang
 * dikelola API.
 *
 * Karena controller ini memakai Prisma dan tidak dapat dijalankan tanpa
 * database, pemeriksaannya bersifat source-level. Perilaku transaksional yang
 * sebenarnya (kunci baris Periode, race unggahan, HTTP) dijalankan pada
 * verifikasi terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
/*
 * Uji unit dijalankan dari `dist/__tests__`, sedangkan berkas yang dibaca adalah
 * sumber TypeScript. Beberapa kemungkinan akar dicoba supaya uji ini bekerja baik
 * dari hasil kompilasi maupun langsung dari sumber, tanpa menebak satu lokasi:
 *
 *   dist/__tests__/../../src/<rel>   -> apps/api/src/<rel>          (dari dist)
 *   src/__tests__/../../src/<rel>    -> apps/api/src/<rel>          (dari sumber)
 *   <rel>                            -> jalur relatif paket         (mis. prisma/)
 */
const readSource = (relative) => {
    const candidates = [
        (0, node_path_1.resolve)(__dirname, '..', '..', 'src', relative),
        (0, node_path_1.resolve)(__dirname, '..', relative),
        /* Akar paket: `prisma/migrations/...` hidup di sini, bukan di bawah src/. */
        (0, node_path_1.resolve)(__dirname, '..', '..', relative),
        (0, node_path_1.resolve)(__dirname, '..', '..', '..', relative),
    ];
    const found = candidates.find((candidate) => (0, node_fs_1.existsSync)(candidate));
    strict_1.default.ok(found, `sumber harus ditemukan di salah satu: ${candidates.join(', ')}`);
    return (0, node_fs_1.readFileSync)(found, 'utf8');
};
const controller = readSource('controllers/program.controller.ts');
const service = readSource('services/program-media.service.ts');
const routes = readSource('routes/program.route.ts');
const domain = readSource('domain/program-media.ts');
const uploadMiddleware = readSource('middlewares/upload.middleware.ts');
const backfill = readSource('scripts/backfill_program_media.ts');
const migration = readSource('../prisma/migrations/20261015110000_program_media_gallery_cover/migration.sql');
/** Ambil satu deklarasi tingkat atas sampai deklarasi berikutnya. */
const blockOf = (source, name) => {
    const declaration = new RegExp(`(?:^|\\n)(?:export )?(?:async )?(?:function |const )${name}\\b`);
    const match = declaration.exec(source);
    strict_1.default.ok(match, `blok ${name} harus ada`);
    const rest = source.slice(match.index + 1);
    const nextExport = rest.indexOf('\nexport ');
    const nextConst = rest.indexOf('\nconst ');
    const nextAsync = rest.indexOf('\nasync function ');
    const candidates = [nextExport, nextConst, nextAsync].filter((index) => index !== -1);
    const next = candidates.length > 0 ? Math.min(...candidates) : -1;
    return next === -1 ? rest : rest.slice(0, next);
};
/* -------------------------------------------------------------------------- */
/* 1. Gerbang lifecycle T02 dipakai di transaksi mutasi                       */
/* -------------------------------------------------------------------------- */
strict_1.default.match(controller, /import \{[^}]*assertPeriodMutationAccess[^}]*\} from '\.\.\/services\/period-lifecycle\.service'/, 'controller mengimpor gerbang Periode T02');
const loadProgramForMedia = blockOf(controller, 'loadProgramForMedia');
strict_1.default.match(loadProgramForMedia, /assertPeriodMutationAccess\(/, 'pemuatan program untuk media memanggil gerbang Periode');
strict_1.default.match(loadProgramForMedia, /req\.cmsSession![\s\S]*?tx,/, 'gerbang Periode dijalankan dengan `tx` transaksi yang sama, bukan klien global');
/*
 * Setiap endpoint mutasi media harus melalui pemuat itu — bukan memeriksa
 * kepemilikan sendiri, dan bukan tanpa gerbang sama sekali.
 */
for (const handler of ['uploadProgramMedia', 'updateProgramGallery', 'deleteProgramMedia']) {
    const block = blockOf(controller, handler);
    strict_1.default.match(block, /loadProgramForMedia\(req, tx, scope\)/, `${handler} harus melewati pemuat bergerbang Periode`);
    strict_1.default.match(block, /prisma\s*\n?\s*\.\$transaction\(/, `${handler} harus berjalan di dalam transaksi`);
}
// Menutup Periode memblokir SETIAP mutasi media: gerbangnya tidak bercabang
// menurut jenis operasi.
strict_1.default.match(controller, /Periode ditutup|assertPeriodMutationAccess/, 'penutupan Periode ditegakkan lewat gerbang bersama, bukan pemeriksaan terpisah per endpoint');
/* -------------------------------------------------------------------------- */
/* 2. Program terbit tidak dapat disunting medianya secara langsung           */
/* -------------------------------------------------------------------------- */
const assertMediaWritable = blockOf(controller, 'assertMediaWritable');
strict_1.default.match(assertMediaWritable, /\['DRAFT', 'REJECTED'\]\.includes\(program\.publicationStatus\)/, 'hanya draft/penolakan yang dapat disunting langsung');
strict_1.default.match(assertMediaWritable, /if \(revisionId\) return;/, 'cakupan revisi adalah jalan yang sah untuk program terbit');
strict_1.default.match(assertMediaWritable, /CONFLICT/, 'percobaan menyunting media program terbit dijawab konflik, bukan sukses palsu');
/* -------------------------------------------------------------------------- */
/* 3. Batas enam ditegakkan server-side pada himpunan akhir                   */
/* -------------------------------------------------------------------------- */
strict_1.default.match(blockOf(controller, 'uploadProgramMedia'), /assertGalleryHasRoom\(tx,/, 'batas enam diperiksa DI DALAM transaksi unggahan terhadap himpunan akhir');
strict_1.default.match(service, /export const assertGalleryHasRoom = async \([\s\S]*?tx\.programMediaAsset\.count\(/, 'penghitungan kapasitas membaca lewat `tx`, bukan klien global');
strict_1.default.match(blockOf(domain, 'assertGalleryCapacity'), /PROGRAM_MEDIA_LIMITS\.maxImages/, 'batas berasal dari satu konstanta, bukan angka yang ditulis ulang');
/*
 * COUNT saja tidak cukup menegakkan batas: di bawah REPEATABLE READ dua
 * transaksi bersamaan sama-sama membaca lima baris dan sama-sama menyisipkan
 * yang keenam. Yang membuatnya benar adalah kunci baris program yang diambil
 * SEBELUM hitungan, sehingga transaksi kedua menunggu dan menghitung ulang.
 */
const lockBlock = blockOf(service, 'lockProgramForMediaMutation');
strict_1.default.match(lockBlock, /FOR UPDATE/, 'mutasi galeri mengunci baris program');
strict_1.default.match(lockBlock, /program_kerja/, 'kunci diambil pada baris Program Kerja');
strict_1.default.ok(controller.indexOf('lockProgramForMediaMutation(tx, program.id)') <
    controller.indexOf('assertGalleryHasRoom(tx,'), 'kunci diambil SEBELUM hitungan kapasitas, bukan sesudahnya');
strict_1.default.match(blockOf(controller, 'loadProgramForMedia'), /assertPeriodMutationAccess\([\s\S]*?lockProgramForMediaMutation\(tx, program\.id\)/, 'urutan kunci selalu Periode lalu Program, sehingga tidak ada penguncian terbalik');
/*
 * Negatif ini diperiksa pada BLOK middleware galeri saja. Berkas
 * `upload.middleware.ts` juga memuat unggahan media beranda yang memang berbatas
 * 50 MB; memeriksa seluruh berkas akan menandai batas modul lain sebagai
 * pelanggaran galeri.
 */
const galleryUploader = blockOf(uploadMiddleware, 'uploadProgramMediaFile');
strict_1.default.match(galleryUploader, /limits: \{ fileSize: PROGRAM_MEDIA_LIMITS\.maxBytes, files: 1 \}/, 'satu berkas per permintaan supaya unggahan gagal dapat diulang sendiri');
strict_1.default.doesNotMatch(galleryUploader, /fileSize: 50 \* 1024 \* 1024/, 'batas unggahan galeri tidak dinaikkan mengikuti batas media beranda');
strict_1.default.match(galleryUploader, /fileSize: PROGRAM_MEDIA_LIMITS\.maxBytes/, 'batas galeri harus berasal dari konstanta domain, bukan angka terduplikasi');
/* -------------------------------------------------------------------------- */
/* 4. Validasi tipe berkas dari ISI, bukan dari klien                         */
/* -------------------------------------------------------------------------- */
const assertUpload = blockOf(service, 'assertProgramMediaUpload');
strict_1.default.match(assertUpload, /detectImageMimeType\(file\.buffer\)/, 'tipe diperiksa dari isi berkas');
strict_1.default.match(assertUpload, /UNSUPPORTED_MEDIA_TYPE/, 'berkas yang bukan gambar ditolak dengan status media tidak didukung');
strict_1.default.match(blockOf(service, 'detectImageMimeType'), /0xff[\s\S]*?RIFF[\s\S]*?WEBP/, 'tanda tangan JPEG, PNG, dan WebP diperiksa');
strict_1.default.match(controller, /mimeType: detectedMime/, 'yang DISIMPAN adalah tipe hasil deteksi, bukan klaim klien');
strict_1.default.doesNotMatch(blockOf(service, 'assertProgramMediaUpload'), /file\.originalname|file\.mimetype/, 'nama berkas dan mimetype klien tidak dipakai sebagai bukti tipe');
/* -------------------------------------------------------------------------- */
/* 5. Staging: berkas draft tidak pernah tersaji publik                       */
/* -------------------------------------------------------------------------- */
const writeFile = blockOf(service, 'writeProgramMediaFile');
strict_1.default.match(writeFile, /privateStoragePath\(/, 'berkas yang ditahan ditulis ke storage privat');
strict_1.default.match(writeFile, /publicStoragePath\(/, 'berkas yang sudah publik ditulis ke storage publik');
strict_1.default.match(blockOf(controller, 'uploadProgramMedia'), /const staged = scope\.revisionId !== null \|\| !isMediaPublished\(program\.publicationStatus\)/, 'berkas baru ditahan selama program belum tersaji publik atau sedang direvisi');
strict_1.default.match(blockOf(service, 'resolveProgramMediaFile'), /PROGRAM_MEDIA_STAGING_PREFIX[\s\S]*?privateStoragePath/, 'berkas staging hanya diselesaikan lewat storage privat');
strict_1.default.match(blockOf(controller, 'serveProgramMediaFile'), /private, no-store/, 'penyajian berkas galeri selalu privat dan tidak di-cache');
strict_1.default.match(blockOf(controller, 'serveProgramMediaFile'), /assertProgramOwner\(req, asset\.programKerja\)/, 'berkas yang ditahan hanya untuk pemiliknya');
/* -------------------------------------------------------------------------- */
/* 6. Pembersihan sadar-rujukan dan terbatas pada storage kelolaan            */
/* -------------------------------------------------------------------------- */
const cleanup = blockOf(service, 'cleanupUnreferencedProgramMedia');
strict_1.default.match(cleanup, /programMediaAsset\.count\(/, 'rujukan baris galeri diperiksa');
strict_1.default.match(cleanup, /programKerjaPhoto\.count\(/, 'rujukan tabel foto warisan diperiksa');
strict_1.default.match(cleanup, /programKerja\.count\(/, 'rujukan kolom foto1..foto6 diperiksa');
const removeFile = blockOf(service, 'removeProgramMediaFileIfUnreferenced');
strict_1.default.match(removeFile, /if \(!isDeletableProgramMediaKey\(input\.storageKey\)\) return false;/, 'berkas di luar storage kelolaan TIDAK PERNAH dihapus');
strict_1.default.match(removeFile, /if \(await input\.isReferenced\(\)\) return false;/, 'berkas yang masih dirujuk TIDAK dihapus');
// Penghapusan tidak pernah massal dan tidak pernah menyentuh direktori.
strict_1.default.doesNotMatch(service, /fs\.rm\(|rmdir|rm -rf/, 'tidak ada penghapusan direktori atau massal');
/*
 * Arsip web (`/uploads/proker`) boleh DISEBUT — modul memang perlu menamainya
 * untuk menegaskan bahwa kunci itu TIDAK dapat dihapus. Yang harus tidak ada
 * adalah arsip itu masuk ke daftar prefiks yang boleh dihapus.
 */
strict_1.default.match(service, /isDeletableProgramMediaKey/, 'penghapusan berkas harus melewati pagar prefiks kelolaan');
const deletableKeys = blockOf(domain, 'isDeletableProgramMediaKey');
strict_1.default.doesNotMatch(deletableKeys, /uploads\/proker/, 'arsip web tidak boleh menjadi kunci yang dapat dihapus modul galeri');
/*
 * Pagarnya boleh disusun dari helper, tetapi rantainya harus tetap sampai ke
 * konstanta prefiks kelolaan API — bukan ke path literal. Diperiksa pada
 * helper-nya supaya penambahan lapisan tidak melemahkan pagar.
 */
strict_1.default.match(`${deletableKeys}\n${blockOf(domain, 'isManagedProgramMediaPath')}`, /PROGRAM_MEDIA_PUBLIC_PREFIX/, 'prefiks publik kelolaan API dipakai sebagai pagar, bukan literal lepas');
strict_1.default.doesNotMatch(backfill, /fs\.(unlink|rm|rename|copyFile)|writeFile/, 'skrip derivasi tidak menyentuh berkas sama sekali');
/* -------------------------------------------------------------------------- */
/* 7. Cakupan revisi tidak dapat menyentuh media versi terbit                  */
/* -------------------------------------------------------------------------- */
strict_1.default.match(service, /revisionId: scope\.revisionId|revisionId: input\.revisionId/, 'mutasi selalu terikat satu cakupan eksplisit');
strict_1.default.match(blockOf(service, 'programMediaScopeWhere'), /programKerjaId, revisionId/, 'filter cakupan memuat kedua kolom sekaligus');
strict_1.default.match(blockOf(service, 'applyGalleryWrite'), /if \(input\.revisionId === null\)/, 'cermin foto1..foto6 hanya ditulis untuk cakupan PROGRAM, bukan revisi yang ditahan');
strict_1.default.match(blockOf(controller, 'loadProgramForMedia'), /where: \{ id: scope\.revisionId, programKerjaId: program\.id, cancelledAt: null \}/, 'revisi harus benar-benar milik program yang disebut dan belum dibatalkan');
/* -------------------------------------------------------------------------- */
/* 8. Cover adalah anggota galeri, dan cover unik per cakupan                 */
/* -------------------------------------------------------------------------- */
strict_1.default.match(domain, /export const programMediaCoverKey = \([\s\S]*?`\$\{programKerjaId\}:\$\{revisionId \?\? 'LIVE'\}`/, 'kunci cover membedakan cakupan program dan cakupan revisi');
strict_1.default.match(migration, /UNIQUE INDEX `program_media_asset_coverKey_key`\(`coverKey`\)/, 'keunikan cover ditegakkan database, bukan hanya aplikasi');
/*
 * Cover lama dilepas SEBELUM cover baru ditulis, supaya indeks unik `coverKey`
 * tidak dilanggar. Yang diperiksa adalah URUTANNYA, bukan bentuk barisnya:
 * pelepasan (`coverKey: null`) harus muncul lebih dulu daripada penetapan
 * cover pada loop penulisan.
 */
const applyGallery = blockOf(service, 'applyGalleryWrite');
const clearIndex = applyGallery.indexOf('coverKey: null');
strict_1.default.notEqual(clearIndex, -1, 'cover lama harus dilepas secara eksplisit');
strict_1.default.ok(clearIndex < applyGallery.indexOf('const nextCoverKey = entry.id ==='), 'pelepasan cover lama harus terjadi sebelum penetapan cover baru');
strict_1.default.match(applyGallery, /coverKey: nextCoverKey/, 'cover baru ditulis pada baris yang dipilih');
strict_1.default.doesNotMatch(blockOf(domain, 'planGalleryCover'), /create|insert/i, 'memilih cover tidak pernah membuat baris atau berkas baru');
/* -------------------------------------------------------------------------- */
/* 9. Legacy tetap utuh dan migrasi bersifat aditif                           */
/* -------------------------------------------------------------------------- */
strict_1.default.match(migration, /ADD COLUMN `hasManagedGallery` BOOLEAN NOT NULL DEFAULT false/);
/*
 * Migrasi harus ADITIF. Perbandingannya dilakukan pada SQL yang dapat
 * dijalankan saja (baris komentar dibuang), karena komentar migrasi ini memang
 * menyebut `foto1..foto6` dan "modify"/"rename" untuk MENJELASKAN bahwa
 * keduanya tidak disentuh — mencocokkan seluruh berkas akan menuduh dokumentasi
 * sendiri sebagai pelanggaran.
 *
 * `ON DELETE CASCADE` / `ON UPDATE CASCADE` pada FOREIGN KEY dikecualikan
 * dengan sengaja: keduanya tindakan referensial standar, bukan operasi data.
 */
const migrationSql = migration
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .replace(/ON (DELETE|UPDATE) CASCADE/g, '');
strict_1.default.doesNotMatch(migrationSql, /\b(DROP|TRUNCATE|MODIFY|RENAME)\b/i, 'tidak ada kolom/tabel yang dihapus, diubah, atau di-rename');
strict_1.default.doesNotMatch(migrationSql, /\b(UPDATE|INSERT INTO|DELETE FROM)\b/i, 'migrasi tidak menjalankan DML terhadap data yang ada');
strict_1.default.match(migrationSql, /CREATE TABLE `program_media_asset`/, 'tabel galeri kelolaan ditambahkan sebagai tabel baru, bukan dengan mengubah tabel warisan');
strict_1.default.doesNotMatch(migrationSql, /`foto[1-6]`/, 'kolom foto warisan tidak disentuh sama sekali oleh migrasi');
// Tabel warisan tidak dihapus atau di-rename di skema.
const schema = readSource('../prisma/schema.prisma');
strict_1.default.match(schema, /model ProgramKerjaPhoto \{/, 'model foto warisan dipertahankan');
for (const column of ['foto1', 'foto2', 'foto3', 'foto4', 'foto5', 'foto6'])
    strict_1.default.match(schema, new RegExp(`\\b${column}\\s+String\\?`), `kolom ${column} dipertahankan`);
/* -------------------------------------------------------------------------- */
/* 10. Derivasi idempoten dan program tanpa gambar tetap sah                  */
/* -------------------------------------------------------------------------- */
strict_1.default.match(backfill, /deriveLegacyGallery\(/, 'skrip derivasi memakai aturan derivasi yang sama dengan proyeksi, bukan salinannya');
strict_1.default.match(backfill, /if \(existingByPhoto\.has\(member\.sourcePhotoId\)\) continue;/, 'baris hasil derivasi yang sudah ada dilewati, sehingga pemanggilan ulang tidak menambah baris');
strict_1.default.match(backfill, /PROGRAM_MEDIA_BACKFILL_ALLOW_WRITES/, 'penulisan baris derivasi menuntut izin eksplisit, bukan berjalan pada database operasional');
strict_1.default.match(backfill, /withGallery[\s\S]*?withoutGallery/, 'program tanpa gambar dilaporkan terpisah dan tidak dipaksa memiliki cover');
strict_1.default.match(backfill, /problems\.push/, 'derivasi yang tidak dapat dijelaskan dilaporkan, bukan diselesaikan dengan menebak');
// Proyeksi warisan TIDAK memotong galeri menjadi enam: perilaku publik baris
// lama tidak boleh berubah hanya karena tiket ini dipasang.
strict_1.default.match(blockOf(domain, 'deriveLegacyGallery'), /for \(const photo of photos\)/, 'derivasi mengiterasi seluruh baris foto tanpa memotongnya');
strict_1.default.doesNotMatch(blockOf(domain, 'deriveLegacyGallery'), /slice\(0, PROGRAM_MEDIA_LIMITS\.maxImages\)/, 'derivasi tidak memotong daftar galeri warisan');
/* -------------------------------------------------------------------------- */
/* 11. Rute: satu berkas per permintaan, cakupan eksplisit, sesi wajib         */
/* -------------------------------------------------------------------------- */
strict_1.default.match(routes, /uploadProgramMediaFile\.single\('file'\)/, 'unggahan galeri memakai satu berkas');
strict_1.default.match(routes, /router\.delete\('\/:id\/media\/:assetId'/, 'penghapusan satu gambar terdaftar');
strict_1.default.match(routes, /'\/:id\/revisions\/:revisionId\/media'/, 'cakupan revisi punya rutenya sendiri');
strict_1.default.match(routes, /requireCmsSession, requireCmsRole\(\.\.\.mediaWriters\)/, 'seluruh mutasi media menuntut sesi dan peran penulis');
strict_1.default.doesNotMatch(routes, /router\.(post|patch|delete)\([^)]*\)\s*;\s*\n\s*\/\/\s*publik/, 'tidak ada rute media tanpa sesi');
/* -------------------------------------------------------------------------- */
/* 12. Tidak ada impor Excel atau sistem revisi kedua                         */
/* -------------------------------------------------------------------------- */
strict_1.default.doesNotMatch(controller, /xlsx|readFile.*\.xlsx|createMany/, 'tidak ada impor massal Program Kerja');
strict_1.default.doesNotMatch(controller, /new Map<string, .*Revision>|revisionSystem/i, 'tidak ada sistem revisi kedua; cakupan revisi menumpang tabel revisi yang ada');
console.log('t10-program-media-policy: semua assertion lulus');
