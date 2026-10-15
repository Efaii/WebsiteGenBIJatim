import assert from "node:assert/strict";
import test from "node:test";
import {
  isRichHtml,
  isSafeHref,
  isSafeRichHtml,
  plainTextOf,
} from "./rich-text-gate.mjs";

/*
 * Gerbang render teks kaya (T09 / issue #123) — bagian 1: keamanan.
 *
 * `isSafeRichHtml` memutuskan boleh-tidaknya sebuah string dari database
 * dirender mentah. Ia KONSERVATIF: struktur yang tidak dikenali menghasilkan
 * `false`, dan pemanggil jatuh ke teks polos yang di-escape React.
 *
 * Regresi Berita/FAQ ada di sini juga: modul ini dipakai bersama, jadi
 * pengerasan untuk Program Kerja tidak boleh melonggarkan atau mematahkan
 * perilaku yang sudah dipakai dua permukaan itu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/* -------------------------------------------------------------------------- */
/* Markup yang memang didukung                                                */
/* -------------------------------------------------------------------------- */

test("menerima markup teks kaya yang didukung", () => {
  assert.equal(isSafeRichHtml("<p>Halo</p>"), true);
  assert.equal(isSafeRichHtml("<p><strong>Tebal</strong> dan <em>miring</em></p>"), true);
  assert.equal(isSafeRichHtml("<ul><li>satu</li><li>dua</li></ul>"), true);
  assert.equal(isSafeRichHtml("<ol><li>satu</li></ol>"), true);
  /* Daftar tercampur dengan paragraf adalah kebutuhan eksplisit tiket. */
  assert.equal(
    isSafeRichHtml("<p>Pembuka</p><ul><li>poin</li></ul><p><em>Penutup</em></p>"),
    true,
  );
  assert.equal(isSafeRichHtml("<h2>Judul</h2><h3>Sub</h3>"), true);
  assert.equal(isSafeRichHtml("<blockquote>Kutipan</blockquote>"), true);
  assert.equal(isSafeRichHtml("<p>baris<br>baru</p>"), true);
  assert.equal(isSafeRichHtml("<p><u>garis</u> <s>coret</s></p>"), true);
});

test("normalisasi alias sebelum allowlist diperiksa", () => {
  // Word menghasilkan <b>/<i>/<h1>; menolaknya berarti menampilkan markup mentah.
  assert.equal(isSafeRichHtml("<p><b>tebal</b></p>"), true);
  assert.equal(isSafeRichHtml("<p><i>miring</i></p>"), true);
  assert.equal(isSafeRichHtml("<h1>Judul</h1>"), true);
});

/* -------------------------------------------------------------------------- */
/* Tautan                                                                     */
/* -------------------------------------------------------------------------- */

test("menerima tautan berskema aman saja", () => {
  assert.equal(isSafeRichHtml('<p><a href="https://contoh.com">x</a></p>'), true);
  assert.equal(isSafeRichHtml('<p><a href="http://contoh.com">x</a></p>'), true);
  assert.equal(isSafeRichHtml('<p><a href="mailto:a@b.com">x</a></p>'), true);
  /* Server menambahkan rel sendiri; nilainya harus tetap diterima. */
  assert.equal(
    isSafeRichHtml('<p><a href="https://contoh.com" rel="noopener noreferrer">x</a></p>'),
    true,
  );
});

test("menolak skema berbahaya, termasuk yang dikaburkan", () => {
  assert.equal(isSafeRichHtml('<p><a href="javascript:alert(1)">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="JaVaScRiPt:alert(1)">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="data:text/html,<script>x</script>">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="vbscript:msgbox(1)">x</a></p>'), false);
  /* Entitas karakter tidak boleh menyamarkan skema. */
  assert.equal(isSafeRichHtml('<p><a href="&#106;avascript:alert(1)">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="&#x6a;avascript:alert(1)">x</a></p>'), false);
  /* Karakter kontrol/tab/newline di tengah skema juga tidak boleh lolos. */
  assert.equal(isSafeRichHtml('<p><a href="java\tscript:alert(1)">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="java\nscript:alert(1)">x</a></p>'), false);
  assert.equal(isSafeRichHtml('<p><a href="\u0000javascript:alert(1)">x</a></p>'), false);
  /* Skema relatif tidak pernah lolos karena allowlist hanya absolut. */
  assert.equal(isSafeRichHtml('<p><a href="/admin">x</a></p>'), false);
});

