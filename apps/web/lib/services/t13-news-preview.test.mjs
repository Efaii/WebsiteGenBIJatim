import assert from "node:assert/strict";
import test from "node:test";
import {
  NEWS_LIMITS,
  NEWS_PREVIEW_INTENT,
  isNewsDraftDirty,
  newsDraftIssues,
  newsErrorSummary,
  newsPreviewHref,
  newsPreviewIntent,
  newsPreviewIntentText,
  newsSubmitGapText,
  newsSubmitGaps,
} from "./news-preview.mjs";

/*
 * T13 / issue #127 — alur pratinjau & kepemilikan Berita di sisi web.
 *
 * Logika murni (tanpa React/DOM/API). Uji ini TIDAK dijalankan pada tahap ini;
 * pendaftarannya di runner web dilakukan koordinator agar tidak ada dua penulis
 * pada `apps/web/package.json` sekaligus.
 */

// ---------------------------------------------------------------------------
// 1. Perubahan belum disimpan (#65)
// ---------------------------------------------------------------------------

const saved = {
  title: "Judul",
  author: "Penulis",
  category: "KEGIATAN",
  excerpt: "Ringkasan",
  content: "<p>Isi</p>",
};

test("formulir bersih saat nilai sama persis dengan versi tersimpan", () => {
  assert.equal(isNewsDraftDirty(saved, { ...saved }), false);
});

test("setiap kolom yang berubah menandai formulir kotor", () => {
  for (const key of ["title", "author", "category", "excerpt", "content"]) {
    assert.equal(
      isNewsDraftDirty(saved, { ...saved, [key]: "berubah" }),
      true,
      `${key} harus menandai belum disimpan`,
    );
  }
});

test("cover baru yang dipilih selalu menandai formulir kotor", () => {
  assert.equal(isNewsDraftDirty(saved, { ...saved }, true), true);
});

test("nilai kosong dan null dibandingkan setara supaya tidak ada kotor palsu", () => {
  assert.equal(
    isNewsDraftDirty(
      { title: "", category: null, excerpt: "", content: "" },
      { title: "", category: "", excerpt: "", content: "" },
    ),
    false,
  );
  // Kategori null di server vs "(pilih kategori)" di formulir tetap setara.
  assert.equal(
    isNewsDraftDirty({ category: null }, { category: "" }),
    false,
  );
});

test("menghapus isi yang tadinya ada tetap terdeteksi sebagai perubahan", () => {
  assert.equal(isNewsDraftDirty({ excerpt: "Ada" }, { excerpt: "" }), true);
});

// ---------------------------------------------------------------------------
// 2. Niat pratinjau (#64/#65): pratinjau tidak pernah submit/publish
// ---------------------------------------------------------------------------

test("draft baru harus disimpan dulu sebelum pratinjau", () => {
  assert.equal(
    newsPreviewIntent({ editing: false, dirty: false }),
    NEWS_PREVIEW_INTENT.SAVE_FIRST,
  );
  assert.equal(
    newsPreviewIntent({ editing: false, dirty: true }),
    NEWS_PREVIEW_INTENT.SAVE_FIRST,
  );
});

test("tersimpan tanpa perubahan langsung membuka pratinjau", () => {
  assert.equal(
    newsPreviewIntent({ editing: true, dirty: false }),
    NEWS_PREVIEW_INTENT.OPEN,
  );
});

test("perubahan belum disimpan menawarkan simpan draft lalu pratinjau", () => {
  assert.equal(
    newsPreviewIntent({ editing: true, dirty: true }),
    NEWS_PREVIEW_INTENT.SAVE_DRAFT_AND_PREVIEW,
  );
});

test("teks niat selalu ada dan menyebut pratinjau tidak menerbitkan", () => {
  for (const intent of Object.values(NEWS_PREVIEW_INTENT)) {
    const text = newsPreviewIntentText(intent);
    assert.equal(typeof text, "string");
    assert.ok(text.length > 0, `${intent} harus punya teks`);
  }
  assert.match(
    newsPreviewIntentText(NEWS_PREVIEW_INTENT.OPEN),
    /tidak pernah mengajukan atau menerbitkan/,
  );
  assert.match(
    newsPreviewIntentText(NEWS_PREVIEW_INTENT.SAVE_DRAFT_AND_PREVIEW),
    /belum disimpan/,
  );
  // Niat tak dikenal jatuh ke teks jujur, bukan string kosong.
  assert.equal(newsPreviewIntentText("TIDAK_DIKENAL"), newsPreviewIntentText("OPEN"));
});

test("alamat pratinjau selalu halaman admin terautentikasi, bukan permukaan publik", () => {
  const href = newsPreviewHref("news-1");
  assert.equal(href, "/admin/berita/news-1/pratinjau");
  assert.ok(href.startsWith("/admin/"), "pratinjau tidak boleh di /news");
  // Id di-encode supaya tidak bisa menyuntikkan segmen path tambahan.
  assert.equal(
    newsPreviewHref("a/../../news"),
    "/admin/berita/a%2F..%2F..%2Fnews/pratinjau",
  );
});

