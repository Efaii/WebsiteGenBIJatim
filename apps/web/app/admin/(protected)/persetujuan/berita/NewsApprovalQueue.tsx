"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Eye, FileImage } from "lucide-react";
import api from "@/lib/api";
import {
  publishNews,
  transitionNews,
  type CmsNewsItem,
} from "@/lib/services/cms-news.service";
import { newsAssetUrl } from "@/lib/services/news.service";
import { newsBylineParts, newsBylineText } from "@/lib/news-byline";
import { isSafeRichHtml } from "@/lib/rich-text";
import {
  NEWS_STATUS_LABEL,
  newsStatusClass,
} from "../../berita/status";
import { ADMIN_BADGE, FIELD_CLEAN, LABEL_CLEAN } from "../../../ui";
import { ReviewWorkspace } from "../ReviewWorkspace";

const RICH_TEXT_CLASS =
  "[&_a]:text-genbi-blue [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-genbi-haze [&_blockquote]:pl-4 [&_blockquote]:italic [&_h2]:mt-6 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-slate-900 [&_h3]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-slate-900 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_ul]:list-disc [&_ul]:pl-6";

const extractMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    const message = (
      error as { response?: { data?: { error?: { message?: string } } } }
    ).response?.data?.error?.message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Gagal memuat antrean persetujuan. Periksa koneksi lalu coba lagi.";
};

/** Asal komisariat = nama penerbit yang diisi server dari scope akun. */
const commissariatOf = (news: CmsNewsItem): string =>
  news.publisher?.trim() || "Kanal GenBI Jatim";

const isStagedImage = (storageKey: string): boolean =>
  !storageKey.startsWith("/uploads") && !storageKey.startsWith("http");

/**
 * Detail review Berita: atribusi (nama penerbit, asal komisariat, kategori,
 * waktu), gambar, dan isi teks kaya tersanitasi memakai gerbang
 * `isSafeRichHtml` yang sama dengan halaman publik (tanpa parser baru).
 * Tidak ada aksi edit di mode review.
 */
