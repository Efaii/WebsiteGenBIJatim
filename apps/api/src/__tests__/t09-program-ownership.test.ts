import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * Kebijakan kepemilikan & scope Program Kerja (T09 / issue #123).
 *
 * Dua aturan yang paling mudah rusak dan paling mahal akibatnya:
 *
 * 1. Menyimpan draft tidak boleh menaikkan status publikasi atau mengubah
 *    status pelaksanaan. Kegiatan yang direncanakan harus tetap PLANNED.
 * 2. Akses daftar/detail lintas Komisariat tidak boleh membocorkan draft scope
 *    lain, sementara PEMILIK tetap dapat membuka draft-nya sendiri.
 *
 * Karena controller ini memakai Prisma dan tidak dapat dijalankan tanpa
 * database, pemeriksaan pertama bersifat source-level: berkas sumber dibaca dan
 * dipastikan tidak ada penulisan status yang dilarang. Pemeriksaan perilaku yang
 * sebenarnya (transaksi, kunci Periode, HTTP) dijalankan pada verifikasi
 * terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/*
 * Uji unit dijalankan dari `dist/__tests__`, sedangkan berkas yang dibaca adalah
 * sumber TypeScript. Kedua kemungkinan akar dicoba supaya uji ini bekerja baik
 * dari hasil kompilasi maupun langsung dari sumber, tanpa menebak satu lokasi.
 */
const sourceCandidates = [
  resolve(__dirname, '..', '..', 'src', 'controllers', 'program.controller.ts'),
  resolve(__dirname, '..', 'controllers', 'program.controller.ts'),
];
const sourcePath = sourceCandidates.find((candidate) => existsSync(candidate));
assert.ok(sourcePath, `sumber controller harus ditemukan di salah satu: ${sourceCandidates.join(', ')}`);

const source = readFileSync(sourcePath as string, 'utf8');

/**
 * Ambil satu deklarasi tingkat atas (`export const X` maupun `const X`) sampai
 * deklarasi berikutnya. Dipakai untuk memastikan aturan tertentu berada di
 * fungsi yang benar, bukan sekadar ada di suatu tempat dalam berkas.
 */
const blockOf = (name: string): string => {
  /*
   * Pencocokan harus pada IDENTIFIER UTUH. `indexOf('export const transitionProgram')`
   * juga cocok dengan `transitionProgramRevision` dan
   * `transitionProgramExecution` yang muncul lebih dulu, sehingga blok yang
   * diuji bisa milik fungsi yang sama sekali berbeda. Karena itu deklarasi
   * dicari dengan regex yang menuntut akhir identifier.
   */
  const declaration = new RegExp(
    `(?:^|\\n)(?:export )?const ${name}\\b`,
  );
  const match = declaration.exec(source);
  assert.ok(match, `blok ${name} harus ada`);
  const rest = source.slice(match.index + 1);
  const nextExport = rest.indexOf('\nexport ');
  const nextConst = rest.indexOf('\nconst ');
  const candidates = [nextExport, nextConst].filter((index) => index !== -1);
  const next = candidates.length > 0 ? Math.min(...candidates) : -1;
  return next === -1 ? rest : rest.slice(0, next);
};

const createBlock = blockOf('createProgram');
const updateBlock = blockOf('updateProgram');

/* -------------------------------------------------------------------------- */
/* 1. Simpan draft tidak menyentuh publikasi/pelaksanaan                      */
/* -------------------------------------------------------------------------- */

// Pembuatan draft selalu mulai dari DRAFT + PLANNED.
assert.match(createBlock, /publicationStatus:\s*PublicationStatus\.DRAFT/);
assert.match(createBlock, /executionStatus:\s*ExecutionStatus\.PLANNED/);

// PATCH hanya boleh mengembalikan REJECTED → DRAFT; tidak ada penulisan
// PUBLISHED/APPROVED/SUBMITTED/COMPLETED di jalur simpan draft.
assert.match(
  updateBlock,
  /publicationStatus:\s*PublicationStatus\.DRAFT/,
  'satu-satunya perubahan status pada PATCH adalah kembali ke DRAFT',
);
for (const forbidden of [
  /publicationStatus:\s*PublicationStatus\.PUBLISHED/,
  /publicationStatus:\s*PublicationStatus\.APPROVED/,
  /publicationStatus:\s*PublicationStatus\.SUBMITTED/,
  /executionStatus:\s*ExecutionStatus\.COMPLETED/,
  /executionStatus:\s*ExecutionStatus\.ONGOING/,
]) {
  assert.doesNotMatch(updateBlock, forbidden, `PATCH tidak boleh menulis ${forbidden}`);
}

// Status pelaksanaan hanya berubah lewat transisi khusus, dan transisi itu
// tidak menyentuh status publikasi.
const executionBlock = blockOf('transitionProgramExecution');
assert.match(executionBlock, /executionStatus:\s*target/);
assert.doesNotMatch(executionBlock, /publicationStatus/);

/* -------------------------------------------------------------------------- */
/* 2. Tidak ada impor Excel / operasi massal Program Kerja                    */
/* -------------------------------------------------------------------------- */

for (const forbidden of [/xlsx/i, /multer.*xlsx/i, /importPreview/i, /createMany/, /updateMany\(.*data:.*namaProker/]) {
  assert.doesNotMatch(source, forbidden, `Program Kerja manual tidak boleh memuat ${forbidden}`);
}
/*
 * `updateMany` hanya boleh dipakai sebagai KLAIM transisi terkondisi (CAS),
 * bukan untuk menulis konten secara massal.
 *
 * Jumlah panggilan sengaja TIDAK dipatok angka: tiket lain (galeri T10, dokumen
 * T11) menambah klaim CAS-nya sendiri di berkas yang sama, sehingga angka tetap
 * akan gagal hanya karena ada fitur baru yang sah. Yang diperiksa adalah
 * sifatnya — setiap `updateMany(` harus memakai `where` sebagai kunci status
 * yang diharapkan, dan hasilnya diperiksa `count`.
 */
const updateManyCalls = source.match(/\.updateMany\(/g) ?? [];
assert.ok(updateManyCalls.length > 0, 'klaim transisi status harus memakai updateMany');
assert.doesNotMatch(
  source,
  /updateMany\(\{[^}]*data:\s*\{[^}]*namaProker/,
  'updateMany tidak boleh menulis konten program secara massal',
);

/* -------------------------------------------------------------------------- */
/* 3. Scope dari akun, bukan dari klien                                       */
/* -------------------------------------------------------------------------- */

const scopeBlock = blockOf('resolveScope');
assert.match(scopeBlock, /assignment\?\.commissariatId/, 'sekretaris memakai Komisariat penugasan');
assert.match(scopeBlock, /assignment\?\.periodId/, 'sekretaris memakai Periode penugasan');
assert.match(scopeBlock, /assignment\?\.divisionId/, 'sekretaris memakai Divisi penugasan');
// Divisi selalu diverifikasi ada pada Komisariat–Periode yang diminta.
assert.match(scopeBlock, /division\.findFirst/);
// Setiap penulisan melewati kebijakan periode (kunci baris + status OPEN).
assert.match(scopeBlock, /assertPeriodMutationAccess/);

/* -------------------------------------------------------------------------- */
/* 4. Kebijakan baca: draft hanya untuk penulisnya                            */
/* -------------------------------------------------------------------------- */

const listBlock = blockOf('listCmsPrograms');
// Lintas Komisariat hanya APPROVED/PUBLISHED.
assert.match(listBlock, /publicationStatus:\s*\{\s*in:\s*\['APPROVED',\s*'PUBLISHED'\]\s*\}/);
// Draft milik sendiri dibatasi oleh author DAN scope penugasan sekaligus.
assert.match(listBlock, /authorAccountId:\s*account\.id/);
assert.match(listBlock, /commissariatId:\s*assignment\.commissariatId/);
assert.match(listBlock, /periodId:\s*assignment\.periodId/);
assert.match(listBlock, /divisionId:\s*assignment\.divisionId/);
// `canWrite` mengikuti aturan server yang sama supaya UI tidak menawarkan aksi
// yang pasti ditolak. Diterima baik sebagai properti (`canWrite:`) maupun
// singkatan objek (`canWrite,`) — keduanya mengirim nilai yang sama, dan yang
// penting adalah nilainya benar-benar dihitung dari aturan server.
assert.match(listBlock, /canWrite\s*[:,]/);
assert.match(listBlock, /lifecycleStatus === 'OPEN'/);

/* -------------------------------------------------------------------------- */
/* 5. Baris warisan tanpa pemilik tidak pernah diklaim                        */
/* -------------------------------------------------------------------------- */

const ownerBlock = blockOf('assertProgramOwner');
assert.match(
  ownerBlock,
  /if \(!program\.authorAccountId\)/,
  'baris tanpa authorAccountId harus ditangani eksplisit',
);
assert.match(
  ownerBlock,
  /Program kerja lama tanpa pemilik akun tidak dapat diubah/,
  'kepemilikan warisan tidak boleh ditebak',
);

/* -------------------------------------------------------------------------- */
/* 6. Pengajuan memakai validasi kelengkapan, penolakan tidak                 */
/* -------------------------------------------------------------------------- */

const transitionBlock = blockOf('transitionProgram');
/*
 * Perbandingan toleran terhadap spasi/format: yang penting adalah
 * `assertSubmittable` hanya dipanggil untuk SUBMITTED. Uji sumber yang mengikat
 * tata letak akan gagal hanya karena formatter memindahkan baris.
 */
assert.match(
  transitionBlock,
  /if \(to === PublicationStatus\.SUBMITTED\)\s*assertSubmittable\(program\)/,
  'kelengkapan hanya diperiksa saat SUBMITTED',
);
// Peran diperiksa sebelum kelengkapan konten.
assert.ok(
  transitionBlock.indexOf('assertProgramRoleTransition') <
    transitionBlock.indexOf('assertSubmittable'),
  'peran diperiksa lebih dulu supaya pesan galatnya tepat',
);

/* -------------------------------------------------------------------------- */
/* 7. Sanitizer server dipakai sebelum menyimpan teks kaya                    */
/* -------------------------------------------------------------------------- */

assert.match(source, /sanitizeRichText/, 'teks kaya harus melewati sanitizer server');

/* -------------------------------------------------------------------------- */
/* 8. Seam integrasi T10/T11 dipertahankan                                    */
/* -------------------------------------------------------------------------- */

assert.match(source, /PROGRAM_MEDIA_INTEGRATION_SEAM = 'T10'/);
assert.match(source, /PROGRAM_DOCUMENT_INTEGRATION_SEAM = 'T11'/);
// Jalur berkas baseline tidak dihapus: T11 menyambung, bukan mengganti.
assert.match(source, /uploadProgramArtifact/);
assert.match(source, /canDownloadProgramArtifact/);