test("isSafeHref adalah gerbang skema yang sama", () => {
  assert.equal(isSafeHref("https://contoh.com"), true);
  assert.equal(isSafeHref("mailto:a@b.com"), true);
  assert.equal(isSafeHref("javascript:alert(1)"), false);
  assert.equal(isSafeHref("  javascript:alert(1)  "), false);
  assert.equal(isSafeHref(""), false);
});

/* -------------------------------------------------------------------------- */
/* Tag/atribut asing                                                          */
/* -------------------------------------------------------------------------- */

test("menolak tag di luar allowlist", () => {
  assert.equal(isSafeRichHtml("<p onclick=\"x()\">Aman</p>"), false);
  assert.equal(isSafeRichHtml("<div>blok</div>"), false);
  assert.equal(isSafeRichHtml("<p><span style=\"color:red\">x</span></p>"), false);
  assert.equal(isSafeRichHtml("<table><tr><td>x</td></tr></table>"), false);
  assert.equal(isSafeRichHtml("<img src=x onerror=alert(1)>"), false);
  assert.equal(isSafeRichHtml("<h4>terlalu dalam</h4>"), false);
  /* Tag dengan awalan sama tidak boleh lolos lewat pencocokan longgar. */
  assert.equal(isSafeRichHtml("<pre>blok kode</pre>"), false);
  assert.equal(isSafeRichHtml("<picture><source></picture>"), false);
  assert.equal(isSafeRichHtml("<bdi>asing</bdi>"), false);
});

test("menolak atribut tak dikenal pada tag yang dikenal", () => {
  assert.equal(isSafeRichHtml('<p class="x">teks</p>'), false);
  assert.equal(isSafeRichHtml('<p style="font-weight:bold">teks</p>'), false);
  assert.equal(isSafeRichHtml('<a href="https://a.com" target="_blank">x</a>'), false);
  assert.equal(isSafeRichHtml('<a href="https://a.com" onclick="x()">x</a>'), false);
  /* <a> tanpa href tidak punya makna dan tidak dirender sebagai tautan. */
  assert.equal(isSafeRichHtml("<a>tanpa href</a>"), false);
});

test("menolak subtree berbahaya", () => {
  assert.equal(isSafeRichHtml("<p>aman</p><script>alert(1)</script>"), false);
  assert.equal(isSafeRichHtml("<p>aman</p><iframe src='x'></iframe>"), false);
  assert.equal(isSafeRichHtml("<style>p{color:red}</style><p>x</p>"), false);
  assert.equal(isSafeRichHtml("<p>x</p><object data='x'></object>"), false);
  assert.equal(isSafeRichHtml("<svg onload=alert(1)></svg><p>x</p>"), false);
});

/* -------------------------------------------------------------------------- */
/* Sintaksis rusak → teks polos                                               */
/* -------------------------------------------------------------------------- */

test("memperlakukan token rusak sebagai teks polos", () => {
  /*
   * Contoh literal markup di dalam prosa lama bukan HTML yang boleh dirender.
   * Perhatikan bedanya dengan tag yang hanya belum ditutup: yang terakhir
   * ditutup sendiri oleh browser dan tetap dirender.
   */
  assert.equal(isSafeRichHtml("Harga < 5 dan > 3"), false);
  assert.equal(isSafeRichHtml("<p <strong>rusak</strong></p>"), false);
  assert.equal(isSafeRichHtml("<p></strong>salah</p>"), false);
  assert.equal(isSafeRichHtml("<p>teks"), true, "tag belum ditutup ditutup browser");
  /* Dua paragraf bersarang juga ditutup otomatis oleh browser. */
  assert.equal(isSafeRichHtml("<p>Contoh: <p> paragraf kedua"), true);
});