function NewsApprovalDetail({ news }: { news: CmsNewsItem }) {
  const assets = (news.coverAssets ?? []).filter(
    (asset) => asset.status !== "SUPERSEDED",
  );
  const paragraphs = (news.content ?? "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <div className="space-y-4">
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Penerbit
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">{news.author}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Asal komisariat
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {commissariatOf(news)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Kategori
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            {news.category ?? "Tanpa kategori"}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Waktu
          </dt>
          <dd className="mt-0.5 text-sm text-slate-800">
            Diajukan {new Date(news.updatedAt).toLocaleString("id-ID")}
          </dd>
        </div>
      </dl>

      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Ringkasan
        </p>
        <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-slate-600">
          {news.excerpt || "Belum ada ringkasan."}
        </p>
      </div>

      {assets.length > 0 ? (
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Gambar
          </p>
          <ul className="mt-2 flex flex-wrap gap-3">
            {assets.map((asset) => (
              <li key={asset.id} className="w-40">
                {isStagedImage(asset.storageKey) ? (
                  <span className="flex h-24 w-40 flex-col items-center justify-center gap-1 rounded-[6px] border border-dashed border-slate-300 bg-genbi-soft/50 text-center text-[11px] leading-snug text-slate-500">
                    <FileImage className="h-4 w-4" aria-hidden />
                    Gambar privat
                    <br />
                    (tayang saat terbit)
                  </span>
                ) : (
                  <Image
                    src={newsAssetUrl(asset.storageKey) ?? asset.storageKey}
                    alt=""
                    width={320}
                    height={180}
                    className="h-24 w-40 rounded-[6px] border border-genbi-line object-cover"
                  />
                )}
                <span className="mt-1 flex items-center gap-1.5">
                  <span
                    className={`${ADMIN_BADGE} border-slate-200 bg-slate-50 text-slate-600`}
                  >
                    {asset.role === "COVER" ? "Utama" : "Galeri"}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {asset.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Isi berita
        </p>
        {isSafeRichHtml(news.content ?? "") ? (
          <div
            className={`mt-1 max-w-[68ch] text-sm leading-relaxed text-slate-700 ${RICH_TEXT_CLASS}`}
            // Konten tersanitasi di server + gerbang isSafeRichHtml yang sama
            // dengan halaman publik.
            dangerouslySetInnerHTML={{ __html: news.content }}
          />
        ) : paragraphs.length > 0 ? (
          <div className="mt-1 max-w-[68ch] space-y-2 text-sm leading-relaxed text-slate-700">
            {paragraphs.map((paragraph, index) => (
              <p key={`${news.id}-${index}`}>{paragraph}</p>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-sm text-slate-500">Isi berita masih kosong.</p>
        )}
      </div>

      <p className="text-xs text-slate-400">
        Mode review: isi berita tidak dapat diedit di sini. Perbaikan
        dikembalikan ke pengaju lewat penolakan bercatatan.
      </p>

      {/*
        Reviewer dapat memeriksa bentuk publik pengajuan tanpa menerbitkannya.
        Tautan menuju pratinjau terautentikasi (#127) yang memakai komponen
        penyajian artikel yang sama dengan `/news/[slug]` — bukan halaman
        publik, dan tidak pernah menerbitkan.
      */}
      <Link
        href={`/admin/berita/${news.id}/pratinjau`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-genbi-blue transition-colors duration-200 hover:text-genbi-blue-hover"
      >
        <Eye className="h-3.5 w-3.5" aria-hidden />
        Buka pratinjau tampilan publik
      </Link>
    </div>
  );
}

/**
 * Antrean Persetujuan Berita (#110).
 *
 * Memuat sendiri daftar Berita SUBMITTED lewat klien supaya loading, error, dan
 * antrean kosong benar-benar dibedakan: kegagalan API tidak boleh tampil
 * sebagai "tidak ada berita menunggu". Keputusan "Setujui & terbitkan" memakai
 * satu endpoint atomik (`publishNews`), sehingga pengajuan tidak tersangkut di
 * APPROVED; server memakai conditional update sehingga klik ganda atau reviewer
 * lain yang lebih dulu menghasilkan 409.
 */
export function NewsApprovalQueue() {
  const [items, setItems] = useState<CmsNewsItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [komisariat, setKomisariat] = useState("");
  const [kategori, setKategori] = useState("");
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  /*
   * Muat pada mount dan setiap kali `reloadToken` dinaikkan. setState hanya
   * terjadi setelah `await`, bukan sinkron di badan effect.
   */
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await api.get<{ data?: CmsNewsItem[] }>(
          "/v1/news/cms?status=SUBMITTED",
          { withCredentials: true, signal: controller.signal },
        );
        const data = response.data.data;
        if (!Array.isArray(data))
          throw new Error("Respons antrean tidak berisi daftar berita.");
        if (cancelled) return;
        setItems(data);
        setError(null);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setItems(null);
        setError(extractMessage(err));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [reloadToken]);

  /** Paksa baca ulang antrean dari server (dipakai retry dan setelah aksi). */
  const reload = useCallback(() => {
    setError(null);
    setItems(null);
    setReloadToken((token) => token + 1);
  }, []);

  const newsById = (items ?? []).reduce<Map<string, CmsNewsItem>>(
    (map, news) => map.set(news.id, news),
    new Map(),
  );

  /** Komisariat asal untuk filter; kanal GenBI Jatim tanpa komisariat. */
  const commissariatOfItem = useCallback(
    (news: CmsNewsItem): string =>
      news.commissariat?.slug ?? `kanal:${news.publisher ?? "GenBI Jatim"}`,
    [],
  );

  const komisariatOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const news of items ?? []) {
      map.set(
        commissariatOfItem(news),
        news.commissariat?.name ?? news.publisher ?? "Kanal GenBI Jatim",
      );
    }
    return [...map.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label, "id"));
  }, [items, commissariatOfItem]);

  const kategoriOptions = useMemo(() => {
    const values = new Set<string>();
    for (const news of items ?? []) if (news.category) values.add(news.category);
    return [...values].sort((left, right) => left.localeCompare(right, "id"));
  }, [items]);

  const filterPredicate = useCallback(
    (item: { id: string }): boolean => {
      if (!komisariat && !kategori) return true;
      const news = newsById.get(item.id);
      if (!news) return false;
      if (komisariat && commissariatOfItem(news) !== komisariat) return false;
      if (kategori && news.category !== kategori) return false;
      return true;
    },
    [komisariat, kategori, newsById, commissariatOfItem],
  );

  const resetFilters = useCallback(() => {
    setKomisariat("");
    setKategori("");
  }, []);

  return (
    <>
      {conflictNotice ? (
        <p
          role="alert"
          className="mb-4 rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-relaxed text-amber-800"
        >
          <span className="font-semibold">Pengajuan sudah diproses.</span>{" "}
          {conflictNotice}
        </p>
      ) : null}
      <ReviewWorkspace
        items={(items ?? []).map((news) => ({
          id: news.id,
          title: news.title,
          subtitle: newsBylineText(
            newsBylineParts({ author: news.author, publisher: news.publisher }),
          ),
          context: `${news.category ?? "Tanpa kategori"} - ${
            news.commissariat?.name ?? "Kanal GenBI Jatim"
          }`,
          submittedAt: news.updatedAt,
          statusLabel:
            NEWS_STATUS_LABEL[news.publicationStatus] ?? news.publicationStatus,
          statusClass: newsStatusClass(news.publicationStatus),
        }))}
        loading={items === null && error === null}
        error={items === null ? error : null}
        onRetry={reload}
        onRefresh={reload}
        searchPlaceholder="Cari judul, penerbit, atau kategori berita..."
        emptyTitle="Tidak ada berita menunggu persetujuan"
        emptyBody="Berita yang diajukan sekretaris komisariat akan muncul di sini."
        filtersActive={komisariat !== "" || kategori !== ""}
        onResetFilters={resetFilters}
        filters={
          <>
            <div className="min-w-[170px]">
              <label className={LABEL_CLEAN} htmlFor="review-berita-komisariat">
                Komisariat
              </label>
              <select
                id="review-berita-komisariat"
                value={komisariat}
                onChange={(event) => setKomisariat(event.target.value)}
                className={FIELD_CLEAN}
              >
                <option value="">Semua komisariat</option>
                {komisariatOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[140px]">
              <label className={LABEL_CLEAN} htmlFor="review-berita-kategori">
                Kategori
              </label>
              <select
                id="review-berita-kategori"
                value={kategori}
                onChange={(event) => setKategori(event.target.value)}
                className={FIELD_CLEAN}
              >
                <option value="">Semua kategori</option>
                {kategoriOptions.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
        filterPredicate={
          komisariat !== "" || kategori !== "" ? filterPredicate : undefined
        }
        renderDetail={(item) => {
          const news = newsById.get(item.id);
          return news ? <NewsApprovalDetail news={news} /> : null;
        }}
        onApprove={async (item) => {
          await publishNews(item.id);
        }}
        onReject={async (item, reason) => {
          await transitionNews(item.id, "REJECTED", reason);
        }}
        onConflict={(message) => {
          setConflictNotice(message);
          reload();
        }}
      />
    </>
  );
}
