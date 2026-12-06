"use client";

import { useState } from "react";
import Image from "next/image";
import { Minus, Plus } from "lucide-react";
import { Container } from "@/components/Container";
import { profileMediaSrc } from "@/lib/utils";
import type {
  ProfileHighlight,
  ProfileMedia,
} from "@/lib/services/profile-content.service";

/*
 * "Apa saja yang telah kami lakukan?": panel putih yang mengambang di atas
 * latar kuning penuh (mengikuti referensi "Kenapa memilih kami ?" dari
 * Sauyunan Creation). Judul di kiri atas, accordion proker bernomor mulai
 * dari atas panel supaya sejajar dengan judul, dan kolase empat foto
 * landscape memakai komposisi asimetris yang sama dengan Beranda. Semua item
 * accordion tertutup pada load pertama supaya tinggi daftar proker dan tinggi
 * kolase foto di kiri tetap setara.
 *
 * Komposisi (revisi terakhir, keputusan pemilik produk):
 * - latar section ini KUNING PENUH, bukan pita setengah tinggi — versi pita
 *   terlihat tanggung, jadi seluruh section memakai kuning brand;
 * - panel berlatar putih polos (sebelumnya gradient biru pudar) dengan
 *   shadow lembut supaya mengambang jelas di atas kuning;
 * - panel tetap di dalam document flow (bukan absolute), jadi section
 *   berikutnya tidak pernah tertutup dan tinggi halaman ikut menyesuaikan.
 *
 * Warna di dalam panel putih: judul navy (`genbi-ink`, kontras ~12:1),
 * nomor item biru brand sebagai aksen, judul item navy, dan deskripsi proker
 * HITAM (`slate-900`, bukan abu pudar) supaya isinya terbaca tegas.
 *
 * Panel tiap item memuat deskripsi saja. Tautan dokumentasi sengaja tidak
 * ditampilkan di sini; dokumentasi menyeluruh akan tampil di section Cerita
 * Kami (keputusan pemilik produk).
 *
 * Blok kutipan biru menempel di bawah panel mengikuti gaya referensi: sisi
 * kanannya menyambung dengan tepi kanan panel di atasnya (overlap 32px, sama
 * dengan radius panel), tepi kirinya menjorok ke dalam dengan sudut kiri atas
 * siku, dan sudut bawah kiri-kanannya membulat. Panel tetap di layer depan
 * (z-10) supaya blok kutipan tidak pernah menutupinya.
 *
 * Sudut kanan-bawah panel sengaja KOTAK (bukan `rounded-feature` penuh):
 * tepi kanan panel jadi turun lurus menyambung tepi kanan blok kutipan tanpa
 * lekuk, sedangkan sudut lain tetap membulat. Blok kutipan di bawahnya tidak
 * ikut diubah.
 *
 * Animasi buka-tutup memakai trik grid-template-rows 0fr/1fr supaya tingginya
 * bisa dianimasikan murni dengan CSS, dan otomatis dimatikan saat pengunjung
 * memakai `prefers-reduced-motion`.
 *
 * Sejak konten Profil dikelola per periode di CMS, seluruh isi section ini
 * datang lewat props (`heading`, `items`, `photos`, `quote`) sehingga pratinjau
 * editor memakai komponen yang sama persis dengan halaman publik. Slot foto
 * yang belum diisi dilewati, bukan diganti gambar lain.
 */
// Local, single-use surface treatment; do not recolor shared GenBI tokens.
const SECTION_SURFACE = "bg-[#FFD83D]";
const CARD_SURFACE = "bg-white";

// Baris aktif/hover memakai biru langit tipis supaya tetap terlihat di atas
// kartu putih (tint putih transparan tidak lagi terbaca sejak kartu jadi putih).
const ROW_TINT_OPEN = "bg-genbi-light";
const ROW_TINT_HOVER = "hover:bg-genbi-light/60 focus-within:bg-genbi-light/60";

/*
 * Deskripsi proker sengaja hitam pekat, bukan abu pudar: pemilik produk
 * meminta isi prokernya tegas terbaca. `slate-900` sama dengan warna teks
 * dasar halaman ini.
 */
const BODY_TEXT = "text-slate-900";

const FOUR_PHOTO_SPANS = [
  "col-span-6",
  "col-span-6",
  "col-span-5",
  "col-span-7",
] as const;

const SIX_PHOTO_SPANS = [
  "col-span-7",
  "col-span-5",
  "col-span-5",
  "col-span-7",
  "col-span-8",
  "col-span-4",
] as const;

const FIVE_PHOTO_SPANS = [
  "col-span-7",
  "col-span-5",
  "col-span-5",
  "col-span-7",
  "col-span-12",
] as const;

const photoLayoutFor = (count: number) => {
  if (count <= 4) {
    return {
      gridClass: "aspect-[4/3] grid-rows-[1.28fr_1fr]",
      spans: FOUR_PHOTO_SPANS,
    };
  }
  return {
    gridClass:
      "aspect-square md:aspect-[6/5] lg:aspect-[5/6] grid-rows-[1.18fr_0.95fr_1.12fr]",
    spans: count === 5 ? FIVE_PHOTO_SPANS : SIX_PHOTO_SPANS,
  };
};