test("teks polos legacy tidak pernah dianggap HTML", () => {
  assert.equal(isSafeRichHtml("1. Poin pertama\n2. Poin kedua"), false);
  assert.equal(isSafeRichHtml("Deskripsi naratif biasa."), false);
  assert.equal(isSafeRichHtml(""), false);
});

/* -------------------------------------------------------------------------- */
/* Deteksi bentuk & teks polos                                                */
/* -------------------------------------------------------------------------- */

test("isRichHtml hanya untuk memilih jalur render, bukan menyatakan aman", () => {
  assert.equal(isRichHtml("<p>Halo</p>"), true);
  assert.equal(isRichHtml("<ul><li>x</li></ul>"), true);
  assert.equal(isRichHtml("prosa biasa"), false);
  assert.equal(isRichHtml("1. bernomor manual"), false);
  /* Nilai berbahaya tetap "berbentuk HTML"; keamanannya diputuskan isSafeRichHtml. */
  assert.equal(isRichHtml("<script>alert(1)</script>"), true);
  assert.equal(isSafeRichHtml("<script>alert(1)</script>"), false);
});

test("plainTextOf membaca teks terlihat untuk validasi", () => {
  assert.equal(plainTextOf("<p>50 peserta</p>"), "50 peserta");
  assert.equal(plainTextOf("<p><br></p>"), "");
  assert.equal(plainTextOf("<ul><li>satu</li><li>dua</li></ul>"), "satu dua");
  assert.equal(plainTextOf("A &amp; B"), "A & B");
  assert.equal(plainTextOf("<p>&nbsp;</p>"), "");
});

/* -------------------------------------------------------------------------- */
/* Regresi Berita/FAQ                                                         */
/* -------------------------------------------------------------------------- */

test("regresi Berita: konten tersanitasi tetap dirender mentah", () => {
  /* Bentuk yang benar-benar keluar dari sanitizer server. */
  assert.equal(
    isSafeRichHtml(
      '<p><strong>Surabaya</strong> — GenBI Jatim menggelar pelatihan.</p><ul><li>Poin</li></ul>',
    ),
    true,
  );
  assert.equal(
    isSafeRichHtml('<p>Kutipan <a href="https://genbi.id" rel="noopener noreferrer">tautan</a></p>'),
    true,
  );
});

test("regresi Berita: konten lama bertanda **tebal** tetap lewat jalur teks polos", () => {
  const legacy = "Surabaya — Kegiatan berjalan lancar.\n\n**Pesan utama** ada di sini.";
  assert.equal(isRichHtml(legacy), false);
  assert.equal(isSafeRichHtml(legacy), false, "penanda ** bukan HTML dan tidak dirender mentah");
});

test("regresi FAQ: jawaban lama ber-penanda tebal tetap teks polos", () => {
  const faqAnswer = "Baris satu\nBaris **dua**";
  assert.equal(isSafeRichHtml(faqAnswer), false);
  assert.equal(plainTextOf(faqAnswer), "Baris satu Baris **dua**");
});

test("regresi FAQ: jawaban teks kaya tersanitasi tetap dirender", () => {
  assert.equal(
    isSafeRichHtml("<p>Daftar syarat:</p><ol><li>Satu</li><li>Dua</li></ol>"),
    true,
  );
});

test("regresi: nilai berbahaya pada Berita/FAQ tidak pernah dirender mentah", () => {
  for (const value of [
    "<p onclick=\"steal()\">Berita</p>",
    "<script>fetch('//evil')</script>",
    '<p><a href="javascript:void(0)">klik</a></p>',
    "<iframe src=\"https://evil\"></iframe><p>teks</p>",
  ]) {
    assert.equal(isSafeRichHtml(value), false, `harus ditolak: ${value}`);
  }
});
