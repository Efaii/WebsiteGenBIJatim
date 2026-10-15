"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Container } from "@/components/Container";
import { profileMediaSrc } from "@/lib/utils";
import type { ProfileDivision } from "@/lib/services/profile-content.service";

/*
 * Struktur organisasi tingkat korwil dengan carousel ala feed Instagram.
 *
 * Revisi terakhir (Oktober 2026), dua kali:
 * 1. Nama dan jabatan sudah tercetak di dalam foto kiriman pemilik produk,
 *    sehingga tidak ada lagi caption di bawah gambar; yang tersisa di bawah
 *    gambar hanya kontrol slider.
 * 2. Header judul divisi di dalam kartu DIHAPUS (revisi pemilik produk),
 *    jadi isi kartu hanya gambar lalu kontrol slider. Judulnya memang sudah
 *    tercetak besar di dalam gambar kiriman, sehingga header putih di atas
 *    gambar cuma mengulang dan membuat kartu terbaca bertingkat. Nama divisi
 *    tetap tersedia untuk pembaca layar lewat h3 `sr-only` dan alt foto
 *    pertama.
 *    Karena gambar kini menempel ke tepi atas kartu, sudut atas dibuat hampir
 *    kotak (6px, bukan `rounded-media` 24px) supaya sudut foto tidak terlihat
 *    terpotong; sudut bawah tetap membulat 24px.
 *
 * Semua slide berupa gambar dari `public/assets/struktur/`: cover kelompok
 * (file tanpa angka) lalu foto anggota bernomor.
 *
 * Sejak konten Profil dikelola per periode di CMS, komponen ini menerima props
 * (`heading`, `description`, `divisions`) sehingga pratinjau editor memakai
 * komponen yang sama persis dengan halaman publik. Judul dan deskripsi struktur
 * memakai token `{period}` yang sudah disubstitusi pemanggil.
 */

function DivisionCard({ division }: { division: ProfileDivision }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  /*
   * Hanya slide yang sudah punya gambar yang dirender. Di halaman publik semua
   * slot terisi (validasi simpan menolak yang belum), sedangkan di pratinjau
   * editor slot kosong tidak boleh menjadi `next/image` tanpa `src`.
   */
  const slides = division.images.filter((image) => image.src);
  const slideCount = slides.length;

  function goTo(target: number) {
    const el = trackRef.current;
    if (!el) return;
    const next = Math.min(Math.max(target, 0), slideCount - 1);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({
      left: next * el.clientWidth,
      behavior: reduce ? "auto" : "smooth",
    });
    setIndex(next);
  }

  function handleScroll() {
    const el = trackRef.current;
    if (!el) return;
    const next = Math.round(el.scrollLeft / el.clientWidth);
    if (next !== index) setIndex(next);
  }

  /* Judul divisi tidak lagi tampil di kartu; tetap ada untuk pembaca layar. */
  if (slideCount === 0) {
    /*
     * Slot foto belum diisi (pratinjau editor). Kotak netral tanpa kontrol
     * supaya tinggi kartu tetap sama dengan kartu yang sudah punya foto.
     */
    return (
      <article className="flex h-full min-w-0 flex-col overflow-hidden rounded-t-[6px] rounded-b-media border border-genbi-line bg-white">
        <h3 className="sr-only">{division.title}</h3>
        <div className="aspect-[3/4] w-full bg-genbi-light" />
      </article>
    );
  }

  /* Indeks aman: pratinjau bisa menyusutkan jumlah slide saat konten diedit. */
  const current = Math.min(index, slideCount - 1);

  return (
    <article className="flex h-full min-w-0 flex-col overflow-hidden rounded-t-[6px] rounded-b-media border border-genbi-line bg-white">
      <h3 className="sr-only">{division.title}</h3>
      <div className="flex flex-1 flex-col">
        {/* Jalur slide: tanpa scrollbar, geser per satu kartu. */}
        <div
          ref={trackRef}
          onScroll={handleScroll}
          className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {slides.map((image, imageIndex) => (
            <div
              key={`${imageIndex}-${image.src}`}
              className="w-full shrink-0 snap-center"
            >
              <div className="relative aspect-[3/4] w-full bg-genbi-light">
                <Image
                  src={profileMediaSrc(image.src)}
                  alt={
                    image.alt ||
                    (imageIndex === 0
                      ? `Foto kelompok divisi ${division.title}`
                      : `Foto anggota divisi ${division.title} ${imageIndex}`)
                  }
                  fill
                  sizes="(max-width: 768px) 90vw, (max-width: 1024px) 45vw, (max-width: 1440px) 22vw, 310px"
                  className="object-contain"
                />
              </div>
            </div>
          ))}
        </div>

        {/* Kontrol slider: panah dan titik, tepat di bawah gambar. */}
        <div className="flex items-center justify-between border-t border-genbi-line px-4 py-3">
          <button
            type="button"
            onClick={() => goTo(current - 1)}
            disabled={current === 0}
            aria-label="Slide sebelumnya"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-genbi-light hover:text-genbi-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genbi-blue disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <p aria-live="polite" aria-atomic="true" className="text-sm tabular-nums text-slate-500">
            <span className="sr-only">{division.title}, slide </span>
            <span className="font-semibold text-genbi-ink">{current + 1}</span>
            <span aria-hidden="true"> / </span>
            <span className="sr-only"> dari </span>
            {slideCount}
          </p>
          <button
            type="button"
            onClick={() => goTo(current + 1)}
            disabled={current === slideCount - 1}
            aria-label="Slide berikutnya"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-genbi-light hover:text-genbi-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-genbi-blue disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function ProfilStruktur({
  heading,
  description,
  divisions,
}: {
  heading: string;
  description: string;
  divisions: ProfileDivision[];
}) {
  return (
    <section
      data-section="profil-struktur"
      className="bg-genbi-light py-20 md:py-24 lg:py-28"
    >
      <Container>
        {/*
         * Judul rata kiri mengikuti judul section lain di halaman ini
         * (kegiatan, cerita). Sebelumnya rata tengah dengan latar putih rata,
         * sehingga terbaca sebagai pita pucat tanpa arah.
         */}
        <div className="max-w-[46rem]">
          <h2 className="font-heading text-[1.75rem] font-bold tracking-tight text-slate-900 md:text-[2rem]">
            {heading}
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-slate-600 md:text-base">
            {description}
          </p>
        </div>

        {/*
          Satu tingkat, urut dari kiri: BPH lalu tiga divisi lain (revisi
          pemilik produk). Di layar besar keempat kartu muat sebaris; di
          tablet menjadi 2x2 dan di mobile satu kolom.
        */}
        {divisions.length > 0 && (
          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
            {divisions.map((division, index) => (
              <DivisionCard key={index} division={division} />
            ))}
          </div>
        )}
      </Container>
    </section>
  );
}
