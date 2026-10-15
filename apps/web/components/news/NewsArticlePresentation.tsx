import { newsBylineParts } from "@/lib/news-byline";
import { newsAssetUrl } from "@/lib/services/news.service";
import { isSafeRichHtml } from "@/lib/rich-text";
import {
  NewsGalleryCarousel,
  type NewsGalleryImage,
} from "./NewsGalleryCarousel";

/**
 * Penyajian artikel Berita untuk permukaan publik.
 *
 * Satu komponen dipakai bersama oleh halaman publik `/news/[slug]` dan halaman
 * pratinjau admin, sehingga bentuk pratinjau tidak mungkin berbeda dari hasil
 * akhirnya saat terbit. Komponen ini murni tampilan: tanpa pengambilan data,
 * tanpa state, dan tanpa navigasi — pemanggil yang menyediakan teks dan
 * gambarnya.
 */

/**
 * Awalan dateline pada paragraf pertama ("Surabaya — ...", "Gresik — ...").
 * Kota ditebalkan seperti kebiasaan media, tanpa mengubah teks sumbernya.
 */
const DATELINE = /^([A-Z][A-Za-z.'-]*)(\s*(?:—|–|-)\s*)([\s\S]*)$/;

/**
 * Kalimat penting ditandai `**...**` di dalam data berita (bukan di kode), lalu
 * penanda itu dirender sebagai bold supaya pesan utama tiap berita menonjol.
 * Teks di luar penanda dibiarkan apa adanya.
 */
const renderInline = (text: string) =>
  text.split(/\*\*(.+?)\*\*/).map((part, index) =>
    index % 2 === 1 ? (
      <strong key={index} className="font-semibold text-slate-900">
        {part}
      </strong>
    ) : (
      part
    ),
  );

/** Gaya teks kaya tersanitasi; sama di pratinjau dan halaman publik. */
export const NEWS_RICH_TEXT_CLASS =
  "[&_a]:text-genbi-blue [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-genbi-haze [&_blockquote]:pl-4 [&_blockquote]:italic [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-slate-900 [&_h3]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-slate-900 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

export type NewsArticleHeadingProps = {
  title: string;
  author: string;
  publisher?: string | null;
  publishedAt?: string | null;
};

/**
 * Judul + baris atribusi "Nama penerbit - Komisariat · Tanggal" — persis
 * byline artikel publik sebelumnya. Tanggal hanya muncul bila sudah ada
 * `publishedAt`, jadi draft menampilkan byline tanpa tanggal palsu.
 */
export function NewsArticleHeading({
  title,
  author,
  publisher,
  publishedAt,
}: NewsArticleHeadingProps) {
  const byline = newsBylineParts({ author, publisher, publishedAt });

  return (
    <>
      <h1 className="text-[1.75rem] font-bold leading-[1.15] tracking-tight text-slate-900 md:text-[2.25rem] lg:text-[2.5rem]">
        {title}
      </h1>

      <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-500">
        <span className="font-semibold text-slate-900">{byline.author}</span>
        {byline.publisher ? (
          <span>
            <span aria-hidden="true">- </span>
            <span className="font-medium text-genbi-blue">
              {byline.publisher}
            </span>
          </span>
        ) : null}
        {byline.dateLabel ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{byline.dateLabel}</span>
          </>
        ) : null}
      </div>
    </>
  );
}

/**
 * Isi teks kaya Berita.
 *
 * HTML tersanitasi dirender lewat gerbang `isSafeRichHtml`; konten lama
 * berformat teks polos tetap didukung (dipisah per paragraf kosong) dan paragraf
 * pertama berpola dateline ditebalkan kotanya. Isi kosong jujur ditandai.
 */
export function NewsArticleBody({ content }: { content: string }) {
  const paragraphs = (content ?? "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <div className="max-w-[68ch] space-y-6 text-[1.0625rem] leading-[1.8] text-slate-700">
      {isSafeRichHtml(content ?? "") ? (
        <div
          className={NEWS_RICH_TEXT_CLASS}
          // Konten tersanitasi di server + gerbang isSafeRichHtml yang sama
          // dengan halaman pratinjau admin.
          dangerouslySetInnerHTML={{ __html: content }}
        />
      ) : paragraphs.length > 0 ? (
        paragraphs.map((paragraph, index) => {
          const dateline = index === 0 ? paragraph.match(DATELINE) : null;
          if (dateline) {
            return (
              <p key={paragraph.slice(0, 40)}>
                <strong className="font-semibold text-slate-900">
                  {dateline[1]}
                </strong>
                {dateline[2]}
                {renderInline(dateline[3])}
              </p>
            );
          }
          return (
            <p key={paragraph.slice(0, 40)}>{renderInline(paragraph)}</p>
          );
        })
      ) : (
        <p className="italic text-slate-500">Belum ada konten.</p>
      )}
    </div>
  );
}

/** Judul + atribusi + galeri, seperti blok atas artikel publik. */
export function NewsArticleHeader({
  title,
  author,
  publisher,
  publishedAt,
  images,
}: NewsArticleHeadingProps & { images: NewsGalleryImage[] }) {
  return (
    <>
      <NewsArticleHeading
        title={title}
        author={author}
        publisher={publisher}
        publishedAt={publishedAt}
      />
      <NewsGalleryCarousel images={images} title={title} />
    </>
  );
}

/**
 * Petakan daftar `storageKey` aset Berita menjadi gambar galeri.
 *
 * Aset berstatus STAGED belum punya URL publik: `src` dibiarkan `null` supaya
 * komponen galeri menampilkan penanda "gambar privat (tayang saat terbit)",
 * mengikuti pola halaman persetujuan berita.
 */
export const newsGalleryImages = (
  paths: (string | null | undefined)[],
): NewsGalleryImage[] =>
  paths
    .filter((path): path is string => Boolean(path))
    .map((path) => ({ src: newsAssetUrl(path) }));
