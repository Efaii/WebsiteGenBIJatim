"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const admin_correction_1 = require("../domain/admin-correction");
const program_revision_1 = require("../domain/program-revision");
/*
 * Penegakan sisi server untuk koreksi Admin periode tertutup (T14 / #128).
 *
 * Uji domain (`t14-admin-correction-domain.test.ts`) membuktikan KEPUTUSAN
 * murninya. Berkas ini membuktikan keputusan itu benar-benar DIPANGGIL di jalur
 * yang menanganinya, dan bahwa tidak ada jalur alternatif yang melewatinya:
 *
 *  1. Koreksi hidup pada prefiks rute TERSENDIRI, dan HANYA Admin Global yang
 *     memilikinya — tidak ada endpoint koreksi untuk sekretaris.
 *  2. Setiap mutasi memakai seam T07 (Awardee) / T12 (Program Kerja), bukan
 *     jalur tulis kedua ke baris terbit.
 *  3. Koreksi TIDAK PERNAH menulis kolom `Period`, tidak menyentuh
 *     `CmsAccount`/`CmsAssignment`, dan tidak memuat `unlink`/penulisan berkas.
 *  4. Alasan diperiksa di batas service pada setiap langkah, sehingga update
 *     biasa tanpa alasan tidak dapat menjadi bypass.
 *  5. Periode dikunci `FOR UPDATE` dan statusnya diperiksa ulang CLOSED.
 *  6. Metadata audit selalu melewati pemeriksa kredensial.
 *  7. Controller tidak menerima peran lain, dan tidak ada jalur daftar/borongan.
 *
 * Karena controller dan service memakai Prisma dan tidak dapat dijalankan tanpa
 * database, pemeriksaan ini bersifat SOURCE-LEVEL. Perilaku runtime (transaksi,
 * kunci Periode, header HTTP, race) dijalankan pada verifikasi terpadu.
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
 * sendiri.
 */
const codeOnly = (source) => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const serviceRaw = readSource('services', 'admin-correction.service.ts');
const service = codeOnly(serviceRaw);
const controllerRaw = readSource('controllers', 'admin-correction.controller.ts');
const controller = codeOnly(controllerRaw);
const routes = codeOnly(readSource('routes', 'admin-correction.route.ts'));
const domain = codeOnly(readSource('domain', 'admin-correction.ts'));
const index = codeOnly(readSource('index.ts'));
/* -------------------------------------------------------------------------- */
/* 1. Prefiks rute tersendiri, hanya Admin Global                             */
/* -------------------------------------------------------------------------- */
/*
 * Prefiksnya HARUS berbeda dari jalur review biasa. Kalau koreksi berbagi
 * prefix dengan review, "sekretaris tidak punya endpoint koreksi" berhenti
 * menjadi fakta yang dapat diperiksa pada routing.
 */
