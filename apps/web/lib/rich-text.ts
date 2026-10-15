/*
 * Utilitas teks kaya (sisi web).
 *
 * Editor admin (isi Berita, jawaban FAQ, dan KPI/Target–Dampak–Evaluasi Program
 * Kerja) menyimpan HTML sederhana: paragraf, tebal, miring, garis bawah, coret,
 * daftar, judul, kutipan, dan tautan.
 *
 * DUA LAPIS, DUA PERAN — jangan tertukar:
 *
 * 1. GERBANG RENDER (`isSafeRichHtml`, `isRichHtml`, `plainTextOf`) hidup di
 *    `rich-text-gate.mjs`: bebas DOM supaya dapat dipakai server component
 *    (Berita/FAQ/Program Kerja) dan diuji langsung dengan `node --test`.
 * 2. SANITASI EDITOR (`sanitizeEditorHtml`, `contentToEditorHtml`) ada di berkas
 *    ini karena butuh DOM. Ia membersihkan HTML yang akan MASUK ke editor:
 *    tempelan Word dan nilai lama dari database.
 *
 * Server tetap menyaring ulang sebelum menyimpan
 * (`apps/api/src/lib/rich-text.ts`), jadi keduanya sabuk pengaman.
 */

import {
  ALLOWED_TAGS,
  escapeHtml,
  isRichHtml,
  isSafeHref,
  isSafeRichHtml,
  plainTextOf,
  plainTextToEditorHtml,
} from "./rich-text-gate.mjs";

export {
  ALLOWED_TAGS,
  isRichHtml,
  isSafeHref,
  isSafeRichHtml,
  plainTextOf,
  plainTextToEditorHtml,
};

const ALLOWED_TAG_SET = new Set<string>(ALLOWED_TAGS);

/** Tag tanpa isi (tidak boleh punya pasangan penutup). */
const VOID_TAGS = new Set<string>(["br"]);

/*
 * Alias dinormalkan SEBELUM allowlist diperiksa supaya `<b>`/`<i>`/`<h1>` dari
 * Word tidak kehilangan penekanannya.
 */
const TAG_ALIAS: Record<string, string> = { b: "strong", i: "em", h1: "h2" };

/*
 * Tag yang isinya DIBUANG SELURUHNYA, bukan sekadar dilepas pembungkusnya.
 * Tanpa daftar ini, `<script>alert(1)</script>` akan menyisakan teks
 * "alert(1)" di dalam dokumen — terlihat seperti konten pengguna padahal itu
 * sampah skrip yang gagal dieksekusi.
 */
const DROP_SUBTREE_TAGS = new Set<string>([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "link",
  "meta",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "textarea",
  "select",
]);

/*
 * Tag blok yang dikenal dari tempelan Word: pembungkusnya diganti `<p>` supaya
 * struktur paragraf tetap terbaca, bukan menumpuk semua teks jadi satu baris.
 */
const BLOCK_FALLBACK = new Set<string>([
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "h4",
  "h5",
  "h6",
  "figure",
  "figcaption",
  "dl",
  "dt",
  "dd",
  "pre",
]);

/** Apakah lingkungan ini punya DOM (editor hanya hidup di browser)? */
const canUseDom = (): boolean =>
  typeof document !== "undefined" && typeof Node !== "undefined";

const wrappersForStyle = (style: string): string[] => {
  const wrappers: string[] = [];
  if (/font-weight:\s*(bold|[6-9]00)/i.test(style)) wrappers.push("strong");
  if (/font-style:\s*italic/i.test(style)) wrappers.push("em");
  if (/text-decoration[^;]*underline/i.test(style)) wrappers.push("u");
  if (/text-decoration[^;]*line-through/i.test(style)) wrappers.push("s");
  return wrappers;
};

