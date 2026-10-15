import assert from "node:assert/strict";
import test from "node:test";
import {
  escapeHtml,
  isRichHtml,
  plainTextToEditorHtml,
} from "./rich-text-gate.mjs";

/*
 * Penyiapan konten lama untuk editor (T09 / issue #123) — bagian 2.
 *
 * Yang diuji di sini adalah jalur BEBAS DOM, yang juga merupakan perilaku
 * `contentToEditorHtml` saat `document` tidak tersedia (render server) dan
 * fallback-nya. Sanitasi DOM untuk tempelan Word diuji pada verifikasi browser;
 * yang dapat dijamin tanpa DOM adalah bahwa teks polos tidak pernah berubah
 * menjadi markup yang dapat dieksekusi.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

test("teks polos menjadi paragraf, bukan markdown dan bukan HTML mentah", () => {
  assert.equal(plainTextToEditorHtml("Satu paragraf"), "<p>Satu paragraf</p>");
  assert.equal(
    plainTextToEditorHtml("Paragraf satu\n\nParagraf dua"),
    "<p>Paragraf satu</p><p>Paragraf dua</p>",
  );
  /* Baris tunggal di dalam satu paragraf menjadi <br>, bukan paragraf baru. */
  assert.equal(plainTextToEditorHtml("Baris satu\nBaris dua"), "<p>Baris satu<br>Baris dua</p>");
});

test("teks polos yang mengandung markup di-escape, bukan dirender", () => {
  /*
   * Contoh penting: FAQ lama menyimpan jawaban dengan penanda **tebal** dan
   * beberapa jawaban memuat contoh tag secara literal. Keduanya harus tampil
   * sebagai teks, bukan dieksekusi.
   */
  assert.equal(
    plainTextToEditorHtml("Gunakan <b>tebal</b> untuk menekankan"),
    "<p>Gunakan &lt;b&gt;tebal&lt;/b&gt; untuk menekankan</p>",
  );
  assert.equal(
    plainTextToEditorHtml("Contoh: <script>alert(1)</script>"),
    "<p>Contoh: &lt;script&gt;alert(1)&lt;/script&gt;</p>",
  );
  assert.equal(
    plainTextToEditorHtml("Penanda **tebal** tetap apa adanya"),
    "<p>Penanda **tebal** tetap apa adanya</p>",
  );
});

test("escapeHtml hanya untuk tiga karakter berbahaya", () => {
  assert.equal(escapeHtml("<>&"), "&lt;&gt;&amp;");
  assert.equal(escapeHtml("kutip \" dan '"), "kutip \" dan '");
});

test("daftar bernomor manual legacy tetap berbentuk teks, bukan daftar HTML", () => {
  const legacy = "1. Poin pertama\n2. Poin kedua";
  // Bentuknya bukan HTML teks kaya, jadi editor menerimanya sebagai teks polos;
  // angka aslinya tetap utuh dan tidak ditafsirkan ulang.
  assert.equal(isRichHtml(legacy), false);
  assert.equal(plainTextToEditorHtml(legacy), "<p>1. Poin pertama<br>2. Poin kedua</p>");
});
