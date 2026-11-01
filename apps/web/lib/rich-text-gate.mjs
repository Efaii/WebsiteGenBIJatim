/*
 * Gerbang teks kaya bebas-DOM (T09 / issue #123).
 *
 * Dipisahkan dari `rich-text.ts` karena dua alasan:
 *
 * 1. Gerbang render dipakai oleh SERVER COMPONENT (Berita, FAQ, Program Kerja),
 *    tempat `document` tidak ada. Karena itu ia tidak boleh bergantung pada DOM.
 * 2. Berkas `.mjs` dapat diuji langsung dengan `node --test` tanpa build, sama
 *    seperti `program-presentation.mjs` dan `proker-order.mjs`.
 *
 * `rich-text.ts` memakai modul ini untuk gerbang render dan menambahkan bagian
 * yang memang butuh DOM (sanitasi HTML tempelan/editor).
 *
 * Server tetap menyaring ulang sebelum menyimpan
 * (`apps/api/src/lib/rich-text.ts`), jadi gerbang ini adalah sabuk pengaman,
 * bukan pengganti sanitizer server.
 */

/* ------------------------------------------------------------------------- */
/* Allowlist bersama                                                          */
/* ------------------------------------------------------------------------- */

export const ALLOWED_TAGS = [
  "p",
  "br",
  "strong",
  "em",
  "u",
  "s",
  "ul",
  "ol",
  "li",
  "h2",
  "h3",
  "blockquote",
  "a",
];

const ALLOWED_TAG_SET = new Set(ALLOWED_TAGS);

/** Tag tanpa isi (tidak boleh punya pasangan penutup). */
const VOID_TAGS = new Set(["br"]);

/*
 * Alias dinormalkan SEBELUM allowlist diperiksa supaya `<b>`/`<i>`/`<h1>` dari
 * Word tidak jatuh ke cabang "tag tak dikenal" dan kehilangan penekanannya.
 */
const TAG_ALIAS = { b: "strong", i: "em", h1: "h2" };

/*
 * Skema tautan yang boleh: hanya absolut dan eksplisit. Skema relatif,
 * `javascript:`, `data:`, dan `vbscript:` tidak pernah lolos.
 */
const SAFE_HREF = /^(?:https?:\/\/|mailto:)[^\s<>"']*$/i;

/**
 * Uji BENTUK, bukan uji keamanan: setiap urutan mirip tag dianggap "berbentuk
 * HTML", termasuk tag yang tidak diizinkan seperti `<script>`. Nilai berbahaya
 * tetap "berbentuk HTML" dan ditolak di `isSafeRichHtml` oleh allowlist tag,
 * allowlist atribut, dan pemeriksaan keseimbangan.
 *
 * Sengaja TIDAK memakai daftar tag yang diizinkan: daftar itu milik
 * `isSafeRichHtml`, dan memakainya di sini membuat `isRichHtml` diam-diam
 * sekaligus menjawab pertanyaan keamanan.
 */
const RICH_TAG_PATTERN = /<\/?[a-z][\s\S]*>/i;

/* ------------------------------------------------------------------------- */
/* Deteksi bentuk                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Apakah string ini berbentuk HTML teks kaya (bukan prosa biasa)?
 *
 * Ini HANYA memilih jalur render. Ia tidak menyatakan konten aman: nilai
 * berbahaya seperti `<script>` juga "berbentuk HTML" dan tetap harus ditolak
 * `isSafeRichHtml`.
 *
 * @param {string} value
 * @returns {boolean}
 */
export const isRichHtml = (value) => RICH_TAG_PATTERN.test(value);

/* ------------------------------------------------------------------------- */
/* Helper teks polos                                                         */
/* ------------------------------------------------------------------------- */

/**
 * Escape untuk penyisipan ke HTML.
 * @param {string} value
 * @returns {string}
 */
export const escapeHtml = (value) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Teks polos lama (paragraf dipisah baris kosong) menjadi HTML paragraf.
 * Setiap bagian di-escape; baris tunggal menjadi `<br>`.
 *
 * @param {string} content
 * @returns {string}
 */
export const plainTextToEditorHtml = (content) =>
  content
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");

/**
 * Teks polos untuk validasi dan hitungan karakter.
 * @param {string} html
 * @returns {string}
 */
export const plainTextOf = (html) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();

/* ------------------------------------------------------------------------- */
/* Gerbang render: struktur konservatif tanpa DOM                            */
/* ------------------------------------------------------------------------- */

/*
 * Rujukan karakter (numerik maupun named) didekode SEBELUM skema diperiksa.
 * Tanpa langkah ini, `href="&#106;avascript:alert(1)"` tampak aman bagi regex
 * padahal browser mendekodenya menjadi skema berbahaya.
 */
const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  colon: ":",
  tab: "\t",
  newline: "\n",
};

