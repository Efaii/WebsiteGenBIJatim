"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import { BTN_SMALL, FIELD_BASE } from "../../ui";
import { contentToEditorHtml, sanitizeEditorHtml } from "@/lib/rich-text";

const TOOLBAR_BUTTON =
  "inline-flex h-8 w-8 items-center justify-center rounded-thumb text-slate-600 transition-colors duration-200 hover:bg-genbi-light hover:text-genbi-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/50 disabled:pointer-events-none disabled:opacity-40";

const TOOLS: Array<{
  icon: typeof Bold;
  label: string;
  command: string;
  value?: string;
}> = [
  { icon: Bold, label: "Tebal", command: "bold" },
  { icon: Italic, label: "Miring", command: "italic" },
  { icon: Underline, label: "Garis bawah", command: "underline" },
  { icon: Strikethrough, label: "Coret", command: "strikeThrough" },
  { icon: Heading2, label: "Judul besar", command: "formatBlock", value: "h2" },
  { icon: Heading3, label: "Subjudul", command: "formatBlock", value: "h3" },
  {
    icon: Quote,
    label: "Kutipan",
    command: "formatBlock",
    value: "blockquote",
  },
  { icon: List, label: "Daftar poin", command: "insertUnorderedList" },
  { icon: ListOrdered, label: "Daftar nomor", command: "insertOrderedList" },
];

const EDITOR_CLASSES =
  "min-h-[180px] rounded-thumb border border-slate-300 bg-white px-3.5 py-3 text-sm leading-relaxed text-slate-900 outline-none transition focus:border-genbi-blue focus:ring-2 focus:ring-genbi-blue/20 [&_a]:text-genbi-blue [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-genbi-haze [&_blockquote]:pl-3 [&_blockquote]:italic [&_h2]:mt-2 [&_h2]:text-lg [&_h2]:font-bold [&_h3]:mt-2 [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5";

/** Blok daftar yang dikenal browser untuk perilaku Enter/sisip daftar. */
const LIST_TAGS = new Set(["UL", "OL", "LI"]);

/** Elemen daftar terdekat dari titik kursor, atau null. */
const closestList = (node: Node | null): HTMLElement | null => {
  let current: Node | null = node;
  while (current && current !== document.body) {
    if (current instanceof HTMLElement && LIST_TAGS.has(current.tagName))
      return current;
    current = current.parentNode;
  }
  return null;
};

/**
 * Item daftar tempat kursor berada, atau null.
 *
 * Dipakai hanya untuk menguji kekosongan item sebelum keluar dari daftar;
 * keputusan menyisipkan item tetap diserahkan ke `execCommand` bawaan browser
 * supaya riwayat undo tetap utuh.
 */
const currentListItem = (): HTMLLIElement | null => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const node = closestList(selection.getRangeAt(0).startContainer);
  if (!node) return null;
  return node.tagName === "LI" ? (node as HTMLLIElement) : null;
};

/**
 * Editor teks kaya bersama untuk isi Berita, jawaban FAQ, dan KPI/Target–
 * Dampak–Evaluasi Program Kerja (modul admin).
 *
 * Toolbar dasar (tebal, miring, daftar, judul, kutipan, tautan) plus tempelan
 * dari Word: gaya teks pada span (font-weight/font-style/underline) diubah
 * menjadi tag semantik, atribut dan skrip dibuang sebelum masuk editor.
 *
 * Perilaku daftar (kebutuhan "seperti pengolah kata"):
 * - Enter di dalam item berisi teks melanjutkan daftar dengan nomor/poin
 *   berikutnya — perilaku bawaan browser, jadi tidak ada penomoran manual yang
 *   dapat bentrok dengan riwayat undo;
 * - Enter pada item KOSONG keluar dari daftar dan kembali ke paragraf;
 * - memilih beberapa paragraf lalu menekan tombol daftar mengubahnya menjadi
 *   beberapa item, sekali lagi lewat `execCommand` agar undo konsisten.
 *
 * Komponen TIDAK dikendalikan nilai setelah mount supaya posisi kursor tidak
 * melompat; pemanggil mengunci instance per konten lewat prop `key`. HTML awal
 * disaring lewat `contentToEditorHtml` (DOM helper), sehingga nilai lama yang
 * mengandung atribut/tag asing tidak pernah diserahkan mentah ke DOM editor.
 */
