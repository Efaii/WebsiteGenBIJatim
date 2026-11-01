import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * Penegakan sisi server untuk penerbitan revisi Program Kerja
 * (T12 / issue #126).
 *
 * Uji domain (`t12-program-revision-domain.test.ts`) membuktikan KEPUTUSAN
 * murninya. Berkas ini membuktikan keputusan itu benar-benar DIPANGGIL di jalur
 * yang menanganinya, dan bahwa tidak ada jalur alternatif yang melewatinya:
 *
 * 1. Penerbitan revisi berjalan di dalam SATU transaksi yang memuat gerbang
 *    Periode T02 dan kunci baris program.
 * 2. Versi terbit TIDAK PERNAH diubah selama review: tidak ada jalur revisi yang
 *    menulis kolom `ProgramKerja` sebelum keputusan `PUBLISHED`.
 * 3. Pelamar kedua kalah lewat CAS, bukan lewat pemeriksaan awal saja.
 * 4. Tidak ada `unlink` di jalur revisi; pembersihan hanya lewat jalur
 *    sadar-rujukan milik T10.
 * 5. Seam T10 dan T11 benar-benar dipanggil, bukan disalin ulang.
 *
 * Karena controller memakai Prisma dan tidak dapat dijalankan tanpa database,
 * pemeriksaan ini bersifat source-level. Perilaku runtime (transaksi, kunci
 * Periode, header HTTP, race) dijalankan pada verifikasi terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/** Uji unit berjalan dari `dist/__tests__`; sumber TypeScript dibaca dari akar. */
const sourceRoot = [
  resolve(__dirname, '..', '..', 'src'),
  resolve(__dirname, '..'),
].find((candidate) => existsSync(resolve(candidate, 'controllers', 'program.controller.ts')));
assert.ok(sourceRoot, 'akar sumber API harus ditemukan');

const readSource = (...segments: string[]) =>
  readFileSync(resolve(sourceRoot as string, ...segments), 'utf8');

/**
 * Kode tanpa komentar.
 *
 * Beberapa aturan memang DIJELASKAN di komentar (mis. "di sini tidak ada
 * `unlink`"), sehingga memeriksa teks mentah akan menuduh dokumentasinya
 * sendiri. Pemeriksaan kode karena itu membuang komentar baris dan blok lebih
 * dulu, supaya yang diuji benar-benar pernyataan yang dieksekusi.
 */
const codeOnly = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const controllerRaw = readSource('controllers', 'program.controller.ts');
const controller = codeOnly(controllerRaw);
const routes = codeOnly(readSource('routes', 'program.route.ts'));
const service = codeOnly(readSource('services', 'program-revision.service.ts'));
const domain = codeOnly(readSource('domain', 'program-revision.ts'));
const publicProgram = codeOnly(readSource('domain', 'public-program.ts'));

/**
 * Ambil satu blok deklarasi tingkat atas sampai deklarasi berikutnya.
 *
 * Dipotong dari sumber TANPA komentar supaya pemeriksaan `doesNotMatch` tidak
 * menuduh penjelasan yang justru mendokumentasikan larangannya.
 */
const blockOf = (name: string, source = controllerRaw): string => {
  const declaration = new RegExp(`(?:^|\\n)(?:export )?(?:const|async function) ${name}\\b`);
  const match = declaration.exec(source);
  assert.ok(match, `blok ${name} harus ada`);
  const rest = source.slice(match.index + 1);
  const candidates = [
    rest.indexOf('\nexport '),
    rest.indexOf('\nconst '),
    rest.indexOf('\n/**'),
    rest.indexOf('\n/*'),
  ].filter((index) => index !== -1);
  const next = candidates.length > 0 ? Math.min(...candidates) : -1;
  return codeOnly(next === -1 ? rest : rest.slice(0, next));
};

/* -------------------------------------------------------------------------- */
/* 1. Penerbitan = satu transaksi dengan gerbang Periode T02                  */
/* -------------------------------------------------------------------------- */

const publishBlock = blockOf('publishProgramRevision');
assert.match(
  publishBlock,
  /assertPeriodMutationAccess\(/,
  'penerbitan revisi harus melewati gerbang Periode T02',
);
assert.match(
  publishBlock,
  /tx,/,
  'gerbang Periode dijalankan dengan `tx` transaksi yang sama, bukan klien global',
);
assert.match(
  publishBlock,
  /lockProgramForMediaMutation\(tx, program\.id\)/,
  'baris program dikunci di dalam transaksi yang sama sebelum klaim',
);
assert.match(
  publishBlock,
  /promoteProgramRevision\(tx,/,
  'promosi dijalankan lewat service dengan `tx` pemanggil',
);
assert.match(
  publishBlock,
  /PROGRAM_ARTIFACT_PROMOTION_SEAM/,
  'promosi dokumen memakai seam T11, bukan pipeline kedua',
);

/*
 * Penerbitan dipanggil dari dalam `$transaction` milik endpoint keputusan:
 * itulah yang membuat "satu keputusan" benar-benar satu transaksi.
 */
const fullTransitionBlock = blockOf('transitionProgramRevision', controllerRaw);
assert.match(fullTransitionBlock, /\$transaction\(/, 'keputusan revisi berjalan di dalam transaksi');
/*
 * Promosi menerima SESI, bukan seluruh `req`. Pemanggil kedua (koreksi Admin
 * T14) tidak punya `req` HTTP, dan yang benar-benar dipakai promosi hanya
 * `cmsAccount`; menyempitkan parameter adalah yang membuat jalur kedua itu
 * mungkin tanpa menyalin pipeline promosi.
 */
assert.match(
  fullTransitionBlock,
  /publishProgramRevision\(\s*tx,\s*req\.cmsSession!,/,
  'keputusan PUBLISHED memakai transaksi yang sama dengan endpoint-nya',
);
assert.match(
  fullTransitionBlock,
  /assertProgramOwner\(req, revision\.programKerja\)/,
  'kepemilikan diperiksa pada setiap keputusan',
);
/*
 * Kelengkapan diperiksa dari VERSI USULAN. Memakai baris Program Kerja terbit
 * akan memvalidasi konten yang justru sedang digantikan.
 */
assert.match(
  fullTransitionBlock,
  /programRevisionSubmissionContent\(revision\)/,
  'pengajuan diperiksa terhadap isi usulan, bukan terhadap versi terbit',
);

/* -------------------------------------------------------------------------- */
/* 2. Versi terbit tidak berubah selama review                                */
/* -------------------------------------------------------------------------- */

/*
 * Kolom `ProgramKerja` hanya ditulis DUA tempat di controller, dan keduanya
 * bukan jalur revisi: PATCH draft T09 dan transisi status pelaksanaan. Yang
 * membuktikan hal itu penting adalah bahwa jalur revisi TIDAK menambah tempat
 * ketiga — promosi memakai service, yang memakai domain.
 */
const controllerProgramWrites = [...controllerRaw.matchAll(/tx\.programKerja\.update\(/g)].length;
assert.equal(
  controllerProgramWrites,
  2,
  'jalur revisi tidak menulis kolom ProgramKerja sendiri; promosi memakai service',
);
assert.doesNotMatch(
  publishBlock,
  /tx\.programKerja\.update\(/,
  'penerbitan revisi tidak menulis baris program di controller',
);
assert.match(
  service,
  /tx\.programKerja\.update\(/,
  'promosi menulis baris program di dalam service, memakai `tx` pemanggil',
);
assert.match(
  service,
  /programContentWrite\(/,
  'kolom yang dipromosikan berasal dari domain, bukan disusun di jalur I/O',
);
assert.doesNotMatch(
  blockOf('updateProgramRevision'),
  /publicationStatus:\s*PublicationStatus\.PUBLISHED/,
  'menyimpan draft revisi tidak pernah menerbitkan',
);
assert.match(
  blockOf('updateProgramRevision'),
  /canEditProgramRevisionContent\(revision\.publicationStatus\)/,
  'suntingan revisi dibatasi status yang memang dapat disunting',
);
assert.match(
  blockOf('createProgramRevision'),
  /publicationStatus:\s*PublicationStatus\.DRAFT/,
  'revisi selalu dimulai sebagai DRAFT',
);

/*
 * Tidak ada satu pun jalur revisi yang menyentuh baris media/dokumen cakupan
 * PROGRAM sebelum keputusan. Yang memindahkannya hanyalah service promosi.
 */
assert.equal(
  (blockOf('createProgramRevision').match(/programMediaAsset/g) ?? []).length,
  0,
  'membuat revisi tidak menyentuh satu pun baris galeri',
);
assert.equal(
  (fullTransitionBlock.match(/programMediaAsset|programArtifact/g) ?? []).length,
  0,
  'endpoint keputusan sendiri tidak menyentuh baris galeri/dokumen; itu tugas service promosi',
);

/* -------------------------------------------------------------------------- */
/* 3. Klaim "satu revisi aktif" ditegakkan database                           */
/* -------------------------------------------------------------------------- */

/*
 * Klaim aktif adalah kolom unik pada baris revisi, dan kontrol konkurensinya
 * adalah kondisi pada `where` - bukan pemeriksaan yang lebih dulu dibaca lalu
 * dipakai menulis (pola baca-lalu-tulis yang dapat dilewati dua permintaan).
 */
assert.match(
  service,
  /activeClaimKey:\s*claim/,
  'service memakai klaim aktif sebagai syarat penulisan, bukan sekadar pemeriksaan awal',
);
assert.match(
  service,
  /publicationStatus:\s*\{ in: \['SUBMITTED', 'APPROVED'\] \}/,
  'hanya revisi yang menunggu keputusan yang boleh dipromosikan',
);
assert.match(
  service,
  /if \(claimed\.count !== 1\)/,
  'jumlah baris yang terklaim menentukan pemenangnya',
);
assert.match(
  service,
  /Keputusan revisi dibatalkan|Penerbitan revisi dibatalkan/,
  'yang kalah menerima konflik yang dapat dipulihkan, bukan sukses palsu',
);
assert.match(
  fullTransitionBlock,
  /publicationStatus:\s*revision\.publicationStatus/,
  'status yang DIHARAPKAN ada di `where`, sehingga keputusan kedua tidak menulis apa pun',
);
assert.match(
  fullTransitionBlock,
  /if \(claimed\.count !== 1\)/,
  'klik ganda dan dua admin bersamaan tidak menghasilkan dua keputusan',
);
assert.match(
  domain,
  /programRevisionClaimKey/,
  'bentuk kunci klaim hidup di domain sebagai fungsi murni',
);

/* Revisi yang ditolak melepas klaimnya supaya perbaikan mungkin. */
assert.match(
  fullTransitionBlock,
  /activeClaimKey:\s*null/,
  'penolakan melepas klaim aktif agar pengaju dapat membuat revisi perbaikan',
);
assert.match(
  service,
  /releaseStaleRevisionClaims/,
  'klaim yang tertinggal dari revisi yang sudah tidak aktif dilepas sebelum klaim baru',
);

/* -------------------------------------------------------------------------- */
/* 4. Penolakan: beralasan, tanpa menghapus apa pun                            */
/* -------------------------------------------------------------------------- */

/*
 * Aturan "penolakan wajib beralasan" hidup di domain (`decideProgramRevision`),
 * dan controller WAJIB memanggilnya sebelum menulis apa pun. Memeriksa pesannya
 * di controller akan menguji salinan aturan, bukan aturannya.
 */
assert.match(
  domain,
  /Alasan penolakan wajib diisi/,
  'penolakan tanpa alasan ditolak dengan pesan yang jelas',
);
assert.match(
  fullTransitionBlock,
  /decideProgramRevision\(\{/,
  'keputusan revisi selalu melewati aturan domain sebelum satu pun baris ditulis',
);
assert.match(
  fullTransitionBlock,
  /rejectionReason,/,
  'alasan penolakan diteruskan ke aturan domain, bukan diperiksa ulang secara lokal',
);
assert.doesNotMatch(
  fullTransitionBlock,
  /unlink|rm\(|rmdir|deleteMany/,
  'penolakan tidak menghapus berkas maupun baris, dan tidak memakai operasi massal',
);
assert.match(
  fullTransitionBlock,
  /reason:\s*rejectionReason/,
  'alasan penolakan tercatat pada audit',
);

/* -------------------------------------------------------------------------- */
/* 5. Tidak ada penghapusan berkas langsung di jalur revisi                    */
/* -------------------------------------------------------------------------- */

for (const name of ['publishProgramRevision', 'transitionProgramRevision', 'createProgramRevision', 'updateProgramRevision']) {
  assert.doesNotMatch(
    blockOf(name),
    /\bunlink\b/,
    `${name} tidak boleh menghapus berkas secara langsung`,
  );
  assert.doesNotMatch(
    blockOf(name),
    /deleteMany\(/,
    `${name} tidak boleh memakai penghapusan massal`,
  );
}

assert.match(
  service,
  /cleanupUnreferencedProgramMedia/,
  'pembersihan berkas memakai jalur sadar-rujukan milik T10',
);
assert.doesNotMatch(
  service,
  /\bunlink\b/,
  'service revisi tidak memanggil `unlink` sendiri; penghapusan hanya lewat penolong T10',
);
assert.match(
  service,
  /promotionCleanupCandidates/,
  'kandidat pembersihan disusun domain, bukan disimpulkan di jalur I/O',
);

/* -------------------------------------------------------------------------- */
/* 6. Seam T10 dan T11 dipakai, bukan disalin                                 */
/* -------------------------------------------------------------------------- */

assert.match(
  controller,
  /const PROGRAM_ARTIFACT_PROMOTION_SEAM: ProgramArtifactPromotionSeam = \{\s*promote: promoteProgramArtifactsForRevision,\s*rollback: rollbackProgramArtifactsForRevision,?\s*\}/,
  'seam promosi dokumen menyusun fungsi T11 yang sudah ada',
);
assert.match(
  controller,
  /import \{[\s\S]*?promoteProgramRevision[\s\S]*?\} from '\.\.\/services\/program-revision\.service'/,
  'controller memakai service promosi, bukan menulis pipeline kedua',
);
/*
 * Sejak #135 jalur revisi TIDAK boleh menyimpan salinan langkah staging →
 * publik sendiri: salinan itu menelan berkas sumber yang tidak terbaca dan
 * tetap menulis baris `PUBLIC` yang menunjuk kunci staging. Karena itu yang
 * diperiksa sekarang adalah PRIMITIF BERSAMA-nya, bukan penolong tingkat rendah.
 */
assert.match(
  service,
  /publishStagedProgramMediaFile\(/,
  'berkas publikasi revisi memakai primitif promosi bersama T10, bukan salinan kedua',
);
assert.doesNotMatch(
  service,
  /writeProgramMediaFile\(|resolveProgramMediaFile\(/,
  'jalur revisi tidak boleh menyalin langkah storage T10 sendiri lagi',
);
assert.match(
  service,
  /legacyPhotoPaths\(/,
  'cermin foto warisan memakai penolong T10, bukan enumerasi kolom sendiri',
);
assert.match(
  service,
  /planLegacyPhotoMirror\(/,
  'cermin `foto1..foto6` ditulis saat promosi karena `applyGalleryWrite` melewatkannya untuk cakupan revisi',
);

/* -------------------------------------------------------------------------- */
/* 7. Rute revisi: peran, urutan, dan bentuknya                               */
/* -------------------------------------------------------------------------- */

assert.match(
  routes,
  /router\.get\('\/revision-queue', requireCmsSession, requireCmsRole\(CmsRole\.ADMIN_GLOBAL\)/,
  'antrean revisi hanya untuk Admin Global',
);
/*
 * Urutan pendaftaran penting: `/revision-queue` harus mendahului rute ber-`:id`,
 * karena Express mencocokkan pola secara berurutan dan `:id` akan menelannya.
 */
assert.ok(
  routes.indexOf("'/revision-queue'") < routes.indexOf("'/:id/preview'"),
  'rute literal antrean revisi didaftarkan sebelum rute ber-`:id`',
);
assert.match(
  routes,
  /router\.patch\('\/:id\/revisions\/:revisionId'/,
  'rute simpan revisi terdaftar',
);
assert.match(
  routes,
  /router\.get\('\/:id\/revision-state'/,
  'rute keadaan revisi terdaftar',
);
assert.ok(
  routes.indexOf("'/:id/revision-state'") < routes.indexOf("'/:id/revisions/:revisionId/preview'"),
  'rute `revision-state` didaftarkan sebelum rute ber-`:revisionId`',
);
assert.doesNotMatch(
  routes,
  /router\.(post|patch)\('\/:id\/revision-state'/,
  'keadaan revisi tidak boleh punya jalur tulis',
);

/* -------------------------------------------------------------------------- */
/* 8. Proyeksi publik tetap menyajikan versi terbit                           */
/* -------------------------------------------------------------------------- */

/*
 * Proyeksi publik TIDAK BOLEH menyentuh baris revisi. Filternya eksplisit
 * `revisionId: null`, sehingga usulan yang belum disetujui tidak dapat bocor ke
 * daftar, detail, kartu, atau sitemap.
 */
assert.match(
  publicProgram,
  /revisionId:\s*null/,
  'proyeksi galeri publik hanya memuat baris cakupan program',
);
assert.doesNotMatch(
  publicProgram,
  /revisionId:\s*\{[^}]*not/,
  'tidak ada varian filter yang dapat membalik cakupan menjadi "semua revisi"',
);
assert.match(
  publicProgram,
  /row\.status === 'PUBLIC'/,
  'hanya berkas yang sudah tersaji publik yang masuk proyeksi publik',
);
assert.match(
  publicProgram,
  /publicProgramInclude/,
  'permukaan publik memakai satu pemuat yang sama, sehingga hasilnya tidak dapat menyimpang',
);
assert.match(
  publicProgram,
  /publishedManagedMedia/,
  'galeri kelolaan versi terbit diproyeksikan lewat fungsi bersama',
);

/* -------------------------------------------------------------------------- */
/* 9. Audit tanpa rahasia                                                     */
/* -------------------------------------------------------------------------- */

const auditActions = [...controllerRaw.matchAll(/action: '([A-Z_]+)'/g)].map((match) => match[1]);
for (const action of ['PROGRAM_REVISION_CREATED', 'PROGRAM_REVISION_SAVED', 'PROGRAM_REVISION_PUBLISHED']) {
  assert.ok(auditActions.includes(action), `audit "${action}" harus tercatat`);
}
assert.doesNotMatch(
  publishBlock,
  /storageKey/,
  'audit penerbitan tidak memuat kunci storage',
);
assert.doesNotMatch(
  fullTransitionBlock,
  /storageKey/,
  'audit keputusan tidak memuat kunci storage',
);
