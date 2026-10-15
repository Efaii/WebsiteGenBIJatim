import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Eye, TriangleAlert } from "lucide-react";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import {
  canEditCmsNews,
  cmsNewsWriteRestrictionLabel,
  type CmsNewsItem,
} from "@/lib/services/cms-news.service";
import { NewsActions } from "../NewsActions";
import { NewsFeatureSlot } from "../NewsFeatureSlot";
import { NewsForm } from "../NewsForm";
import { NewsGallery } from "../NewsGallery";
import { newsAuthorFallback } from "@/lib/news-byline";
import { ADMIN_BADGE, BTN_CLEAN_PRIMARY, BTN_CLEAN_SECONDARY, SURFACE } from "../../../ui";
import { NEWS_STATUS_LABEL, newsStatusClass } from "../status";

export const metadata = { title: "Kelola Berita" };

/**
 * Halaman kelola satu Berita (#127).
 *
 * `cmsApiGet` mengembalikan `null` baik saat gagal maupun saat data tidak ada;
 * keduanya TIDAK disamakan: kegagalan menampilkan panel galat dengan tindakan
 * muat ulang supaya operator tidak menyimpulkan "Beritanya sudah hilang".
 *
 * Kepemilikan penulis terlihat di sini: draft milik akun lain pada Komisariat
 * yang sama tetap dapat DIBACA (daftar memang se-Komisariat), tetapi formulir
 * dan aksi pengajuan dinonaktifkan dengan penjelasan — bukan gagal senyap saat
 * ditekan.
 */
export default async function AdminNewsDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getCmsPageSession();
  const isGlobal = session.role === "ADMIN_GLOBAL";

  const { id } = await params;
  const items = await cmsApiGet<CmsNewsItem[]>("/v1/news/cms");

  if (items === null) {
    return (
      <div className="space-y-6">
        <Link
          href="/admin/berita"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors duration-200 hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Berita
        </Link>
        <div className={`${SURFACE} px-6 py-14 text-center`} role="alert">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[8px] bg-red-50 text-red-600">
            <TriangleAlert className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Gagal memuat Berita
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-slate-500">
            Permintaan ke API tidak berhasil, jadi Berita ini tidak dapat
            dipastikan tidak ada. Periksa koneksi ke API lalu muat ulang.
          </p>
          <Link href={`/admin/berita/${id}`} className={`${BTN_CLEAN_PRIMARY} mt-5`}>
            Muat ulang
          </Link>
        </div>
      </div>
    );
  }

  const item = items.find((candidate) => candidate.id === id);
  if (!item) notFound();

  const canEdit = canEditCmsNews(item);
  const restriction = cmsNewsWriteRestrictionLabel(item);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/berita"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors duration-200 hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Berita
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <h1 className="break-words font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            {item.title}
          </h1>
          <Link
            href={`/admin/berita/${item.id}/pratinjau`}
            className={BTN_CLEAN_SECONDARY}
          >
            <Eye className="h-4 w-4" aria-hidden />
            Pratinjau tampilan publik
          </Link>
        </div>
        {/* Konteks peran/scope terlihat; Berita tidak terikat Periode. */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className={`${ADMIN_BADGE} ${newsStatusClass(item.publicationStatus)}`}>
            {NEWS_STATUS_LABEL[item.publicationStatus] ?? item.publicationStatus}
          </span>
          <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
            {item.publisher ?? "Kanal GenBI Jatim"}
          </span>
          {isGlobal ? (
            <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}>
              Admin Global
            </span>
          ) : (
            <span
              className={`${ADMIN_BADGE} ${
                canEdit
                  ? "border-genbi-haze bg-genbi-light text-genbi-blue"
                  : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              {canEdit ? "Anda penulis Berita ini" : "Ditulis akun lain"}
            </span>
          )}
        </div>
      </div>

      {!canEdit && restriction ? (
        <p
          className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800"
          role="status"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Hanya-baca. </span>
            {restriction}
          </span>
        </p>
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-6">
          <NewsForm
            news={item}
            commissariatName={session.commissariatName}
            authorFallback={newsAuthorFallback(
              session.role,
              session.displayName,
            )}
          />
          {isGlobal && <NewsGallery news={item} />}
        </div>
        <div className="space-y-6 xl:sticky xl:top-24">
          <NewsActions news={item} role={session.role} canEdit={canEdit} />
          {isGlobal && <NewsFeatureSlot news={item} />}
        </div>
      </div>
    </div>
  );
}
