import { isSafeRichHtml, plainTextOf } from "@/lib/rich-text";
import { unwrapSoftLineBreaks } from "@/components/program/program-public-view-model";

/**
 * Renderer teks bersama untuk KPI/Target, Dampak, dan Evaluasi.
 *
 * Dipakai oleh halaman publik `/program/[id]`, pratinjau admin, dan detail CMS
 * — jadi tidak mungkin ada dua aturan tampilan untuk data yang sama.
 *
 * DUA JALUR, dipilih per nilai:
 *
 * 1. HTML teks kaya. Nilai dirender mentah HANYA bila lolos `isSafeRichHtml`
 *    (allowlist struktural konservatif). Konten baru sudah disanitasi server;
 *    gerbang ini sabuk pengaman untuk baris lama sebelum editor teks kaya ada.
 *    Gaya p/ul/ol/li dibuat eksplisit supaya daftar bernomor hasil `execCommand`
 *    tampil sebagai daftar, bukan paragraf rata.
 *
 * 2. Teks polos legacy. Data rekonsiliasi menyimpan daftar bernomor manual
 *    ("1. ... 2. ...") dan baris keras hasil tempel dokumen. Cabang ini
 *    MEMPERTAHANKAN perilaku lama: item bernomor dirapikan menjadi baris
 *    bernomor, sisanya menjadi paragraf dengan baris lunak digabung.
 *
 * Nilai yang terlihat seperti markup tetapi tidak lolos gerbang jatuh ke jalur
 * teks polos dan tampil apa adanya (di-escape React), bukan dirender separuh.
 */

const RICH_TEXT_CLASS =
  "text-sm leading-relaxed text-slate-700 " +
  "[&_a]:text-genbi-blue [&_a]:underline " +
  "[&_blockquote]:border-l-2 [&_blockquote]:border-genbi-haze [&_blockquote]:pl-3 [&_blockquote]:italic " +
  "[&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-slate-900 " +
  "[&_h3]:mt-3 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-slate-900 " +
  "[&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 " +
  "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0";

/**
 * Apakah nilai mengandung markup yang gagal diverifikasi?
 *
 * Dipakai pemanggil untuk memutuskan apakah perlu menampilkan catatan bahwa
 * teks ditampilkan apa adanya, bukan untuk menyembunyikan konten.
 */
export const isUnsafeRichHtml = (value: string | null | undefined): boolean => {
  const text = (value ?? "").trim();
  if (!text) return false;
  return /<\/?[a-z][\s\S]*>/i.test(text) && !isSafeRichHtml(text);
};

/** Apakah nilai hanya berisi markup kosong seperti `<p><br></p>`? */
export const isVisuallyEmpty = (value: string | null | undefined): boolean =>
  plainTextOf(value ?? "").length === 0;

/** Pecah teks polos legacy menjadi blok bernomor dan paragraf. */
const legacyParts = (
  text: string,
): Array<{ number: string | null; content: string }> =>
  text
    .split(/(?=\b\d+\.(?!\d))/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const numbered = part.match(/^(\d+)\.\s*/);
      return {
        // Nomor ASLI dipertahankan, bukan nomor urut render: teks lama bisa
        // memulai dari angka berapa pun dan itu bagian dari isinya.
        number: numbered ? numbered[1] : null,
        content: numbered ? part.slice(numbered[0].length) : part,
      };
    });

export function ProgramRichText({
  content,
  emptyText,
  className,
}: {
  content: string | null | undefined;
  /** Teks pengganti saat kosong; `null` berarti pemanggil menanganinya sendiri. */
  emptyText?: string | null;
  className?: string;
}) {
  if (isVisuallyEmpty(content)) {
    if (!emptyText) return null;
    return <p className="text-sm italic text-slate-400">{emptyText}</p>;
  }

  const text = (content ?? "").trim();

  if (isSafeRichHtml(text)) {
    return (
      <div
        className={className ? `${RICH_TEXT_CLASS} ${className}` : RICH_TEXT_CLASS}
        // Lolos allowlist struktural `isSafeRichHtml` DAN sudah disanitasi server.
        dangerouslySetInnerHTML={{ __html: text }}
      />
    );
  }

  /*
   * Jalur warisan. Penomoran dipertahankan sebagai daftar bernomor manual
   * (flex + nomor tabular) supaya tampilan baris lama tidak berubah, sedangkan
   * paragraf memakai `unwrapSoftLineBreaks` seperti sebelumnya.
   */
  const parts = legacyParts(text);
  return (
    <div className={className ? `space-y-3 ${className}` : "space-y-3"}>
      {parts.map((part, index) =>
        part.number ? (
          <div key={index} className="flex gap-3">
            <span className="mt-0.5 min-w-[1.2rem] text-sm font-bold tabular-nums text-genbi-blue-hover">
              {part.number}.
            </span>
            <span className="text-sm leading-relaxed text-slate-700">
              {part.content}
            </span>
          </div>
        ) : (
          <p
            key={index}
            className="whitespace-pre-line text-sm leading-relaxed text-slate-700"
          >
            {unwrapSoftLineBreaks(part.content)}
          </p>
        ),
      )}
    </div>
  );
}

export default ProgramRichText;
