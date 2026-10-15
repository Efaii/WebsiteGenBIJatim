/**
 * Logika murni alur pratinjau & kelengkapan Berita (#127).
 *
 * Dipisahkan dari komponen React supaya bisa diuji tanpa DOM/browser, mengikuti
 * pola `news-pagination.mjs`. Modul ini TIDAK memanggil API dan tidak menyimpan
 * state: ia hanya menjawab pertanyaan "boleh/tidak pratinjau sekarang" dan
 * "apa saja yang masih kurang". Server tetap otoritas sebenarnya.
 */

/** Ambang teks yang disamakan dengan kontrak kanonik `newsWriteSchema`. */
export const NEWS_LIMITS = {
  title: 160,
  author: 120,
  excerpt: 280,
};

/**
 * Field yang dibandingkan untuk menentukan "ada perubahan belum disimpan".
 * Kunci harus sama dengan state formulir NewsForm.
 */
const DIRTY_KEYS = ["title", "author", "category", "excerpt", "content"];

const sameText = (left, right) => {
  const a = typeof left === "string" ? left : left == null ? "" : String(left);
  const b = typeof right === "string" ? right : right == null ? "" : String(right);
  return a === b;
};

/**
 * Apakah formulir punya perubahan yang belum disimpan dibanding `baseline`.
 *
 * Cover dibandingkan lewat `pickedCover` (berkas baru yang dipilih pengguna):
 * begitu ada berkas baru, formulir dianggap kotor karena mengunggahnya mengubah
 * gambar utama Berita.
 *
 * @param {Record<string, unknown>} baseline nilai tersimpan dari server
 * @param {Record<string, unknown>} current  nilai formulir saat ini
 * @param {boolean} [pickedCover] apakah pengguna memilih cover baru
 * @returns {boolean}
 */
export const isNewsDraftDirty = (baseline, current, pickedCover = false) => {
  if (pickedCover) return true;
  return DIRTY_KEYS.some((key) => !sameText(baseline?.[key], current?.[key]));
};

/** Niat pratinjau untuk keadaan formulir saat ini. */
export const NEWS_PREVIEW_INTENT = {
  /** Belum pernah disimpan: pratinjau butuh draft dulu (pratinjau ≠ simpan). */
  SAVE_FIRST: "SAVE_FIRST",
  /** Sudah tersimpan dan tidak ada perubahan: langsung buka pratinjau. */
  OPEN: "OPEN",
  /** Ada perubahan belum disimpan: tawarkan simpan draft dulu. */
  SAVE_DRAFT_AND_PREVIEW: "SAVE_DRAFT_AND_PREVIEW",
};

/**
 * @param {{editing: boolean, dirty: boolean}} input
 * @returns {string} salah satu nilai `NEWS_PREVIEW_INTENT`
 */
export const newsPreviewIntent = ({ editing, dirty }) => {
  if (!editing) return NEWS_PREVIEW_INTENT.SAVE_FIRST;
  return dirty
    ? NEWS_PREVIEW_INTENT.SAVE_DRAFT_AND_PREVIEW
    : NEWS_PREVIEW_INTENT.OPEN;
};

/** Penjaga: niat pratinjau tidak pernah mengizinkan submit/publish. */

export const NEWS_PREVIEW_INTENT_TEXT = {
  SAVE_FIRST:
    "Simpan draft dulu sebelum membuka pratinjau: Berita yang belum tersimpan belum punya alamat pratinjau.",
  SAVE_DRAFT_AND_PREVIEW:
    "Ada perubahan yang belum disimpan. Pratinjau menampilkan versi tersimpan, bukan ketikan terbaru Anda.",
  OPEN:
    "Pratinjau menampilkan versi tersimpan terakhir. Pratinjau tidak pernah mengajukan atau menerbitkan Berita.",
};

/**
 * Teks niat pratinjau dengan fallback jujur (tidak pernah kosong).
 * @param {string} intent
 * @returns {string}
 */