const transformNode = (node: Node): Node[] => {
  if (node.nodeType === Node.TEXT_NODE) return [node.cloneNode(true)];
  if (node.nodeType !== Node.ELEMENT_NODE) return [];

  const element = node as Element;
  const rawTag = element.tagName.toLowerCase();

  /*
   * Subtree berbahaya dibuang UTUH, termasuk isinya. Melepas pembungkusnya
   * saja akan menyisakan teks skrip sebagai konten yang tampak seperti tulisan
   * pengguna.
   */
  if (DROP_SUBTREE_TAGS.has(rawTag)) return [];

  // Alias dinormalkan SEBELUM allowlist diperiksa (h1→h2, b→strong, i→em).
  const tag = TAG_ALIAS[rawTag] ?? rawTag;
  const children = Array.from(element.childNodes).flatMap(transformNode);

  const wrapWith = (content: Node[], wrappers: string[]): Node[] => {
    let wrapped = content;
    for (const wrapper of [...wrappers].reverse()) {
      const node = document.createElement(wrapper);
      wrapped.forEach((child) => node.appendChild(child));
      wrapped = [node];
    }
    return wrapped;
  };

  /*
   * Gaya teks dari Word (span/font/div/p/li ber-style) menjadi tag semantik.
   * Pembungkus PARAGRAF dipertahankan untuk `p`/`li` supaya pemisahan paragraf
   * hasil tempelan tidak hilang; `div`/`section` menjadi `<p>` baru karena di
   * Word keduanya memang berperan sebagai paragraf.
   */
  const wrappers = wrappersForStyle(element.getAttribute("style") ?? "");
  if (wrappers.length > 0) {
    if (tag === "p" || tag === "li") {
      const normalized = document.createElement(tag);
      wrapWith(children, wrappers).forEach((child) =>
        normalized.appendChild(child),
      );
      return [normalized];
    }
    if (tag === "div" || tag === "section") {
      const paragraph = document.createElement("p");
      wrapWith(children, wrappers).forEach((child) =>
        paragraph.appendChild(child),
      );
      return [paragraph];
    }
    if (!ALLOWED_TAG_SET.has(tag)) return wrapWith(children, wrappers);
    return wrapWith(children, wrappers);
  }

  if (!ALLOWED_TAG_SET.has(tag)) {
    if (BLOCK_FALLBACK.has(tag)) {
      const paragraph = document.createElement("p");
      children.forEach((child) => paragraph.appendChild(child));
      return [paragraph];
    }
    return children;
  }

  if (VOID_TAGS.has(tag)) return [document.createElement(tag)];

  const normalized = document.createElement(tag);
  if (tag === "a") {
    /*
     * Hanya href yang benar-benar berskema aman yang dipertahankan. Tautan
     * berbahaya kehilangan atributnya, sedangkan teksnya tetap tampil.
     */
    const href = (element.getAttribute("href") ?? "").trim();
    if (!isSafeHref(href)) return children;
    normalized.setAttribute("href", href);
  }
  children.forEach((child) => normalized.appendChild(child));
  return [normalized];
};

/**
 * Saring HTML tempelan/draf: hanya tag dan tautan yang aman.
 *
 * Hanya boleh dipanggil di lingkungan ber-DOM. Tanpa DOM, hasilnya adalah teks
 * yang di-escape — aman, dan editor memang hanya hidup di browser.
 */
export const sanitizeEditorHtml = (html: string): string => {
  if (!canUseDom()) return escapeHtml(html);
  const template = document.createElement("template");
  template.innerHTML = html;
  const container = document.createElement("div");
  Array.from(template.content.childNodes)
    .flatMap(transformNode)
    .forEach((child) => container.appendChild(child));
  return container.innerHTML;
};

/**
 * Konten tersimpan (teks polos lama atau HTML) menjadi HTML editor.
 *
 * HTML kandidat TIDAK pernah diserahkan apa adanya: ia melewati
 * `sanitizeEditorHtml` lebih dulu, sehingga nilai lama yang mengandung atribut
 * atau tag asing tidak masuk ke DOM editor dalam bentuk mentah.
 */
export const contentToEditorHtml = (content: string): string => {
  if (!content.trim()) return "";
  if (isRichHtml(content)) {
    if (!canUseDom()) return plainTextToEditorHtml(plainTextOf(content) || content);
    return sanitizeEditorHtml(content);
  }
  return plainTextToEditorHtml(content);
};
