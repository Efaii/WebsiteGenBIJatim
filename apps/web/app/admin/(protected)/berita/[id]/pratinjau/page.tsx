import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye, TriangleAlert } from "lucide-react";
import { getCmsPageSession } from "@/lib/cms-guard";
import {
  getNewsPreview,
  type CmsNewsPreview,
} from "@/lib/services/cms-news.service";
import { newsAssetUrl } from "@/lib/services/news.service";
import {
  NewsArticleBody,
  NewsArticleHeader,
} from "@/components/news/NewsArticlePresentation";
import type { NewsGalleryImage } from "@/components/news/NewsGalleryCarousel";
import {
  ADMIN_BADGE,
  BTN_CLEAN_SECONDARY,
  SURFACE,
  SURFACE_MUTED,
} from "@/app/admin/ui";
import { NEWS_STATUS_LABEL, newsStatusClass } from "../../status";

export const metadata = { title: "Pratinjau Berita" };

/** Pratinjau tidak boleh diindeks maupun di-cache mesin pencari/proxy. */
export const dynamic = "force-dynamic";

/**
 * Gambar galeri pratinjau.
 *
 * Server mengirim `null` untuk aset yang masih STAGED (berkasnya di area
 * privat dan baru disalin ke publik saat terbit). Slotnya tetap ditampilkan
 * komponen galeri bersama sebagai "gambar privat (tayang saat terbit)", jadi
 * operator melihat gambar mana yang akan muncul — tanpa URL tebakan.
 */
const toGalleryImages = (preview: CmsNewsPreview): NewsGalleryImage[] =>
  (preview.images ?? []).map((path) => ({ src: newsAssetUrl(path) }));

const describeFailure = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const status = (error as { response?: { status?: unknown } }).response
      ?.status;
    if (status === 403)
      return "Berita ini berada di luar Komisariat akun Anda, jadi pratinjaunya tidak ditampilkan.";
    if (status === 401)
      return "Sesi Anda tidak lagi valid. Masuk kembali untuk melihat pratinjau.";
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Permintaan ke API tidak berhasil, jadi isi Berita tidak dapat dipastikan.";
};

/**
 * Pratinjau tampilan publik Berita (#127, User Story 64/65/69).
 *
 * Halaman ini membaca baris lewat endpoint pratinjau CMS ber-sesi
 * (`GET /v1/news/:id/preview`), BUKAN endpoint publik yang menyaring
 * `PUBLISHED`. Permukaan publik `/news` dan `/news/[slug]` tidak dilonggarkan
 * sedikit pun:
 *
 * - sesi wajib (controller memanggil `requireCmsSession` + scope Komisariat);
 * - respons API `private, no-store`, dan halaman ini `force-dynamic`;
 * - area admin sudah `robots: { index: false, follow: false }` di
 *   `app/admin/layout.tsx`, dan Berita belum terbit tidak pernah muncul di
 *   sitemap atau daftar publik;
 * - label "belum terbit" ditampilkan tegas supaya operator tidak salah paham.
 *
 * Penyajiannya memakai komponen bersama `NewsArticleHeader`/`NewsArticleBody`
 * yang sama dengan `/news/[slug]`, jadi bentuk pratinjau tidak mungkin berbeda
 * dari hasil akhirnya. Divisi tidak pernah masuk atribusi publik.
 */
