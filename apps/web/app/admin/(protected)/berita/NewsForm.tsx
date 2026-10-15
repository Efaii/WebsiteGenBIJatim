"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Eye, Loader2 } from "lucide-react";
import {
  NEWS_CATEGORIES,
  canEditCmsNews,
  cmsNewsWriteRestrictionLabel,
  createNews,
  updateNews,
  type CmsNewsItem,
  type NewsCategoryValue,
} from "@/lib/services/cms-news.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  FIELD_CLEAN,
  FILE_INPUT,
  LABEL_CLEAN,
  SURFACE,
} from "../../ui";
import { RichTextEditor } from "../rich-text/RichTextEditor";
import { plainTextOf } from "@/lib/rich-text";
import { newsBylineParts } from "@/lib/news-byline";
import {
  NEWS_PREVIEW_INTENT,
  isNewsDraftDirty,
  newsDraftIssues,
  newsErrorSummary,
  newsPreviewHref,
  newsPreviewIntent,
  newsPreviewIntentText,
  newsSubmitGapText,
  newsSubmitGaps,
} from "@/lib/services/news-preview.mjs";

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal menyimpan berita. Periksa koneksi ke API lalu coba lagi.";
};

/** Pemetaan field → id kontrol, supaya ringkasan galat bisa menautkan kolom. */
const FIELD_ANCHOR: Record<string, string> = {
  title: "news-title",
  author: "news-author",
  category: "news-category",
  excerpt: "news-excerpt",
  content: "news-content",
  cover: "news-cover",
};

/**
 * Formulir berita (buat draft baru / sunting draft) memakai jalur kanonik.
 * Cover opsional; server mengonversinya ke WebP otomatis.
 *
 * Kepemilikan penulis (#127): server hanya mengizinkan penulis draft dan Admin
 * Global menyimpan. Formulir menonaktifkan kolom dan menjelaskan alasannya
 * untuk draft milik akun lain / baris lama tanpa pemilik, sehingga penulis
 * tidak menemukan kegagalan senyap saat menekan Simpan.
 *
 * Alur pratinjau (#64/#65): pratinjau selalu menampilkan versi TERSIMPAN.
 * Karena itu "Simpan draft & pratinjau" ditawarkan saat formulir kotor, dan
 * "Buka pratinjau" hanya saat tidak ada perubahan. Pratinjau tidak pernah
 * mengajukan atau menerbitkan Berita.
 */