// ---------------------------------------------------------------------------
// 3. Syarat terbit dan kekurangan yang jujur
// ---------------------------------------------------------------------------

const complete = {
  title: "Judul",
  excerpt: "Ringkasan",
  content: "<p>Isi</p>",
  category: "KEGIATAN",
  hasCover: true,
};

test("draft lengkap tidak punya kekurangan", () => {
  assert.deepEqual(newsSubmitGaps(complete), []);
  assert.match(newsSubmitGapText(true), /lengkap/);
});

test("setiap syarat terbit yang hilang dilaporkan terpisah", () => {
  assert.deepEqual(
    newsSubmitGaps({ ...complete, title: "" }).map((gap) => gap.field),
    ["title"],
  );
  assert.deepEqual(
    newsSubmitGaps({ ...complete, excerpt: "   " }).map((gap) => gap.field),
    ["excerpt"],
  );
  assert.deepEqual(
    newsSubmitGaps({ ...complete, category: null }).map((gap) => gap.field),
    ["category"],
  );
  assert.deepEqual(
    newsSubmitGaps({ ...complete, hasCover: false }).map((gap) => gap.field),
    ["cover"],
  );
});

test("isi teks kaya kosong dihitung kosong walau ada markup", () => {
  assert.deepEqual(
    newsSubmitGaps({ ...complete, content: "<p></p><br/>" }).map((g) => g.field),
    ["content"],
  );
  assert.deepEqual(newsSubmitGaps({ ...complete, content: "<p>Ada isi</p>" }), []);
});

test("daftar kekurangan menyebut pesan yang bisa dibaca operator", () => {
  for (const gap of newsSubmitGaps({})) {
    assert.equal(typeof gap.message, "string");
    assert.match(gap.message, /belum/i);
  }
});

// ---------------------------------------------------------------------------
// 4. Validasi bentuk sebelum menyimpan
// ---------------------------------------------------------------------------

test("judul wajib diisi sebelum menyimpan", () => {
  assert.deepEqual(newsDraftIssues({ title: "  " }).map((i) => i.field), ["title"]);
  assert.deepEqual(newsDraftIssues({ title: "Judul" }), []);
});

test("panjang melebihi kontrak kanonik ditolak di klien juga", () => {
  assert.deepEqual(
    newsDraftIssues({ title: "x".repeat(NEWS_LIMITS.title + 1) }).map((i) => i.field),
    ["title"],
  );
  assert.deepEqual(
    newsDraftIssues({ title: "Ok", author: "x".repeat(NEWS_LIMITS.author + 1) }).map(
      (i) => i.field,
    ),
    ["author"],
  );
  assert.deepEqual(
    newsDraftIssues({ title: "Ok", excerpt: "x".repeat(NEWS_LIMITS.excerpt + 1) }).map(
      (i) => i.field,
    ),
    ["excerpt"],
  );
  // Tepat pada batas masih sah.
  assert.deepEqual(
    newsDraftIssues({
      title: "x".repeat(NEWS_LIMITS.title),
      author: "y".repeat(NEWS_LIMITS.author),
      excerpt: "z".repeat(NEWS_LIMITS.excerpt),
    }),
    [],
  );
});

// ---------------------------------------------------------------------------
// 5. Ringkasan galat terfokus yang menautkan kolomnya (#78)
// ---------------------------------------------------------------------------

test("setiap galat ringkasan menautkan id kontrol yang bisa difokuskan", () => {
  const summary = newsErrorSummary(
    [{ field: "title", message: "Judul wajib diisi." }],
    { title: "news-title" },
  );
  assert.deepEqual(summary, [
    { field: "title", message: "Judul wajib diisi.", anchor: "news-title" },
  ]);
});

test("field tanpa pemetaan memakai namanya sendiri sebagai anchor, bukan undefined", () => {
  assert.deepEqual(
    newsErrorSummary([{ field: "content", message: "Isi belum ada." }]),
    [{ field: "content", message: "Isi belum ada.", anchor: "content" }],
  );
  assert.deepEqual(newsErrorSummary([]), []);
  assert.deepEqual(newsErrorSummary(undefined), []);
});

test("setiap kolom formulir Berita punya anchor unik (kontrak id form)", () => {
  const anchorByField = {
    title: "news-title",
    author: "news-author",
    category: "news-category",
    excerpt: "news-excerpt",
    content: "news-content",
    cover: "news-cover",
  };
  const anchors = Object.values(anchorByField);
  assert.equal(new Set(anchors).size, anchors.length);
  // Field yang bisa dilaporkan `newsDraftIssues` dan `newsSubmitGaps` semuanya
  // punya anchor, supaya tidak ada butir ringkasan yang tidak bisa diklik.
  const reportable = new Set([
    ...newsDraftIssues({ title: "" }).map((i) => i.field),
    ...newsSubmitGaps({}).map((g) => g.field),
  ]);
  for (const field of reportable) {
    assert.ok(anchorByField[field], `field ${field} belum punya anchor`);
  }
});
