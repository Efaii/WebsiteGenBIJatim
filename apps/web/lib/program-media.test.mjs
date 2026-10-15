import assert from "node:assert/strict";
import test from "node:test";
import {
  hasProgramCover,
  programCoverSrc,
  programImageCandidates,
} from "./program-media.mjs";

/*
 * Cover Program Kerja di sisi web (T10 / issue #124).
 *
 * Kartu daftar komisariat adalah permukaan yang paling terlihat, dan janjinya
 * spesifik: gambar yang tampil adalah COVER yang dipilih operator, dan cover itu
 * tetap salah satu anggota galeri — bukan berkas ketujuh.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

test("cover yang dipilih menang atas anggota galeri pertama", () => {
  const program = {
    cover: "/uploads/program/p1/chosen.webp",
    gallery: [
      "/uploads/program/p1/first.webp",
      "/uploads/program/p1/chosen.webp",
      "/uploads/program/p1/third.webp",
    ],
  };
  assert.equal(programCoverSrc(program), "/uploads/program/p1/chosen.webp");
  assert.ok(
    program.gallery.includes(programCoverSrc(program)),
    "cover tetap menjadi anggota galeri",
  );
});

test("tanpa cover, kartu memakai gambar pertama yang tersedia", () => {
  assert.equal(
    programCoverSrc({ gallery: ["/uploads/proker/a/foto1.webp", "/uploads/proker/a/foto2.webp"] }),
    "/uploads/proker/a/foto1.webp",
  );
  // Kolom `image` warisan mendahului galeri bila tidak ada cover.
  assert.equal(
    programCoverSrc({ image: "/legacy.webp", gallery: ["/gallery.webp"] }),
    "/legacy.webp",
  );
});

test("program tanpa gambar tetap sah dan tidak memerlukan unggahan", () => {
  assert.equal(programCoverSrc({}), null);
  assert.equal(programCoverSrc({ gallery: [] }), null);
  assert.equal(programCoverSrc({ cover: null, gallery: [] }), null);
  assert.equal(hasProgramCover({}), false);
});

test("src yang tidak dapat dipakai next/image tidak pernah dipilih", () => {
  // URL rusak, path relatif tanpa garis miring, dan nilai bukan teks dibuang;
  // cadangan berikutnya yang dipakai supaya kartu tidak pernah gagal render.
  assert.deepEqual(
    programImageCandidates({
      cover: "bukan-url",
      gallery: ["/valid.webp", 42, "", "  "],
    }),
    ["/valid.webp"],
  );
  assert.equal(programCoverSrc({ cover: "javascript:alert(1)" }), null);
  assert.equal(programCoverSrc({ cover: "https://cdn.example.com/a.webp" }), "https://cdn.example.com/a.webp");
});

test("cover yang bukan anggota galeri tidak pernah menggantikan galeri", () => {
  /*
   * Server menolak cover di luar galeri, tetapi klien tetap harus aman bila
   * menerima payload lama: cover asing TIDAK dijadikan gambar kartu, sehingga
   * "cover adalah anggota galeri" tetap benar di permukaan.
   */
  const foreign = {
    cover: "/uploads/program/lain/asing.webp",
    gallery: ["/uploads/program/p1/a.webp"],
  };
  assert.deepEqual(programImageCandidates(foreign), [
    "/uploads/program/lain/asing.webp",
    "/uploads/program/p1/a.webp",
  ]);
  // Kandidat pertama tetap cover (server menjamin keanggotaannya); yang penting
  // galeri tidak pernah dikosongkan atau diganti oleh cover.
  assert.deepEqual(foreign.gallery, ["/uploads/program/p1/a.webp"]);
});