const photoSizesFor = (span: string) => {
  if (span === "col-span-12") return "(max-width: 1024px) 90vw, 44vw";
  if (span === "col-span-8" || span === "col-span-7") {
    return "(max-width: 1024px) 58vw, 28vw";
  }
  return "(max-width: 1024px) 45vw, 22vw";
};

export function ProfilHighlights({
  heading,
  items,
  photos,
  quote,
}: {
  heading: string;
  items: ProfileHighlight[];
  photos: ProfileMedia[];
  quote: string;
}) {
  /*
   * Semua item TERTUTUP saat halaman pertama dibuka (revisi pemilik produk):
   * sebelumnya item pertama terbuka otomatis, dan tinggi daftar proker yang
   * terbuka itu tidak setara dengan tinggi kolase foto di sebelah kirinya.
   * `-1` berarti tidak ada indeks yang cocok, jadi semua panel tertutup.
   */
  const [openIndex, setOpenIndex] = useState(-1);
  const visiblePhotos = photos.filter((photo) => photo.src.trim().length > 0).slice(0, 6);
  const { gridClass, spans } = photoLayoutFor(visiblePhotos.length);

  return (
    <section
      data-section="profil-highlights"
      className={`${SECTION_SURFACE} py-20 md:py-24 lg:py-28`}
    >
      <Container>
        <div className="relative">
          <div
            data-highlight-card
            className={`relative z-10 rounded-t-feature rounded-bl-feature px-6 py-10 shadow-[0_16px_40px_rgba(15,48,105,0.10)] md:px-10 md:py-12 lg:px-14 lg:py-14 ${CARD_SURFACE}`}
          >
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-14">
              {/* Kiri: judul, lalu kolase foto asimetris (2 baris utk 4 foto, 3 baris utk 5-6 foto). */}
              <div>
                <h2 className="font-heading text-[1.75rem] font-bold tracking-tight text-genbi-ink md:text-[2rem]">
                  {heading}
                </h2>
                <div className={`mt-8 grid grid-cols-12 gap-3 md:mt-10 md:gap-4 ${gridClass}`}>
                  {visiblePhotos.map((photo, index) => {
                    const span = spans[index] ?? "col-span-6";
                    return (
                      <div
                        key={`${index}-${photo.src}`}
                        className={`group relative overflow-hidden rounded-card bg-genbi-light ${span}`}
                      >
                        <Image
                          src={profileMediaSrc(photo.src)}
                          alt={photo.alt}
                          fill
                          sizes={photoSizesFor(span)}
                          className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02] motion-reduce:transition-none"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Kanan: accordion mulai dari atas panel, sejajar judul. */}
              <ul>
                {items.map((item, index) => {
                  const open = index === openIndex;
                  return (
                    <li
                      key={index}
                      className={`-mx-3 rounded-thumb border-b border-[#C3D8FF]/70 px-3 transition-colors duration-200 last:border-b-0 motion-reduce:transition-none ${
                        open ? ROW_TINT_OPEN : ROW_TINT_HOVER
                      }`}
                    >
                      <h3>
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={`profil-highlight-${index}`}
                          onClick={() => setOpenIndex(open ? -1 : index)}
                          className="group flex w-full cursor-pointer items-center gap-4 rounded-thumb py-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2 md:py-5"
                        >
                          <span className="w-8 shrink-0 font-heading text-sm font-bold tabular-nums text-genbi-blue">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <span className="min-w-0 flex-1 font-heading text-base font-bold text-genbi-ink md:text-lg">
                            {item.title}
                          </span>
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors duration-200 motion-reduce:transition-none ${
                              open
                                ? "border-genbi-blue bg-genbi-blue text-white"
                                : "border-[#C3D8FF] bg-white text-genbi-blue group-hover:border-genbi-blue"
                            }`}
                          >
                            {open ? (
                              <Minus size={14} aria-hidden="true" />
                            ) : (
                              <Plus size={14} aria-hidden="true" />
                            )}
                          </span>
                        </button>
                      </h3>
                      <div
                        id={`profil-highlight-${index}`}
                        className={`grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none ${
                          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
                        }`}
                      >
                        {/* Divider belongs to the row; avoid a second line inside the open panel. */}
                        <div className="overflow-hidden">
                          <p
                            className={`pt-4 pb-4 pl-12 pr-2 text-sm leading-relaxed md:pt-5 md:pb-5 md:text-base ${BODY_TEXT}`}
                          >
                            {item.summary}
                          </p>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>

          {/*
            Blok kutipan: tuck di bawah panel (panel z-10 menutup bagian atas
            blok), tepi kanan sejajar panel, kiri menjorok ke dalam.
          */}
          <blockquote className="-mt-8 ml-6 rounded-b-media bg-genbi-blue px-6 pb-6 pt-12 text-white md:ml-16 md:px-10 md:pb-8 md:pt-14 lg:ml-24">
            <p className="font-heading text-base font-semibold leading-relaxed md:text-lg">
              {quote}
            </p>
          </blockquote>
        </div>
      </Container>
    </section>
  );
}
