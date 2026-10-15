"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { Container } from "@/components/Container";
import { StateMessage } from "@/components/StateMessage";
import {
  newsAssetUrl,
  type PublicNewsSummary,
} from "@/lib/services/news.service";
import {
  ALL_CATEGORIES,
  categoryLabel,
  presentCategories,
} from "@/lib/news-category";
import { ArrowRight, ChevronRight, Newspaper, Search } from "lucide-react";

/** Berita + label tanggal yang sudah diformat server (lihat page.tsx). */
export type NewsListItem = PublicNewsSummary & { dateLabel: string | null };

/**
 * Halaman arsip berita.
 *
 * Susunannya dua bagian, mengikuti hero halaman profil:
 * 1. Bidang biru penuh berisi breadcrumb dan judul halaman — warna, gradien,
 *    dan fontnya disamakan dengan `data-section="profil-hero"` di
 *    `app/profil/ProfilView.tsx`.
 * 2. Arsip berlatar PUTIH penuh: filter kategori, pencarian, jumlah hasil, dan
 *    grid kartu. Toolbar sengaja ikut turun ke area putih ini, bukan tinggal di
 *    bidang biru, supaya menyatu dengan daftar yang disaringnya.
 *
 * Kartu memakai `rounded-lg` (16px, sama dengan `--radius` dasar), bukan
 * `rounded-feature` (32px): di skala radius `globals.css`, 32px dipesan untuk
 * kartu fitur besar (3 Pilar), dan di arsip berita sudut sebesar itu terbaca
 * terlalu bulat.
 *
 * Tanpa animasi masuk; hanya transisi hover, mengikuti halaman detail berita.
 *
 * Tanggal TIDAK diformat di sini: label datang dari server supaya hasil
 * render server dan klien tidak pernah berbeda (pola yang sama dengan
 * section berita di beranda).
 */

/** Gaya judul di bidang biru, disalin dari hero halaman profil. */
const HERO_TITLE_CLASS =
  "mx-auto max-w-[58rem] text-balance font-heading text-[2rem] font-bold leading-[1.12] tracking-tight text-white md:text-[2.5rem] lg:text-[2.75rem]";

const ALL = ALL_CATEGORIES;