export function NewsForm({
  news,
  commissariatName = null,
  authorFallback = "GenBI Jatim",
}: {
  news?: CmsNewsItem;
  commissariatName?: string | null;
  authorFallback?: string;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(news?.title ?? "");
  const [author, setAuthor] = useState(news?.author ?? "");
  const [category, setCategory] = useState<NewsCategoryValue | "">(
    news?.category ?? "",
  );
  const [excerpt, setExcerpt] = useState(news?.excerpt ?? "");
  const [content, setContent] = useState(news?.content ?? "");
  const [cover, setCover] = useState<File | null>(null);
  const [busy, setBusy] = useState<false | "save" | "save-preview">(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<
    Array<{ field: string; message: string; anchor: string }>
  >([]);
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const editing = Boolean(news);
  const owned = !news || canEditCmsNews(news);
  const restriction = news ? cmsNewsWriteRestrictionLabel(news) : null;
  const activeCover =
    news?.coverAssets?.find((asset) => asset.status === "STAGED") ??
    news?.coverAssets?.find((asset) => asset.status === "PUBLIC") ??
    null;
  const editable =
    owned && (!news || ["DRAFT", "REJECTED"].includes(news.publicationStatus));
  const valid =
    title.trim().length > 0 &&
    excerpt.trim().length > 0 &&
    plainTextOf(content).length > 0;
  const bylinePreview = newsBylineParts({
    author: author.trim() || authorFallback,
    publisher: commissariatName,
    publishedAt: news?.publishedAt ?? null,
  });

  /*
   * Perubahan belum disimpan dihitung dari nilai server vs nilai formulir.
   * Dihitung ulang setiap render (bukan disimpan di state) supaya tidak ada
   * kemungkinan "kotor" yang tertinggal setelah penyimpanan berhasil.
   */
  const dirty = useMemo(
    () =>
      isNewsDraftDirty(
        {
          title: news?.title ?? "",
          author: news?.author ?? "",
          category: news?.category ?? "",
          excerpt: news?.excerpt ?? "",
          content: news?.content ?? "",
        },
        { title, author, category, excerpt, content },
        cover !== null,
      ),
    [news, title, author, category, excerpt, content, cover],
  );
  const previewIntent = newsPreviewIntent({ editing, dirty });
  const previewHint = newsPreviewIntentText(previewIntent);
  /*
   * Kelengkapan syarat terbit (bukan syarat menyimpan draft): daftar ini jujur
   * menunjukkan apa yang masih kurang supaya penulis tidak mengirim pengajuan
   * yang pasti gagal diterbitkan Admin. Draft tetap bisa disimpan kapan saja.
   */
  const submitGaps = newsSubmitGaps({
    title,
    excerpt,
    content,
    category,
    hasCover: activeCover !== null || cover !== null,
  });

  const showIssues = (
    next: Array<{ field: string; message: string }>,
  ): boolean => {
    const summary = newsErrorSummary(next, FIELD_ANCHOR);
    setIssues(summary);
    if (summary.length > 0) {
      /*
       * Ringkasan galat difokuskan supaya pengguna keyboard langsung tahu ada
       * yang gagal, bukan hanya melihat tombol yang tidak bereaksi. Pesan
       * per-field sudah tampil di bawah kolomnya, jadi tidak ada teks galat
       * ganda di sini.
       */
      setError(null);
      requestAnimationFrame(() => summaryRef.current?.focus());
      return true;
    }
    setError(null);
    return false;
  };

  /** Bangun payload multipart dari state formulir saat ini. */
  const buildForm = () => {
    const form = new FormData();
    form.append("title", title.trim());
    form.append("excerpt", excerpt.trim());
    form.append("content", content.trim());
    if (author.trim()) form.append("author", author.trim());
    if (category) form.append("category", category);
    if (cover) form.append("cover", cover);
    return form;
  };

  /**
   * Simpan draft. Mengembalikan id Berita bila berhasil (draft baru sekalipun),
   * atau `null` bila gagal supaya pemanggil tidak lanjut ke pratinjau.
   */
  const saveDraft = async (): Promise<string | null> => {
    if (showIssues(newsDraftIssues({ title, author, excerpt }))) return null;
    if (editing && news) {
      await updateNews(news.id, buildForm());
      setCover(null);
      setMessage("Perubahan tersimpan.");
      router.refresh();
      return news.id;
    }
    const created = await createNews(buildForm());
    router.push(`/admin/berita/${created.id}`);
    return created.id;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy("save");
    setError(null);
    setMessage(null);
    setIssues([]);
    try {
      await saveDraft();
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Simpan draft lalu buka pratinjau. Menyimpan di sini TIDAK mengajukan dan
   * TIDAK menerbitkan; setelah halaman pratinjau terbuka, pengajuan tetap
   * tindakan terpisah di halaman kelola.
   */
  const onSaveAndPreview = async () => {
    setBusy("save-preview");
    setError(null);
    setMessage(null);
    setIssues([]);
    try {
      const id = await saveDraft();
      if (!id) return;
      router.push(newsPreviewHref(id));
    } catch (err) {
      setError(extractMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const coverTone =
    activeCover?.status === "PUBLIC"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : "border-amber-200 bg-amber-50 text-amber-700";

  return (
    <form onSubmit={onSubmit} className={`${SURFACE} space-y-5 p-6`}>
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Isi berita</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Lengkapi judul, nama penerbit, kategori, ringkasan, isi, dan
              gambar utama. Draft bisa disimpan kapan saja.
            </p>
          </div>
          {dirty ? (
            <span
              className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}
            >
              Perubahan belum disimpan
            </span>
          ) : null}
        </div>
        {/*
          Konteks scope terlihat: Berita mengikuti Komisariat akun, TIDAK
          terikat Periode. Penutupan Periode tidak mematikan penulisan Berita.
        */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span
            className={`${ADMIN_BADGE} border-genbi-haze bg-genbi-light text-genbi-blue`}
          >
            {commissariatName ?? "GenBI Jatim (kanal pusat)"}
          </span>
          <span
            className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}
          >
            Berita tidak terikat Periode
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          Asal komisariat diambil otomatis dari akun Anda dan tampil di halaman
          publik; Divisi tidak ditampilkan pada atribusi publik.
        </p>
      </div>

      {!owned ? (
        <p className="flex items-start gap-2 rounded-[6px] border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm leading-relaxed text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold">Tidak dapat disunting. </span>
            {restriction}
          </span>
        </p>
      ) : null}

      <div>
        <label className={LABEL_CLEAN} htmlFor="news-title">
          Judul
        </label>
        <input
          id="news-title"
          value={title}
          maxLength={160}
          disabled={!editable}
          aria-invalid={issues.some((issue) => issue.field === "title")}
          aria-describedby="news-title-error"
          onChange={(event) => setTitle(event.target.value)}
          className={`${FIELD_CLEAN} mt-1`}
        />
        <p id="news-title-error" className="mt-1 text-xs font-medium text-red-600">
          {issues.find((issue) => issue.field === "title")?.message ?? ""}
        </p>
      </div>

      <div>
        <label className={LABEL_CLEAN} htmlFor="news-author">
          Nama penerbit
        </label>
        <input
          id="news-author"
          value={author}
          maxLength={120}
          disabled={!editable}
          aria-invalid={issues.some((issue) => issue.field === "author")}
          aria-describedby="news-author-hint news-author-error"
          onChange={(event) => setAuthor(event.target.value)}
          className={`${FIELD_CLEAN} mt-1`}
        />
        <p id="news-author-hint" className="mt-1 text-xs leading-relaxed text-slate-400">
          Nama orang yang menerbitkan berita ini. Kosongkan untuk memakai nama
          akun Anda.
        </p>
        <p id="news-author-error" className="mt-1 text-xs font-medium text-red-600">
          {issues.find((issue) => issue.field === "author")?.message ?? ""}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          Tampil sebagai:{" "}
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-slate-900">
              {bylinePreview.author}
            </span>
            {bylinePreview.publisher ? (
              <span>
                <span aria-hidden="true">- </span>
                <span className="font-medium text-genbi-blue">
                  {bylinePreview.publisher}
                </span>
              </span>
            ) : null}
            <span aria-hidden="true">·</span>
            <span>
              {bylinePreview.dateLabel ?? "(tanggal terbit menyusul)"}
            </span>
          </span>
        </p>
      </div>

      <div>
        <label className={LABEL_CLEAN} htmlFor="news-category">
          Kategori
        </label>
        <select
          id="news-category"
          value={category}
          disabled={!editable}
          aria-invalid={issues.some((issue) => issue.field === "category")}
          onChange={(event) =>
            setCategory(event.target.value as NewsCategoryValue | "")
          }
          className={`${FIELD_CLEAN} mt-1`}
        >
          <option value="">(pilih kategori)</option>
          {NEWS_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className={LABEL_CLEAN} htmlFor="news-excerpt">
          Ringkasan (maks 280)
        </label>
        <textarea
          id="news-excerpt"
          value={excerpt}
          maxLength={280}
          rows={3}
          disabled={!editable}
          aria-invalid={issues.some((issue) => issue.field === "excerpt")}
          onChange={(event) => setExcerpt(event.target.value)}
          className={`${FIELD_CLEAN} mt-1`}
        />
        <div className="mt-1 flex items-start justify-between gap-3">
          <p className="text-xs leading-relaxed text-slate-400">
            Tampil sebagai paragraf pembuka di kartu daftar berita dan kartu
            beranda, sekaligus deskripsi saat tautan dibagikan.
          </p>
          <p className="shrink-0 text-xs tabular-nums text-slate-400">
            {excerpt.length}/280
          </p>
        </div>
      </div>

      <div>
        <span className={LABEL_CLEAN} id="news-content-label">
          Isi berita
        </span>
        <div className="mt-1" aria-labelledby="news-content-label">
          {/*
            Editor teks kaya adalah komponen bersama milik T09; di sini hanya
            dikonsumsi apa adanya (tanpa perubahan modul rich-text).
          */}
          <RichTextEditor
            key={news?.id ?? "baru"}
            initialHtml={content}
            onChange={setContent}
            disabled={!editable}
          />
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Gunakan toolbar untuk menebalkan, membuat daftar, kutipan, atau
          tautan. Menempel dari Word tetap membawa tebal, miring, dan daftar.
        </p>
      </div>

      <div>
        <p className={LABEL_CLEAN}>Gambar utama (thumbnail)</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {activeCover ? (
            <>
              <span
                className={`inline-flex items-center rounded-[4px] border px-2 py-0.5 text-xs font-semibold ${coverTone}`}
              >
                {activeCover.status}
              </span>
              <span className="break-all text-xs text-slate-500">
                {activeCover.storageKey}
              </span>
            </>
          ) : (
            <span className="text-xs text-slate-500">
              Belum ada gambar utama.
            </span>
          )}
        </div>
        <label className="sr-only" htmlFor="news-cover">
          Unggah gambar utama
        </label>
        <input
          id="news-cover"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={!editable}
          onChange={(event) => setCover(event.target.files?.[0] ?? null)}
          className={`${FILE_INPUT} mt-3`}
        />
        <p
          id="news-cover-error"
          className="mt-1 text-xs font-medium text-red-600"
        >
          {issues.find((issue) => issue.field === "cover")?.message ?? ""}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          Tampil di kartu berita (beranda & daftar berita), sebagai gambar
          pertama di halaman detail, dan sebagai gambar saat tautan dibagikan.
          Otomatis dikonversi ke WebP (maks 1920px); wajib ada sebelum terbit.
        </p>
      </div>

      {/*
        Ringkasan galat terfokus: muncul di atas aksi, dapat difokuskan, dan
        setiap butir menautkan kolomnya.
      */}
      {issues.length > 0 ? (
        <div
          ref={summaryRef}
          tabIndex={-1}
          role="alert"
          aria-labelledby="news-error-summary-title"
          className="rounded-[6px] border border-red-200 bg-red-50 px-3.5 py-3"
        >
          <p
            id="news-error-summary-title"
            className="text-sm font-semibold text-red-700"
          >
            Ada {issues.length} kolom yang perlu diperbaiki
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-red-700">
            {issues.map((issue) => (
              <li key={issue.field}>
                <a href={`#${issue.anchor}`} className="underline">
                  {issue.message}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error && issues.length === 0 ? (
        <p className="rounded-[6px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm leading-relaxed text-red-700">
          {error}
        </p>
      ) : null}
      {message && (
        <p className="rounded-[6px] border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm leading-relaxed text-emerald-700">
          {message}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy !== false || !valid || !editable}
          className={BTN_CLEAN_PRIMARY}
        >
          {busy === "save" && (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          )}
          {busy === "save"
            ? "Menyimpan..."
            : editing
              ? "Simpan perubahan"
              : "Buat draft"}
        </button>

        {editing && news ? (
          previewIntent === NEWS_PREVIEW_INTENT.SAVE_DRAFT_AND_PREVIEW ? (
            <button
              type="button"
              disabled={busy !== false || !editable}
              onClick={() => void onSaveAndPreview()}
              className={BTN_CLEAN_SECONDARY}
            >
              {busy === "save-preview" && (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              )}
              <Eye className="h-4 w-4" aria-hidden />
              {busy === "save-preview"
                ? "Menyimpan..."
                : "Simpan draft & pratinjau"}
            </button>
          ) : (
            <Link
              href={newsPreviewHref(news.id)}
              className={BTN_CLEAN_SECONDARY}
            >
              <Eye className="h-4 w-4" aria-hidden />
              Buka pratinjau
            </Link>
          )
        ) : null}

        {!editable && (
          <p className="text-xs text-slate-500">
            {owned
              ? `Berita berstatus ${news?.publicationStatus} tidak dapat disunting. Tarik ke draft dulu lewat kartu status.`
              : "Hanya penulis Berita ini dan Admin Global yang dapat menyuntingnya."}
          </p>
        )}
      </div>

      <p
        className="text-xs leading-relaxed text-slate-500"
        aria-live="polite"
      >
        {previewHint}
      </p>

      {/*
        Syarat terbit bersifat informatif dan hanya untuk penulis yang memang
        dapat mengajukan; Admin Global menerbitkan lewat kartu status.
      */}
      {editing && owned ? (
        <div className="rounded-[6px] border border-genbi-line bg-genbi-soft/60 px-3.5 py-3">
          <p className="text-xs font-semibold text-slate-700">
            Syarat terbit
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            {newsSubmitGapText(submitGaps.length === 0)}
          </p>
          {submitGaps.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-600">
              {submitGaps.map((gap) => (
                <li key={gap.field}>{gap.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