export const newsPreviewIntentText = (intent) =>
  NEWS_PREVIEW_INTENT_TEXT[intent] ?? NEWS_PREVIEW_INTENT_TEXT.OPEN;

/** Alamat pratinjau terautentikasi untuk satu Berita tersimpan. */
export const newsPreviewHref = (id) =>
  `/admin/berita/${encodeURIComponent(id)}/pratinjau`;

/**
 * Kelengkapan syarat terbit (server menegakkan hal yang sama saat menerbitkan:
 * excerpt, isi, kategori, dan satu cover harus ada).
 *
 * Dipakai sebagai daftar "masih kurang" yang jujur di editor dan untuk
 * menonaktifkan tombol pengajuan supaya penulis tidak mengirim pengajuan yang
 * pasti gagal diterbitkan Admin.
 *
 * @param {{title?: unknown, excerpt?: unknown, content?: unknown, category?: unknown, hasCover?: boolean}} draft
 * @returns {Array<{field: string, message: string}>}
 */
export const newsSubmitGaps = (draft = {}) => {
  const text = (value) =>
    typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
  const gaps = [];
  if (!text(draft.title)) gaps.push({ field: "title", message: "Judul belum diisi." });
  if (!text(draft.excerpt)) gaps.push({ field: "excerpt", message: "Ringkasan belum diisi." });
  if (!text(draft.content)) gaps.push({ field: "content", message: "Isi berita belum diisi." });
  if (!draft.category) gaps.push({ field: "category", message: "Kategori belum dipilih." });
  if (draft.hasCover !== true)
    gaps.push({ field: "cover", message: "Gambar utama belum diunggah." });
  return gaps;
};

/** Label ringkas untuk daftar kekurangan di atas. */
export const newsSubmitGapText = (supportsSubmission) =>
  supportsSubmission
    ? "Semua syarat terbit sudah lengkap."
    : "Lengkapi dulu sebelum diajukan ke Admin Global.";

/**
 * Verifikasi klien sebelum menyimpan (bentuk minimal, bukan pengganti validasi
 * server): judul wajib, dan panjang tidak melebihi kontrak kanonik.
 *
 * @param {{title?: unknown, author?: unknown, excerpt?: unknown}} draft
 * @returns {Array<{field: string, message: string}>}
 */
export const newsDraftIssues = (draft = {}) => {
  const issues = [];
  const title = typeof draft.title === "string" ? draft.title.trim() : "";
  if (!title) issues.push({ field: "title", message: "Judul wajib diisi." });
  else if (title.length > NEWS_LIMITS.title)
    issues.push({
      field: "title",
      message: `Judul maksimal ${NEWS_LIMITS.title} karakter.`,
    });
  const author = typeof draft.author === "string" ? draft.author.trim() : "";
  if (author.length > NEWS_LIMITS.author)
    issues.push({
      field: "author",
      message: `Nama penerbit maksimal ${NEWS_LIMITS.author} karakter.`,
    });
  const excerpt = typeof draft.excerpt === "string" ? draft.excerpt.trim() : "";
  if (excerpt.length > NEWS_LIMITS.excerpt)
    issues.push({
      field: "excerpt",
      message: `Ringkasan maksimal ${NEWS_LIMITS.excerpt} karakter.`,
    });
  return issues;
};

/**
 * Ringkasan galat ber-anchor: pesan membawa id field yang bisa difokuskan,
 * sehingga ringkasan galat dapat ditautkan ke kolomnya (aksesibilitas).
 *
 * @param {Array<{field: string, message: string}>} issues
 * @param {Record<string, string>} anchorByField
 * @returns {Array<{field: string, message: string, anchor: string}>}
 */
export const newsErrorSummary = (issues, anchorByField = {}) =>
  (issues ?? []).map((issue) => ({
    field: issue.field,
    message: issue.message,
    anchor: anchorByField[issue.field] ?? issue.field,
  }));