export default function NewsClient({
  initialNews,
}: {
  initialNews: NewsListItem[];
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>(ALL);

  // Chip dibangun dari data yang benar-benar ada, bukan daftar tetap: filter
  // yang pasti kosong tidak perlu ditampilkan. Aturan + urutannya hidup di
  // `lib/news-category.ts` supaya sama dengan blok Kategori di detail berita.
  const categories = [ALL, ...presentCategories(initialNews)];

  const normalizedQuery = searchTerm.trim().toLowerCase();
  const filteredNews = initialNews.filter((news) => {
    const matchesCategory =
      selectedCategory === ALL || news.category === selectedCategory;
    const matchesQuery =
      normalizedQuery === "" ||
      `${news.title} ${news.excerpt} ${news.category ?? ""}`
        .toLowerCase()
        .includes(normalizedQuery);
    return matchesCategory && matchesQuery;
  });
  const isFiltering = selectedCategory !== ALL || normalizedQuery !== "";

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900 selection:bg-genbi-blue selection:text-white">
      <Navbar />

      {/*
       * 1. Judul halaman: bidang biru penuh dengan breadcrumb, disamakan
       * dengan hero halaman profil — gradien, warna teks, ukuran judul, dan
       * padding-nya sama persis (`profil-hero` memakai pb-16 pt-32
       * md:pb-20 md:pt-36). Padding atas itu yang menjaga judul tetap di
       * bawah navbar `fixed` (96px di desktop); dua lingkaran blur di sudut
       * adalah hiasan yang sama dengan halaman profil.
       */}
      <section
        data-section="berita-hero"
        className="relative isolate overflow-hidden bg-gradient-to-br from-genbi-ink via-genbi-blue-hover to-genbi-blue pb-16 pt-32 text-white md:pb-20 md:pt-36"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-[380px] w-[380px] rounded-full bg-white/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -left-24 h-[360px] w-[360px] rounded-full bg-genbi-cyan/10 blur-3xl"
        />
        <Container className="relative z-10 text-center">
          <nav
            aria-label="Breadcrumb"
            className="mx-auto mb-7 w-fit rounded-full border border-white/20 bg-white/10 px-5 py-2 text-sm text-white/90 backdrop-blur-sm"
          >
            <ol className="flex items-center gap-2">
              <li>
                <Link href="/" className="transition-colors hover:text-white">
                  Beranda
                </Link>
              </li>
              <li aria-hidden="true">
                <ChevronRight size={15} />
              </li>
              <li
                aria-current="page"
                className="font-semibold text-genbi-yellow"
              >
                Berita
              </li>
            </ol>
          </nav>
          <h1 className={HERO_TITLE_CLASS}>
            Berita &amp; Kegiatan{" "}
            <span className="whitespace-nowrap text-genbi-yellow">
              GenBI Jawa Timur
            </span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-white/85 md:text-lg">
            Informasi terkini, artikel, dan highlight kegiatan GenBI tingkat
            provinsi Jawa Timur.
          </p>
        </Container>
      </section>

      {/*
       * 2. Arsip: seluruh area di bawah hero berlatar putih penuh. Filter
       * kategori dan pencarian diletakkan di sini, bukan di bidang biru,
       * supaya toolbar menyatu dengan daftar yang disaringnya.
       */}
      <main className="flex-1 bg-white pb-20 pt-10 md:pt-14">
        <Container>
          {/* Filter kategori + pencarian, satu baris seperti toolbar awardee. */}
          <div className="flex flex-wrap items-center gap-2.5">
            {categories.map((category) => {
              const isActive = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  aria-pressed={isActive}
                  className={`h-10 cursor-pointer rounded-md border px-3.5 text-sm font-semibold shadow-sm transition-colors focus-visible:border-genbi-blue focus-visible:outline-none ${
                    isActive
                      ? "border-genbi-blue bg-genbi-blue text-white hover:bg-genbi-blue-hover"
                      : "border-genbi-line bg-white text-slate-600 hover:border-genbi-bright hover:text-genbi-blue"
                  }`}
                >
                  {categoryLabel(category)}
                </button>
              );
            })}

            <div className="relative min-w-[220px] flex-1 basis-[240px] md:ml-auto md:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                aria-label="Cari berita"
                placeholder="Cari berita..."
                className="h-10 w-full rounded-md border border-genbi-line bg-white pl-10 pr-3.5 text-sm text-slate-900 shadow-sm transition-colors placeholder:text-slate-500 hover:border-genbi-bright focus:border-genbi-blue focus:outline-none"
              />
            </div>
          </div>

          {/* Jumlah hasil */}
          <p className="mt-4 text-sm text-slate-500">
            {isFiltering ? (
              <>
                Menampilkan{" "}
                <span className="font-semibold text-slate-700">
                  {filteredNews.length}
                </span>{" "}
                dari{" "}
                <span className="font-semibold text-slate-700">
                  {initialNews.length}
                </span>{" "}
                berita.
              </>
            ) : (
              <>
                <span className="font-semibold text-slate-700">
                  {initialNews.length}
                </span>{" "}
                berita.
              </>
            )}
          </p>

          {/* Daftar berita */}
          {filteredNews.length > 0 ? (
            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
              {filteredNews.map((news) => {
                const cover =
                  newsAssetUrl(news.images?.[0] ?? news.coverImage) ?? null;
                const secondary = news.category
                  ? categoryLabel(news.category)
                  : null;
                return (
                  <Link
                    key={news.id}
                    href={`/news/${news.slug}`}
                    className="group flex h-full flex-col overflow-hidden rounded-lg border border-genbi-line bg-white shadow-sm transition-all duration-300 ease-out hover:-translate-y-1 hover:border-genbi-bright hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/60"
                  >
                    <div className="relative aspect-[2/1] w-full shrink-0 overflow-hidden bg-genbi-light">
                      {cover ? (
                        <Image
                          src={cover}
                          alt={news.title}
                          fill
                          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 50vw, 33vw"
                          className="object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
                        />
                      ) : (
                        <span className="absolute inset-0 flex items-center justify-center">
                          <Newspaper
                            className="h-10 w-10 text-slate-300"
                            aria-hidden="true"
                          />
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col p-5 md:p-6">
                      {(news.dateLabel || secondary) && (
                        <p className="text-[13px] font-medium text-slate-500">
                          {news.dateLabel}
                          {news.dateLabel && secondary ? (
                            <span aria-hidden="true"> · </span>
                          ) : null}
                          {secondary}
                        </p>
                      )}
                      <h2 className="mt-2 line-clamp-2 text-lg font-bold leading-snug text-slate-900 transition-colors duration-200 group-hover:text-genbi-blue">
                        {news.title}
                      </h2>
                      <p className="mt-3 line-clamp-2 text-[15px] leading-relaxed text-slate-600">
                        {news.excerpt}
                      </p>
                      <span className="mt-auto inline-flex items-center gap-1.5 pt-5 text-sm font-semibold text-genbi-blue">
                        Baca Selengkapnya
                        <ArrowRight
                          className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <StateMessage
              className="mt-6"
              title="Tidak ada berita yang cocok"
              description="Coba ubah kata kunci pencarian atau pilih kategori lain."
            />
          )}
        </Container>
      </main>

      <div className="relative border-t border-genbi-line bg-white">
        <Footer />
      </div>
    </div>
  );
}