export default async function AdminNewsPreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await getCmsPageSession();

  const { id } = await params;
  /*
   * Server component tidak berbagi cookie jar dengan API: cookie sesi browser
   * diteruskan eksplisit, sama seperti `cmsApiGet`. Diperiksa ulang setelah
   * `getCmsPageSession` supaya halaman ini tidak pernah memanggil API tanpa
   * identitas.
   */
  const token = (await cookies()).get("genbi_cms_session")?.value;
  if (!token) notFound();

  let preview: CmsNewsPreview | null = null;
  let failure: string | null = null;
  try {
    preview = await getNewsPreview(id, {
      cookie: `genbi_cms_session=${token}`,
    });
  } catch (error) {
    /*
     * 404 dari API berarti Berita tidak ada pada scope akun; selain itu
     * kegagalan ditampilkan jujur dengan tombol muat ulang — bukan halaman
     * kosong yang tampak seperti "tidak ada apa-apa".
     */
    if (
      typeof error === "object" &&
      error !== null &&
      (error as { response?: { status?: number } }).response?.status === 404
    ) {
      notFound();
    }
    failure = describeFailure(error);
  }

  if (!preview) {
    return (
      <div className="space-y-6">
        <Link
          href="/admin/berita"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Berita
        </Link>
        <div className={`${SURFACE} px-6 py-14 text-center`} role="alert">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <TriangleAlert className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Gagal memuat pratinjau Berita
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            {failure}
          </p>
          <Link
            href={`/admin/berita/${id}/pratinjau`}
            className={`${BTN_CLEAN_SECONDARY} mt-5`}
          >
            Muat ulang
          </Link>
        </div>
      </div>
    );
  }

  const images = toGalleryImages(preview);
  const statusLabel =
    NEWS_STATUS_LABEL[preview.publicationStatus] ?? preview.publicationStatus;
  const isPublished = preview.publicationStatus === "PUBLISHED";
  const isOwner = preview.writeRights?.canEdit === true;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href={`/admin/berita/${preview.id}`}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors hover:text-genbi-blue"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Kembali ke kelola Berita
          </Link>
          <h1 className="mt-3 font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Pratinjau tampilan publik
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Bentuk di bawah sama dengan halaman publik Berita. Halaman ini
            privat (butuh sesi, tidak diindeks) dan hanya menampilkan versi
            tersimpan — ketikan yang belum disimpan tidak muncul di sini.
          </p>
        </div>
        {/*
          Penanda jujur: Berita belum terbit ditandai tegas supaya operator
          tidak salah mengira sudah tayang; Berita yang sudah tayang memakai
          label berbeda, bukan "belum terbit" yang keliru.
        */}
        <span
          className={`${ADMIN_BADGE} ${
            isPublished
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
          {isPublished ? "Pratinjau — sudah terbit" : "Pratinjau — belum terbit"}
        </span>
      </div>

      <div
        className={`${SURFACE_MUTED} flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4`}
      >
        <span className={`${ADMIN_BADGE} ${newsStatusClass(preview.publicationStatus)}`}>
          {statusLabel}
        </span>
        {/*
          Kategori tidak muncul di byline publik (halaman publik memang tidak
          menampilkannya), jadi atribusi kategori + komisariat ditampilkan di
          bilah admin ini supaya operator tetap bisa memverifikasinya.
        */}
        <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
          {preview.category ?? "Tanpa kategori"}
        </span>
        <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
          {preview.commissariat?.name ?? "Kanal GenBI Jatim"}
        </span>
        <span className="text-xs leading-relaxed text-slate-500">
          {isPublished
            ? "Berita ini sudah tayang di permukaan publik. Pratinjau ini menunjukkan bentuk yang pembaca lihat."
            : "Berita ini belum tayang di permukaan publik. Setujui & terbitkan dari halaman kelola untuk menayangkannya."}
        </span>
        {/*
          Pratinjau tidak pernah mengajukan/menerbitkan. Operator dikembalikan
          ke halaman kelola untuk tindakan itu, dan hanya penulis draft serta
          Admin Global yang akan menemukan aksinya aktif di sana.
        */}
        <Link
          href={`/admin/berita/${preview.id}`}
          className={`${BTN_CLEAN_SECONDARY} ml-auto`}
        >
          {isOwner ? "Kelola Berita" : "Lihat di halaman kelola"}
        </Link>
      </div>

      {preview.publicationStatus === "REJECTED" && preview.rejectionReason ? (
        <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800">
          <span className="font-semibold">Catatan penolakan: </span>
          {preview.rejectionReason}
        </p>
      ) : null}

      <article className={`${SURFACE} px-6 py-8 md:px-10 md:py-12`}>
        {/*
          Susunan meniru kolom berita halaman publik: header (judul +
          atribusi + galeri) lalu isi. Keduanya memakai komponen bersama yang
          sama persis dengan `/news/[slug]`, jadi bentuk pratinjau tidak bisa
          berbeda dari hasil akhirnya.
        */}
        <header>
          <NewsArticleHeader
            title={preview.title}
            author={preview.author}
            publisher={preview.publisher}
            publishedAt={preview.publishedAt}
            images={images}
          />
        </header>
        <div className="mt-10 max-w-[68ch]">
          <NewsArticleBody content={preview.content ?? ""} />
        </div>
      </article>
    </div>
  );
}