export function RichTextEditor({
  initialHtml,
  onChange,
  disabled = false,
  label = "Isi berita",
  id,
  describedBy,
  invalid = false,
  minHeightClass = "min-h-[320px]",
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  label?: string;
  /** Id untuk menghubungkan label/error eksternal dengan area editable. */
  id?: string;
  /** Id elemen galat inline supaya pembaca layar mengumumkannya. */
  describedBy?: string;
  invalid?: boolean;
  /** Kelas tinggi minimum; form panjang memakai nilai yang lebih ringkas. */
  minHeightClass?: string;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  /*
   * Dilacak supaya menyimpan formulir tidak menulis ulang nilai warisan yang
   * belum pernah disentuh. Nilai awal dibandingkan dengan isi editor saat ini;
   * hanya penyuntingan nyata yang mengubah `dirty`.
   */
  const initialHtmlRef = useRef(initialHtml);
  const dirtyRef = useRef(false);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    /*
     * Inisialisasi SATU KALI saat mount. Nilai dikunci pemanggil lewat `key`,
     * jadi tidak ada penulisan ulang innerHTML yang dapat memindahkan kursor
     * atau menghapus riwayat undo.
     */
    editor.innerHTML = contentToEditorHtml(initialHtmlRef.current);
    /*
     * Sengaja hanya saat mount; instance dikunci per konten oleh pemanggil.
     * Directive `exhaustive-deps` dihapus karena aturannya memang tidak aktif
     * untuk efek ini — directive yang tidak lagi diperlukan dilaporkan eslint
     * sendiri sebagai "unused eslint-disable directive".
     */
  }, []);

  const emit = () => {
    if (!editorRef.current) return;
    dirtyRef.current = true;
    onChange(editorRef.current.innerHTML);
  };

  /** Kirim nilai hanya bila editor sudah benar-benar disunting. */
  const emitIfDirty = () => {
    if (!dirtyRef.current) {
      // Pengguna mungkin mengetik lalu membatalkannya; bandingkan isi nyata
      // dengan nilai awal supaya simpan tetap benar.
      if (editorRef.current && editorRef.current.innerHTML !== initialHtmlRef.current)
        dirtyRef.current = true;
      else return;
    }
    emit();
  };

  const run = (command: string, value?: string) => {
    if (disabled) return;
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    emit();
  };

  const insertLink = () => {
    const url = linkUrl.trim();
    if (!url) return;
    run("createLink", /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`);
    setLinkOpen(false);
    setLinkUrl("");
  };

  /**
   * Keluar dari daftar saat menekan Enter pada item kosong.
   *
   * Hanya perilaku ini yang diambil alih; Enter pada item berisi teks tetap
   * ditangani browser supaya nomor/poin berikutnya dan riwayat undo benar.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || event.key !== "Enter" || event.shiftKey) return;
    const item = currentListItem();
    if (!item) return;
    const isEmpty =
      item.textContent !== null && item.textContent.replace(/\u00a0/g, " ").trim().length === 0;
    if (!isEmpty) return;
    /*
     * Item kosong: hentikan pembuatan item baru, lalu buka daftar agar kursor
     * kembali menjadi paragraf biasa.
     */
    event.preventDefault();
    document.execCommand("outdent");
    emit();
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    const html = event.clipboardData.getData("text/html");
    if (html) {
      /*
       * Tempelan dari Word disaring dulu: hanya tag/atribut yang aman yang
       * masuk, dengan paragraf dan daftar tetap terbaca.
       */
      document.execCommand("insertHTML", false, sanitizeEditorHtml(html));
    } else {
      document.execCommand(
        "insertText",
        false,
        event.clipboardData.getData("text/plain"),
      );
    }
    emit();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1 rounded-t-thumb border border-b-0 border-slate-300 bg-genbi-soft px-2 py-1.5">
        {TOOLS.map((tool) => {
          const Icon = tool.icon;
          return (
            <button
              key={tool.label}
              type="button"
              title={tool.label}
              aria-label={tool.label}
              disabled={disabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(tool.command, tool.value)}
              className={TOOLBAR_BUTTON}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </button>
          );
        })}
        <button
          type="button"
          title="Tautan"
          aria-label="Tautan"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setLinkOpen((open) => !open);
            setLinkUrl("");
          }}
          className={TOOLBAR_BUTTON}
        >
          <Link2 className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          title="Hapus format"
          aria-label="Hapus format"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            run("removeFormat");
            run("formatBlock", "p");
          }}
          className={TOOLBAR_BUTTON}
        >
          <RemoveFormatting className="h-4 w-4" aria-hidden />
        </button>
        <span className="mx-1 h-5 w-px bg-slate-300" aria-hidden />
        <button
          type="button"
          title="Batalkan"
          aria-label="Batalkan"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run("undo")}
          className={TOOLBAR_BUTTON}
        >
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          title="Ulangi"
          aria-label="Ulangi"
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => run("redo")}
          className={TOOLBAR_BUTTON}
        >
          <Redo2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {linkOpen && !disabled ? (
        <div className="flex flex-wrap items-center gap-2 border-x border-slate-300 bg-white px-2 py-2">
          <input
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                insertLink();
              }
            }}
            placeholder="https://contoh.com"
            aria-label="Alamat tautan"
            className={`${FIELD_BASE} min-w-0 flex-1`}
          />
          <button type="button" onClick={insertLink} className={BTN_SMALL}>
            Terapkan
          </button>
          <button
            type="button"
            onClick={() => {
              setLinkOpen(false);
              setLinkUrl("");
            }}
            className={BTN_SMALL}
          >
            Batal
          </button>
        </div>
      ) : null}

      <div
        id={id}
        ref={editorRef}
        contentEditable={!disabled}
        suppressContentEditableWarning
        onInput={emit}
        onBlur={emitIfDirty}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${EDITOR_CLASSES} ${minHeightClass} ${
          disabled ? "bg-slate-50 text-slate-400" : ""
        } ${invalid ? "border-red-300" : ""}`}
      />
    </div>
  );
}

export default RichTextEditor;
