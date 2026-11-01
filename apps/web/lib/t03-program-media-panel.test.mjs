import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/*
 * Kontrak panel galeri Program kerja sisi web (T03 / issue #133).
 *
 * Tiga cacat yang ditemukan audit bersifat KLIEN, dan ketiganya tidak terlihat
 * dari respons server:
 *
 *   H1  ruang slot dihitung dua kali untuk berkas yang sudah "Berhasil";
 *   D16 respons unggahan yang lebih tua menimpa keadaan yang lebih baru;
 *   D17 panel cakupan revisi tidak pernah memuat galeri revisi saat mount.
 *
 * Panel ini komponen React yang membaca `next/*`, jadi tidak dapat dijalankan
 * `node --test` tanpa DOM. Yang diuji di sini adalah bentuk sumber yang membuat
 * ketiga cacat itu mustahil: perhitungan ruang, penjaga monotonik, dan pemuatan
 * cakupan saat mount.
 */

const root = resolve(import.meta.dirname, "..");
const PANEL = "app/admin/(protected)/proker/ProgramMediaManager.tsx";
const source = readFileSync(resolve(root, PANEL), "utf8");

/** Potongan sumber antara dua penanda; gagal keras bila penandanya hilang. */
const section = (start, end) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `penanda awal tidak ditemukan: ${start}`);
  const to = end === undefined ? source.length : source.indexOf(end, from);
  assert.notEqual(to, -1, `penanda akhir tidak ditemukan: ${end}`);
  return source.slice(from, to);
};

/* -------------------------------------------------------------------------- */
/* H1 — ruang slot dihitung sekali                                            */
/* -------------------------------------------------------------------------- */

const selectFiles = section(
  "const selectFiles = (files: FileList | null) =>",
  "const retryOne =",
);

/*
 * Rumus lama menyaring `status !== "failed"`, sehingga entri berstatus "done"
 * ikut terhitung — padahal gambarnya SUDAH ada di `images` hasil adopsi. Pada
 * galeri kosong, berkas keenam ditolak server-side-pun tidak: galeri belum
 * penuh, tetapi klien menolak mengantrekannya.
 */
assert.doesNotMatch(
  selectFiles,
  /status !== "failed"/,
  "ruang slot tidak boleh dihitung dari entri yang sudah selesai (H1)",
);
assert.match(
  selectFiles,
  /entry\.status === "pending" \|\| entry\.status === "uploading"/,
  "hanya entri yang belum selesai yang boleh mengurangi ruang slot",
);
assert.match(
  selectFiles,
  /const room = Math\.max\(0, limits\.maxImages - images\.length - inFlight\);/,
  "ruang = batas − gambar tersimpan − unggahan yang masih berjalan",
);

/*
 * Tabel pembanding: pada batas enam, setelah lima berkas BERHASIL, satu slot
 * masih tersisa. Rumus lama menghitung lima berkas itu dua kali dan melaporkan
 * nol.
 */
const roomBaru = (max, tersimpan, berjalan) => Math.max(0, max - tersimpan - berjalan);
const roomLama = (max, tersimpan, entriSelesai) => Math.max(0, max - tersimpan - entriSelesai);
assert.equal(roomLama(6, 5, 5), 0, "rumus lama: slot terakhir tampak tidak ada (cacat H1)");
assert.equal(roomBaru(6, 5, 0), 1, "rumus baru: slot terakhir tetap tersedia");
assert.equal(roomBaru(6, 0, 0), 6, "galeri kosong menerima enam berkas");
assert.equal(roomBaru(6, 6, 0), 0, "galeri penuh menolak berkas berikutnya");
assert.equal(roomBaru(6, 4, 2), 0, "unggahan yang masih berjalan ikut menahan slot");

/* -------------------------------------------------------------------------- */
/* D16 — adopsi keadaan server bersifat monotonik                             */
/* -------------------------------------------------------------------------- */

const adopt = section("const adopt = useCallback", "const uploading =");

assert.match(adopt, /seq\?: number/, "adopt menerima nomor urut permintaan");
assert.match(
  adopt,
  /if \(seq < appliedSeq\.current\) return;/,
  "respons yang lebih tua daripada yang sudah diterapkan harus diabaikan (D16)",
);
assert.match(adopt, /appliedSeq\.current = seq;/, "nomor urut yang diterapkan dicatat");

const uploadOne = section("const uploadOne = useCallback", "const selectFiles =");
/*
 * Nomor urut diambil SEBELUM permintaan dikirim. Bila diambil sesudahnya, dua
 * unggahan paralel dapat bertukar urutan dan penjaganya tidak berguna.
 */
assert.match(
  uploadOne,
  /const seq = beginRequest\(\);\s*\n\s*const state = await uploadCmsProgramMedia/,
  "nomor urut unggahan diambil sebelum permintaan dikirim (D16)",
);
assert.match(uploadOne, /adopt\(state, seq\);/, "respons unggahan diadopsi dengan nomor urutnya");

/*
 * Penjaga monotonik saja tidak menjamin himpunan akhirnya lengkap: respons yang
 * diabaikan karena basi bisa memuat gambar yang tidak ada di respons terbaru.
 * Karena itu antrean disegarkan setelah SELURUHNYA selesai.
 */
assert.match(
  selectFiles,
  /Promise\.allSettled\(accepted\.map\(\(entry\) => uploadOne\(entry\)\)\)\.then\(\(\) => refresh\(\)\)/,
  "keadaan akhir disegarkan setelah seluruh antrean selesai (D16)",
);

/* -------------------------------------------------------------------------- */
/* D17 — cakupan revisi dimuat saat mount                                     */
/* -------------------------------------------------------------------------- */

const revisionEffect = section("if (!revisionId) return;", "const uploadOne = useCallback");

assert.match(
  revisionEffect,
  /await getCmsProgramMedia\(program\.id, revisionId\)/,
  "galeri cakupan revisi dimuat dari server, bukan dari prop galeri terbit (D17)",
);
assert.match(
  revisionEffect,
  /if \(!cancelled\) adopt\(state, seq\);/,
  "respons cakupan yang sudah ditinggalkan tidak boleh diadopsi",
);
assert.match(revisionEffect, /return \(\) => \{\s*\n\s*cancelled = true;/, "pemuatan dibatalkan saat cakupan berpindah");

/*
 * Cakupan PROGRAM tidak boleh ikut dimuat: prop `program.mediaImages` sudah
 * berasal dari server yang merender halaman, jadi memuatnya lagi hanya
 * menambah permintaan tanpa menambah kebenaran.
 */
assert.match(
  source,
  /if \(!revisionId\) return;/,
  "hanya cakupan revisi yang dimuat saat mount",
);
assert.doesNotMatch(
  source,
  /useEffect\(\(\) => \{\s*\n\s*void refresh\(\);/,
  "efek pemuatan tidak boleh berjalan untuk cakupan program",
);

console.log("t03-program-media-panel: kontrak panel galeri web terpenuhi");
