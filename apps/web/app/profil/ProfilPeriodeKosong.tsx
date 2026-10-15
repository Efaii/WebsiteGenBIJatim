import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { Container } from "@/components/Container";
import { periodSlug } from "@/lib/services/period.service";

/**
 * Halaman penuh untuk periode profil yang belum punya data publik.
 *
 * Kenapa satu halaman penuh, bukan catatan kecil di dalam hero:
 * Sebelumnya periode kosong tetap menampilkan judul besar, lalu menempelkan
 * keterangan "data belum tersedia" di tengah hero. Hasilnya terbaca seperti
 * halaman rusak: judul menjanjikan periode 2026/2027, sementara isi di bawahnya
 * milik periode lain. Sekarang periode kosong berhenti di satu pesan saja,
 * dengan satu jalan keluar yang jelas, mengikuti pola halaman 404 pada rujukan
 * desain pemilik produk (label kecil, judul besar, satu kalimat penjelas, satu
 * tombol, lalu angka raksasa samar sebagai tekstur latar).
 *
 * Catatan tata letak: angka periode raksasa diletakkan sebagai elemen dalam
 * alur (bukan `absolute`) supaya tidak pernah bertabrakan dengan tombol, lalu
 * dipotong tepi bawahnya dengan margin negatif dan `overflow-hidden` pada
 * `<main>`. Pada layar pendek halaman cukup memanjang dan bisa di-scroll,
 * bukan memotong isi.
 *
 * Catatan tema: memakai chrome situs yang sama dengan halaman publik lain
 * (Navbar dan Footer dirender di sini, bukan di root layout) supaya pengguna
 * tetap punya navigasi. Pita gradien tipis di bawah pesan menggantikan pita
 * gradien pada rujukan, dengan warna GenBI.
 */
export function ProfilPeriodeKosong({
  period,
  recommendedPeriod,
}: {
  /** Periode yang sedang dibuka dan belum berisi data, mis. `2026/2027`. */
  period: string;
  /** Periode lain yang sudah berisi data, dipakai sebagai tombol utama. */
  recommendedPeriod: string | null;
}) {
  const ctaHref = recommendedPeriod ? `/profil/${periodSlug(recommendedPeriod)}` : "/";
  const ctaLabel = recommendedPeriod ? `Cek Periode ${recommendedPeriod}` : "Kembali ke Beranda";

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <Navbar />

      <main
        data-section="profil-periode-kosong"
        className="relative isolate flex flex-1 flex-col overflow-hidden pt-28 md:pt-32"
      >
        {/* Tekstur kisi halus seperti latar rujukan, memakai utilitas yang ada. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-grid-slate-50" />

        <Container className="relative z-10 flex flex-1 items-center justify-center py-12">
          <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
            <p className="font-heading text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
              Periode {period}
            </p>
            <h1 className="mt-4 text-balance font-heading text-[2rem] font-bold leading-[1.15] tracking-tight text-genbi-ink md:text-[2.75rem] lg:text-[3rem]">
              Data Periode Ini Belum Tersedia
            </h1>
            <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-slate-600 md:text-base">
              Data kepengurusan, program kerja, dan dokumentasi kegiatan GenBI Jawa Timur untuk
              periode {period} belum dipublikasikan.
              {recommendedPeriod
                ? ` Silakan telusuri periode ${recommendedPeriod} untuk melihat profil lengkap, visi dan misi, serta capaian yang sudah terdokumentasi.`
                : " Silakan kembali ke beranda untuk menelusuri halaman lain yang sudah tersedia."}
            </p>
            <Link
              href={ctaHref}
              className="mt-9 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-genbi-blue px-7 text-sm font-semibold text-white shadow-[0_12px_26px_-14px_rgba(16,42,92,0.65)] transition-colors hover:bg-genbi-blue-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2"
            >
              {ctaLabel}
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </Container>

        {/*
         * Angka periode raksasa sebagai tekstur, bukan informasi: diredupkan
         * dengan text-slate-100, tidak bisa dipilih, dan tepi bawahnya dipotong
         * oleh `overflow-hidden` induknya.
         */}
        <p
          aria-hidden="true"
          className="pointer-events-none relative -mb-[0.22em] select-none whitespace-nowrap text-center font-heading text-[clamp(4rem,14vw,14rem)] font-bold leading-[0.85] tracking-tight text-slate-100"
        >
          {period}
        </p>
      </main>

      {/* Pita gradien penutup, padanan warna GenBI dari pita pada rujukan. */}
      <div
        aria-hidden="true"
        className="h-1.5 w-full bg-gradient-to-r from-genbi-blue via-genbi-cyan to-genbi-yellow"
      />

      <Footer />
    </div>
  );
}