strict_1.default.match(index, /app\.use\(\s*["']\/api\/v1\/cms-admin-corrections["']\s*,\s*adminCorrectionRoutes\s*\)/, 'router koreksi harus dipasang pada prefiks tersendiri');
for (const forbiddenPrefix of [
    "/api/v1/programs",
    "/api/v1/memberships",
    "/api/v1/membership-imports",
]) {
    strict_1.default.doesNotMatch(index, new RegExp(`app\\.use\\(\\s*["']${forbiddenPrefix.replace(/\//g, '\\/')}["']\\s*,\\s*adminCorrectionRoutes`), `router koreksi tidak boleh dipasang pada ${forbiddenPrefix}`);
}
/* Setiap rute koreksi memakai `adminOnly`, dan `adminOnly` hanya ADMIN_GLOBAL. */
strict_1.default.match(routes, /requireCmsRole\(CmsRole\.ADMIN_GLOBAL\)/, 'router koreksi harus membatasi diri pada Admin Global');
strict_1.default.doesNotMatch(routes, /requireCmsRole\(CmsRole\.SEKRETARIS_UMUM/, 'tidak boleh ada satu pun rute koreksi untuk Sekretaris umum');
strict_1.default.doesNotMatch(routes, /requireCmsRole\(CmsRole\.SEKRETARIS_DIVISI/, 'tidak boleh ada satu pun rute koreksi untuk Sekretaris divisi');
/*
 * Setiap pendaftaran rute harus memakai daftar `adminOnly`. Rute yang lupa
 * memasangnya akan lolos hanya dengan sesi, dan itulah bypass yang dicari.
 */
const routeRegistrations = routes.match(/router\.(get|post|patch|put|delete)\(/g) ?? [];
strict_1.default.ok(routeRegistrations.length >= 5, 'router koreksi harus mendaftarkan rutenya');
const adminOnlyUses = (routes.match(/\.\.\.adminOnly/g) ?? []).length;
strict_1.default.equal(adminOnlyUses, routeRegistrations.length, 'setiap rute koreksi harus memakai daftar adminOnly tanpa kecuali');
/* Guard Origin/JSON dan `no-store` dipasang eksplisit di level router. */
strict_1.default.match(routes, /router\.use\(cmsSensitiveMutationGuard\)/, 'router koreksi harus memasang guard Origin/JSON sendiri (prefix-nya tidak tercakup pencocokan literal T04)');
strict_1.default.match(routes, /setPrivateNoStore\(res\)/, 'seluruh respons router koreksi harus private, no-store');
/* -------------------------------------------------------------------------- */
/* 2. Hanya seam T07 / T12 yang menulis data terbit                            */
/* -------------------------------------------------------------------------- */
/*
 * Awardee WAJIB lewat batas usulan T07: menyimpan draft lewat seam `*Tx`, dan
 * mempromosikan lewat `submitMembershipChangesTx` + `approveMembershipChangesTx`
 * — jalur yang sama dengan review biasa, termasuk CAS `contentVersion` dan
 * audit T07.
 */
strict_1.default.match(service, /saveMembershipChangeTx\(/, 'Awardee harus menyimpan lewat seam usulan T07');
strict_1.default.match(service, /submitMembershipChangesTx\(/, 'Awardee harus mengajukan usulan lewat seam T07, bukan mempromosikan draft');
strict_1.default.match(service, /approveMembershipChangesTx\(/, 'Awardee harus dipromosikan lewat seam keputusan T07 (satu-satunya penulis baris live)');
strict_1.default.match(service, /cancelMembershipChangesTx\(/, 'pembatalan koreksi Awardee harus melepas klaim usulan lewat seam T07');
/*
 * Program Kerja WAJIB lewat batas revisi T12: menyusun revisi lewat seam yang
 * diekspor controller (menegakkan `activeClaimKey`), lalu menerbitkan lewat
 * `publishProgramRevision` — promosi ATOMIK isi + galeri/cover + Proposal/LPJ.
 */
strict_1.default.match(service, /saveProgramRevisionForCorrectionTx\(/, 'Program Kerja harus menyusun revisi lewat seam T12, bukan jalur tulis kedua');
strict_1.default.match(service, /publishProgramRevision\(/, 'Program Kerja harus diterbitkan lewat promosi atomik T12');
/* Koreksi tidak boleh menulis baris terbit secara langsung. */
strict_1.default.doesNotMatch(service, /tx\.membership\.(update|updateMany|create|delete|deleteMany|upsert)/, 'service koreksi tidak boleh menulis baris Membership langsung (itu tugas seam T07)');
strict_1.default.doesNotMatch(service, /tx\.programKerja\.(update|updateMany|create|delete|deleteMany|upsert)/, 'service koreksi tidak boleh menulis baris Program Kerja langsung (itu tugas promosi T12)');
strict_1.default.doesNotMatch(service, /\$executeRaw|\$executeRawUnsafe/, 'tidak boleh ada penulisan SQL mentah di jalur koreksi');
/* -------------------------------------------------------------------------- */
/* 3. Koreksi tidak pernah membuka Periode / mengubah akun                    */
/* -------------------------------------------------------------------------- */
/*
 * TIDAK ADA penulisan ke `Period`. Koreksi justru mensyaratkan CLOSED, jadi
 * inilah yang membuat "tidak mengubah CLOSED menjadi OPEN" menjadi fakta
 * struktural, bukan janji.
 */
for (const pattern of [
    /tx\.period\.(update|updateMany|create|delete|deleteMany|upsert)/,
    /db\.period\.(update|updateMany|create|delete|deleteMany|upsert)/,
    /tx\.\$executeRaw[^(]*\(\s*[`'"]\s*(UPDATE|DELETE|INSERT)[^`'"]*Period/i,
    /lifecycleStatus\s*:\s*["']OPEN["']/,
]) {
    strict_1.default.doesNotMatch(service, pattern, `service koreksi tidak boleh menyentuh siklus hidup Periode: ${pattern}`);
}
/* Membaca Periode boleh; yang dilarang adalah menulisnya. */
strict_1.default.match(service, /FROM Period WHERE id = \? FOR UPDATE/, 'baris Periode harus dikunci FOR UPDATE sebelum koreksi menulis');
strict_1.default.match(service, /lockClosedPeriodTx/, 'kunci Periode harus dipakai lewat helper yang sama di setiap langkah');
strict_1.default.match(service, /ADMIN_CORRECTION_REQUIRED_LIFECYCLE/, 'status CLOSED harus diperiksa ulang, bukan diasumsikan dari pembacaan awal');
/*
 * Akun & penugasan: koreksi tidak pernah membuat, mengaktifkan, atau
 * memperluas hak tulis siapa pun. Satu akun Admin yang sama dipakai lintas
 * tahun; itulah yang membuat koreksi tidak memerlukan pergantian akun.
 */
for (const pattern of [
    /cmsAccount\.(create|update|updateMany|upsert|delete)/,
    /cmsAssignment\.(create|update|updateMany|upsert|delete)/,
    /*
     * `secretaryWriteAccessGranted: false` adalah BUKTI bahwa tidak ada hak tulis
     * yang diberikan, jadi pencarian yang tepat adalah pemberian hak — bukan
     * sekadar kata "writeAccess" yang muncul di dalam pernyataan penyangkalan.
     */
    /secretaryWriteAccessGranted\s*:\s*true/,
    /\bgrantWriteAccess\b/,
    /\bassignRole\b/,
]) {
    strict_1.default.doesNotMatch(service, pattern, `service koreksi tidak boleh mengubah akun/penugasan: ${pattern}`);
    strict_1.default.doesNotMatch(controller, pattern, `controller koreksi tidak boleh mengubah akun/penugasan: ${pattern}`);
}
/* Tidak ada sentuhan berkas: pemindahan berkas milik mekanika promosi T10/T12. */
strict_1.default.doesNotMatch(service, /\bunlink\b|\brmSync\b|\bwriteFile\b|\bmkdir\b/, 'koreksi tidak menulis atau menghapus berkas');
strict_1.default.doesNotMatch(service, /from ['"]fs(\/promises)?['"]/, 'koreksi tidak boleh mengimpor fs');
/* -------------------------------------------------------------------------- */
/* 4. Alasan wajib di batas service pada SETIAP langkah                       */
/* -------------------------------------------------------------------------- */
/*
 * Setiap fungsi tulis harus memeriksa peran lebih dulu. Alasan diperiksa pada
 * setiap langkah yang MENERIMA alasan dari klien (start/save/cancel); `commit`
 * tidak menerima alasan baru — ia mewarisi alasan yang sudah tersimpan pada
 * peristiwa STARTED, dan peristiwa APPLIED wajib ikut membawanya. Itu diperiksa
 * terpisah di bawah, supaya "commit tanpa alasan" tidak menjadi celah.
 */
const writeFunctions = [
    'startAdminCorrection',
    'saveAdminCorrection',
    'commitAdminCorrection',
    'cancelAdminCorrection',
];
const reasonAcceptingFunctions = [
    'startAdminCorrection',
    'saveAdminCorrection',
    'cancelAdminCorrection',
];
/** Potongan kode satu fungsi, tanpa komentar, berhenti di deklarasi berikutnya. */
const functionBlock = (name) => {
    const declaration = new RegExp(`(?:^|\\n)export const ${name}\\b`);
    const match = declaration.exec(serviceRaw);
    strict_1.default.ok(match, `fungsi ${name} harus ada`);
    const rest = serviceRaw.slice(match.index + 1);
    const boundaries = [
        rest.indexOf('\nexport const '),
        rest.indexOf('\nexport type '),
        rest.indexOf('\n/* ---'),
    ].filter((indexValue) => indexValue !== -1);
    const next = boundaries.length > 0 ? Math.min(...boundaries) : -1;
    return codeOnly(next === -1 ? rest : rest.slice(0, next));
};
for (const name of writeFunctions) {
    strict_1.default.match(functionBlock(name), /assertCorrectionAuthority\(/, `${name} harus memeriksa peran Admin Global lebih dulu`);
}
for (const name of reasonAcceptingFunctions) {
    strict_1.default.match(functionBlock(name), /normalizeCorrectionReason\(/, `${name} menerima alasan dari klien, jadi wajib memvalidasinya di batas service`);
}
/*
 * `commit` TIDAK menerima alasan baru, jadi ia tidak boleh menerimanya diam-diam
 * lalu mengabaikannya. Yang wajib: peristiwa APPLIED membawa alasan yang sudah
 * tersimpan, sehingga jejaknya tetap terbaca sebagai keputusan beralasan.
 */
const commitBlock = functionBlock('commitAdminCorrection');
strict_1.default.doesNotMatch(commitBlock, /input\.reason/, 'commit tidak boleh membaca alasan dari klien; alasan diwarisi dari peristiwa STARTED');
strict_1.default.match(commitBlock, /reason:\s*existing\.reason/, 'peristiwa APPLIED wajib membawa alasan yang sudah tersimpan');
/* Penolakan kredensial di dalam alasan hidup di domain, dan dipakai service. */
strict_1.default.match(domain, /password|passwd|kata\\s\*sandi/, 'domain harus menolak alasan yang memuat kata sandi');
strict_1.default.match(domain, /token/, 'domain harus menolak alasan yang memuat token');
strict_1.default.match(domain, /genbi_cms_session/, 'domain harus menolak nama cookie sesi');
/* -------------------------------------------------------------------------- */
/* 5. Audit: metadata selalu diperiksa, entity tersendiri                      */
/* -------------------------------------------------------------------------- */
strict_1.default.match(service, /assertCorrectionMetadataSafe\(/, 'setiap metadata audit koreksi harus melewati pemeriksa kredensial');
strict_1.default.match(service, /entity:\s*ADMIN_CORRECTION_ENTITY/, 'peristiwa audit koreksi harus memakai entity tersendiri');
strict_1.default.match(service, /correctionAuditDiff\(/, 'audit harus memakai diff yang sudah membuang baris galeri/cover/dokumen');
/* Bukti eksplisit bahwa koreksi tidak menyentuh hal-hal terlarang. */
strict_1.default.match(service, /periodReopened\s*:\s*false/, 'audit harus menyatakan eksplisit bahwa Periode tidak dibuka kembali');
strict_1.default.match(service, /secretaryWriteAccessGranted\s*:\s*false/, 'audit harus menyatakan eksplisit bahwa hak tulis sekretaris tidak bertambah');
/* Domain: audit tidak memuat path galeri, nama dokumen, atau kunci storage. */
strict_1.default.match(domain, /AUDIT_EXCLUDED_DIFF_FIELDS/, 'domain harus membuang baris media dari audit');
/*
 * Pencocokan dilakukan pada BENTUK TERNORMALISASI, bukan huruf aslinya: daftar
 * terlarang menyimpan kunci dalam huruf kecil (pemeriksaannya menormalkan kunci
 * sebelum dibandingkan), sehingga mencari `storageKey` akan gagal meski
 * perilakunya benar. Yang diuji karena itu adalah perilakunya: kunci bernama
 * `storageKey` benar-benar ditolak, sekaligus bentuk huruf kecilnya ada di
 * daftar.
 */
strict_1.default.match(domain, /['"]storagekey['"]/, 'domain harus mengenali kunci storage sebagai kunci terlarang');
strict_1.default.throws(() => (0, admin_correction_1.assertCorrectionMetadataSafe)({ storageKey: 'private/program/x.pdf' }), 'metadata audit dengan kunci storage privat harus ditolak keras');
strict_1.default.throws(() => (0, admin_correction_1.assertCorrectionMetadataSafe)({ token: 'abc' }), 'metadata audit dengan token harus ditolak keras');
strict_1.default.doesNotThrow(() => (0, admin_correction_1.assertCorrectionMetadataSafe)({ summary: 'aman', changedFields: ['title'] }), 'metadata audit biasa harus diterima');
/* -------------------------------------------------------------------------- */
/* 6. Tidak ada bulk / hidden edit, dan tidak ada undo                        */
/* -------------------------------------------------------------------------- */
/*
 * Satu koreksi = satu target. Daftar id akan membuat satu keputusan mengubah
 * banyak catatan sejarah sekaligus, dan itulah "hidden bulk edit" yang dilarang.
 */
for (const pattern of [/targetIds/, /correctionIds/, /membershipIds/, /programIds/, /bulk/i]) {
    strict_1.default.doesNotMatch(service, pattern, `koreksi tidak boleh menerima daftar target: ${pattern}`);
    strict_1.default.doesNotMatch(controller, pattern, `controller koreksi tidak boleh menerima daftar target: ${pattern}`);
}
/*
 * `APPLIED` bersifat final. Domain menolaknya, dan service memakai keputusan
 * domain itu alih-alih memeriksa status sendiri.
 */
strict_1.default.match(domain, /input\.outcome === 'APPLIED'/, 'domain harus menolak mutasi lanjutan atas koreksi yang sudah diterapkan');
strict_1.default.match(service, /decideAdminCorrectionMutation\(\{/, 'service harus memakai keputusan domain untuk save/commit/cancel');
/* Status pelaksanaan tidak pernah masuk daftar field yang dapat dikoreksi. */
strict_1.default.doesNotMatch(service, /PROGRAM_CORRECTABLE_FIELDS\s*=\s*\[[^\]]*executionStatus/, 'status pelaksanaan tidak boleh menjadi field yang dapat dikoreksi');
strict_1.default.doesNotMatch(service, /['"]executionStatus['"]/, 'service koreksi tidak boleh menulis status pelaksanaan sama sekali');
/* -------------------------------------------------------------------------- */
/* 7. Controller hanya memakai sesi server, dan menolak kredensial            */
/* -------------------------------------------------------------------------- */
/*
 * Wewenang datang dari sesi yang diverifikasi middleware, TIDAK PERNAH dari
 * body. Kalau ada handler yang membaca peran dari body, siapa pun dapat
 * menaikkan dirinya menjadi Admin Global dengan satu field tambahan.
 */
const handlerBlocks = [
    'startCorrection',
    'listCorrections',
    'getCorrection',
    'saveCorrection',
    'commitCorrection',
    'cancelCorrection',
].map((name) => {
    const declaration = new RegExp(`(?:^|\\n)export const ${name}\\b`);
    const match = declaration.exec(controllerRaw);
    strict_1.default.ok(match, `handler ${name} harus ada`);
    const rest = controllerRaw.slice(match.index + 1);
    const end = rest.indexOf('\nexport ');
    return { name, block: codeOnly(end === -1 ? rest : rest.slice(0, end)) };
});
for (const { name, block } of handlerBlocks) {
    /*
     * Sesi server boleh dibaca langsung (`req.cmsSession!`) atau lewat alias yang
     * sudah di-cast (`cms.cmsSession!`); yang penting bukan dari body.
     */
    strict_1.default.match(block, /(?:req|cms)\.cmsSession!/, `${name} harus memakai sesi server, bukan data dari permintaan`);
    strict_1.default.doesNotMatch(block, /req\.body\.(role|authority|accountId|cmsAccountId)\b/, `${name} tidak boleh membaca wewenang dari body permintaan`);
}
/* Mutasi menolak field rahasia sebelum menyentuh domain. */
for (const name of ['startCorrection', 'saveCorrection', 'commitCorrection', 'cancelCorrection']) {
    const { block } = handlerBlocks.find((handler) => handler.name === name);
    strict_1.default.match(block, /rejectClientSecrets\(req\.body\)/, `${name} harus menolak kredensial dari klien`);
}
/* -------------------------------------------------------------------------- */
/* 8. T12: promosi atomik tetap utuh (seam yang dipakai koreksi)              */
/* -------------------------------------------------------------------------- */
/*
 * Koreksi Program Kerja bergantung pada janji T12. Bila salah satu langkah ini
 * hilang dari jalur penerbitan, koreksi Program Kerja akan menjadi promosi
 * parsial — isi naik tanpa galeri/dokumen, atau sebaliknya.
 */
const programController = codeOnly(readSource('controllers', 'program.controller.ts'));
const seamMatch = /(?:^|\n)export const saveProgramRevisionForCorrectionTx\b/.exec(programController);
strict_1.default.ok(seamMatch, 'seam penyusunan revisi untuk koreksi harus diekspor controller T12');
const seamRest = programController.slice(seamMatch.index + 1);
const seamEnd = seamRest.indexOf('\nexport ');
const seam = seamEnd === -1 ? seamRest : seamRest.slice(0, seamEnd);
strict_1.default.match(seam, /programRevisionClaimKey\(/, 'revisi koreksi harus memakai klaim `:ACTIVE` yang sama dengan jalur revisi biasa');
strict_1.default.match(seam, /releaseStaleRevisionClaims\(/, 'revisi koreksi harus melepas klaim usang lebih dulu, sama seperti jalur revisi biasa');
strict_1.default.match(seam, /loadActiveProgramRevisions\(/, 'revisi koreksi harus menolak bila masih ada revisi aktif lain');
strict_1.default.match(seam, /lockProgramForMediaMutation\(/, 'revisi koreksi harus mengunci baris Program sebelum menulis klaim');
strict_1.default.match(seam, /canEditProgramRevisionContent\(/, 'revisi koreksi harus menolak revisi yang statusnya tidak dapat disunting');
/*
 * Seam ini SENGAJA tidak memanggil `assertPeriodMutationAccess`: guard T02 itu
 * menolak periode tertutup, dan koreksi justru hanya sah pada periode tertutup.
 * Yang menggantikannya adalah kunci Periode di service koreksi (diperiksa di
 * bagian 3) — jadi keduanya harus ada, dan pembagiannya harus persis ini.
 */
strict_1.default.doesNotMatch(seam, /assertPeriodMutationAccess\(/, 'seam koreksi tidak boleh memanggil guard "periode harus terbuka"; pemanggilnya yang mengunci Periode');
strict_1.default.match(service, /lockClosedPeriodTx\(/, 'karena seam T12 tidak memakai guard T02, service koreksi WAJIB mengunci Periode sendiri');
/*
 * Promosi T12 harus tetap memindahkan isi, galeri/cover, dan dokumen privat
 * dalam satu jalur. `publishProgramRevision` memegang wewenang/scope dan
 * mendelegasikan pemindahan sesungguhnya ke `promoteProgramRevision`, jadi
 * keduanya diperiksa: yang pertama tidak boleh kehilangan gerbangnya, dan yang
 * kedua tidak boleh kehilangan salah satu komponen promosi.
 */
const publishMatch = /(?:^|\n)export const publishProgramRevision\b/.exec(programController);
strict_1.default.ok(publishMatch, 'jalur penerbitan revisi T12 harus tetap ada');
const publishRest = programController.slice(publishMatch.index + 1);
const publishEnd = publishRest.indexOf('\nexport ');
const publish = publishEnd === -1 ? publishRest : publishRest.slice(0, publishEnd);
/* Gerbang otorisasi & scope: pemanggil koreksi tidak boleh melewatinya. */
strict_1.default.match(publish, /assertPeriodMutationAccess\(/, 'penerbitan revisi T12 harus tetap memeriksa akses mutasi Periode');
strict_1.default.match(publish, /programPeriodScope\(/, 'penerbitan revisi T12 harus memakai scope Program yang diverifikasi, bukan scope dari klien');
strict_1.default.match(publish, /decideProgramRevision\(/, 'penerbitan revisi T12 harus memakai keputusan domain revisi');
strict_1.default.match(publish, /promoteProgramRevision\(/, 'penerbitan revisi T12 harus mendelegasikan pemindahan data ke promosi atomik');
/*
 * Pemindahan sesungguhnya hidup di service revisi T12 (`promoteProgramRevision`),
 * dipanggil `publishProgramRevision` di dalam transaksi pemanggil. Di sanalah
 * isi, galeri/cover, dan dokumen privat naik — jadi ketiganya diperiksa, supaya
 * koreksi Program Kerja tidak menjadi promosi parsial bila salah satu komponen
 * tercabut kelak.
 */
const revisionService = codeOnly(readSource('services', 'program-revision.service.ts'));
const promoteMatch = /(?:^|\n)export const promoteProgramRevision\b/.exec(revisionService);
strict_1.default.ok(promoteMatch, 'promosi atomik revisi T12 harus tetap ada');
const promoteRest = revisionService.slice(promoteMatch.index + 1);
const promoteEnd = promoteRest.indexOf('\nexport ');
const promote = promoteEnd === -1 ? promoteRest : promoteRest.slice(0, promoteEnd);
/* Isi Program Kerja. */
strict_1.default.match(promote, /tx\.programKerja\.update\(/, 'promosi T12 harus menulis isi Program Kerja');
/* Galeri / cover. */
strict_1.default.match(promote, /tx\.programMediaAsset\.(update|updateMany|create)\(/, 'promosi T12 harus mempromosikan galeri/cover dalam transaksi yang sama');
/* Dokumen Proposal/LPJ (seam dokumen T11). */
strict_1.default.match(promote, /tx\.programArtifact\.(update|updateMany|create)\(/, 'promosi T12 harus mempromosikan dokumen Proposal/LPJ dalam transaksi yang sama');
strict_1.default.match(promote, /programArtifactIdMap\(/, 'promosi T12 harus memetakan dokumen lewat seam dokumen T11, bukan menebak id');
/* Arsip versi lama + pelepasan klaim. */
strict_1.default.match(promote, /activeClaimKey/, 'promosi T12 harus melepas klaim revisi yang naik');
strict_1.default.match(promote, /tx\.programKerjaRevision\.(update|updateMany|create)\(/, 'promosi T12 harus mencatat versi baru/arsip di baris revisi');
/*
 * Dan yang terpenting untuk T14: promosi ini terjadi di dalam `tx` milik
 * PEMANGGIL. Itu yang membuat koreksi dapat menggabungkan promosi + peristiwa
 * audit `APPLIED` menjadi SATU transaksi, sehingga kegagalan di salah satu
 * bagian menggulung seluruhnya alih-alih meninggalkan promosi tanpa jejak.
 */
strict_1.default.match(promote, /\btx\b\s*:\s*Prisma\.TransactionClient/, 'promosi T12 harus menerima transaksi pemanggil, bukan membuka transaksinya sendiri');
strict_1.default.doesNotMatch(promote, /prisma\.\$transaction\(/, 'promosi T12 tidak boleh membuka transaksi sendiri; ia harus ikut transaksi pemanggil');
/*
 * ============================================================================
 * D7: koreksi Program Kerja harus MENGAJUKAN revisinya sebelum menerbitkannya
 * ============================================================================
 *
 * Cacat yang ditemukan di browser: `POST …/commit` SELALU menjawab
 * `409 "Transisi revisi dari DRAFT ke PUBLISHED tidak diizinkan"`, sehingga
 * koreksi Program Kerja tidak pernah dapat diterapkan untuk peran mana pun dan
 * tersangkut selamanya di `SAVED`. Revisi koreksi dibuat `DRAFT`, sedangkan
 * promosi meminta `PUBLISHED`.
 *
 * Dua hal dibuktikan di sini:
 *  (a) aturan domain memang MENOLAK `DRAFT -> PUBLISHED` — jadi langkah antara
 *      itu bukan hiasan, melainkan syarat; dan
 *  (b) jalur koreksi benar-benar MENGAJUKAN dulu, memakai aturan domain yang
 *      sama, bukan salinan aturan.
 */
strict_1.default.equal((0, program_revision_1.decideProgramRevision)({ from: 'DRAFT', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' }).ok, false, 'DRAFT -> PUBLISHED memang dilarang; kalau ini berubah, langkah antara jadi tidak perlu');
strict_1.default.equal((0, program_revision_1.decideProgramRevision)({ from: 'DRAFT', to: 'SUBMITTED', role: 'ADMIN_GLOBAL' }).ok, true, 'DRAFT -> SUBMITTED harus sah bagi Admin Global');
strict_1.default.equal((0, program_revision_1.decideProgramRevision)({ from: 'SUBMITTED', to: 'PUBLISHED', role: 'ADMIN_GLOBAL' }).ok, true, 'SUBMITTED -> PUBLISHED harus sah; ini yang membuat koreksi dapat diterapkan');
/* (b) Urutan pemanggilan di service koreksi. */
const correctionCommit = codeOnly(readSource('services', 'admin-correction.service.ts'));
const submitIndex = correctionCommit.indexOf('submitProgramRevisionForCorrectionTx(');
const publishIndex = correctionCommit.indexOf('publishProgramRevision(');
strict_1.default.ok(submitIndex > 0, 'jalur koreksi Program Kerja harus mengajukan revisinya lebih dulu');
strict_1.default.ok(publishIndex > 0, 'jalur koreksi Program Kerja harus tetap mempromosikan lewat T12');
strict_1.default.ok(submitIndex < publishIndex, 'pengajuan revisi harus terjadi SEBELUM promosi, kalau tidak promosi ditolak state machine');
/* Seam pengajuan memakai aturan domain dan CAS, bukan penulisan status mentah. */
const submitSeamMatch = /(?:^|\n)export const submitProgramRevisionForCorrectionTx\b/.exec(programController);
strict_1.default.ok(submitSeamMatch, 'seam pengajuan revisi untuk koreksi harus ada');
const submitSeamRest = programController.slice(submitSeamMatch.index + 1);
const submitSeamEnd = submitSeamRest.indexOf('\nexport ');
const submitSeam = submitSeamEnd === -1 ? submitSeamRest : submitSeamRest.slice(0, submitSeamEnd);
strict_1.default.match(submitSeam, /decideProgramRevision\(/, 'seam pengajuan harus memakai keputusan domain, bukan menulis status langsung');
strict_1.default.match(submitSeam, /publicationStatus:\s*revision\.publicationStatus/, 'seam pengajuan harus memakai CAS pada status yang diharapkan');
strict_1.default.doesNotMatch(submitSeam, /assertPeriodMutationAccess\(/, 'seam koreksi tidak boleh memanggil guard "periode harus terbuka"; pemanggil sudah mengunci Periode');
console.log('t14-admin-correction-enforcement: seluruh pemeriksaan lulus');