const decodeEntities = (value) =>
  value.replace(/&(#x?[0-9a-f]+|[a-z]+);?/gi, (match, body) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const digits = isHex ? body.slice(2) : body.slice(1);
      const code = Number.parseInt(digits, isHex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });

/*
 * Karakter kontrol dan spasi tak terlihat dibuang sebelum skema diperiksa:
 * `java\tscript:` dan `java\nscript:` adalah trik klasik untuk melewati
 * pemeriksaan berbasis regex baris-tunggal.
 *
 * Directive `no-control-regex` dihapus: aturannya tidak aktif untuk berkas ini,
 * jadi directive-nya hanya menjadi peringatan "unused eslint-disable". Karakter
 * kontrol di sini memang disengaja — itulah yang sedang dibersihkan.
 */
const stripObfuscation = (value) =>
  decodeEntities(value)
    .replace(/[\u0000-\u0020\u007f\u00a0\u2028\u2029\ufeff]/g, "")
    .toLowerCase();

/**
 * Apakah sebuah href boleh dipakai?
 * @param {string} href
 * @returns {boolean}
 */
export const isSafeHref = (href) => {
  const cleaned = stripObfuscation(href);
  if (cleaned.length === 0) return false;
  return SAFE_HREF.test(cleaned);
};

/*
 * Baca atribut dengan sadar-kutip: nilai boleh memuat spasi (mis.
 * `rel="noopener noreferrer"`), jadi pemisahan naive pada spasi akan salah.
 */
const readAttributes = (raw) => {
  /** @type {Array<{ name: string, value: string }>} */
  const attributes = [];
  let index = 0;
  while (index < raw.length) {
    while (index < raw.length && /\s/.test(raw[index])) index += 1;
    if (index >= raw.length) break;
    const nameStart = index;
    while (index < raw.length && /[a-zA-Z0-9_:.-]/.test(raw[index])) index += 1;
    const name = raw.slice(nameStart, index).toLowerCase();
    if (name.length === 0) return { ok: false };
    while (index < raw.length && /\s/.test(raw[index])) index += 1;
    let value = "";
    if (raw[index] === "=") {
      index += 1;
      while (index < raw.length && /\s/.test(raw[index])) index += 1;
      const quote = raw[index];
      if (quote === '"' || quote === "'") {
        index += 1;
        const valueStart = index;
        while (index < raw.length && raw[index] !== quote) index += 1;
        if (index >= raw.length) return { ok: false };
        value = raw.slice(valueStart, index);
        index += 1;
      } else {
        const valueStart = index;
        while (index < raw.length && !/\s/.test(raw[index])) index += 1;
        value = raw.slice(valueStart, index);
      }
    }
    attributes.push({ name, value });
  }
  return { ok: true, attributes };
};

/**
 * Baca seluruh token tag. `null` berarti sintaksisnya tidak dapat dipercaya.
 * @param {string} value
 * @returns {Array<{ name: string, closing: boolean, selfClosing: boolean, attributes: string }> | null}
 */
const readTagTokens = (value) => {
  /** @type {Array<{ name: string, closing: boolean, selfClosing: boolean, attributes: string }>} */
  const tokens = [];
  let index = 0;
  while (index < value.length) {
    const open = value.indexOf("<", index);
    if (open === -1) break;
    const close = value.indexOf(">", open);
    if (close === -1) return null;
    // `<` kedua sebelum `>` berarti token rusak (mis. `<p <strong>`).
    const nested = value.indexOf("<", open + 1);
    if (nested !== -1 && nested < close) return null;

    let body = value.slice(open + 1, close).trim();
    let closing = false;
    if (body.startsWith("/")) {
      closing = true;
      body = body.slice(1).trim();
    }
    let selfClosing = false;
    if (!closing && body.endsWith("/")) {
      selfClosing = true;
      body = body.slice(0, -1).trim();
    }
    const nameMatch = /^([a-zA-Z][a-zA-Z0-9]*)/.exec(body);
    if (!nameMatch) return null;
    const name = nameMatch[1].toLowerCase();
    tokens.push({
      name,
      closing,
      selfClosing,
      attributes: body.slice(nameMatch[1].length).trim(),
    });
    index = close + 1;
  }
  return tokens;
};

/**
 * Verifikasi keseimbangan tag dengan pemulihan ala browser.
 *
 * Tag penutup yang tidak cocok dengan tag teratas ditolak, KECUALI tag itu
 * memang sedang terbuka (browser menutup yang di tengah secara implisit).
 * Tag yang masih terbuka di akhir dokumen dianggap sah karena browser
 * menutupnya sendiri; menolaknya hanya akan membuat konten benar tampil sebagai
 * markup mentah.
 *
 * @param {Array<{ name: string, closing: boolean, selfClosing: boolean }>} tokens
 * @returns {boolean}
 */
const isBalanced = (tokens) => {
  /** @type {string[]} */
  const stack = [];
  for (const token of tokens) {
    if (token.closing) {
      const position = stack.lastIndexOf(token.name);
      if (position === -1) return false;
      stack.length = position;
      continue;
    }
    if (VOID_TAGS.has(token.name) || token.selfClosing) continue;
    stack.push(token.name);
  }
  return true;
};

/** Atribut yang boleh ada pada `<a>`; selebihnya membatalkan nilai. */
const isSafeAnchorAttributes = (raw) => {
  const parsed = readAttributes(raw);
  if (!parsed.ok) return false;
  let hasHref = false;
  for (const attribute of parsed.attributes) {
    if (attribute.name === "href") {
      if (!isSafeHref(attribute.value)) return false;
      hasHref = true;
      continue;
    }
    /*
     * `rel` diterima karena sanitizer server menambahkannya sendiri; nilainya
     * tidak memengaruhi keamanan dan tidak dirender sebagai atribut tambahan
     * oleh pemanggil. `target` dan `style` sengaja ditolak.
     */
    if (attribute.name === "rel") continue;
    return false;
  }
  return hasHref;
};

/**
 * Gerbang render publik.
 *
 * Hanya `true` bila:
 * - ada minimal satu tag teks kaya yang dikenal;
 * - setiap token tag dapat dibaca (sintaksis tidak rusak);
 * - setiap tag ada di allowlist, dengan alias dinormalkan lebih dulu;
 * - tag selain `<a>` tidak membawa atribut apa pun;
 * - `<a>` hanya membawa `href` berskema aman (setelah entitas dan karakter
 *   kontrol didekode) dan opsional `rel`;
 * - susunan tag seimbang.
 *
 * Apa pun selain itu → `false`, dan pemanggil merender teks polos yang
 * di-escape React. Nilai `false` TIDAK berarti konten berbahaya; ia berarti
 * "jangan merender mentah".
 *
 * @param {string} value
 * @returns {boolean}
 */
export const isSafeRichHtml = (value) => {
  if (!value || !isRichHtml(value)) return false;
  const tokens = readTagTokens(value);
  if (!tokens || tokens.length === 0) return false;

  for (const token of tokens) {
    const name = TAG_ALIAS[token.name] ?? token.name;
    if (!ALLOWED_TAG_SET.has(name)) return false;
    if (token.closing) {
      if (token.attributes.length > 0) return false;
      continue;
    }
    if (name === "a") {
      if (!isSafeAnchorAttributes(token.attributes)) return false;
      continue;
    }
    if (token.attributes.length > 0) return false;
  }
  return isBalanced(tokens);
};
