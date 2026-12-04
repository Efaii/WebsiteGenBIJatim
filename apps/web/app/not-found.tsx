import type { Metadata } from "next";

import { Footer } from "@/components/footer";
import { Navbar } from "@/components/navbar";
import { StatusPageBand, StatusPageLink, StatusPageMain } from "@/components/StatusPage";

/**
 * Halaman 404 publik untuk seluruh situs.
 *
 * File ini adalah boundary not-found akar: setiap `notFound()` dan setiap URL
 * yang tidak cocok dengan route mana pun berakhir di sini (status HTTP 404,
 * `noindex` disuntik Next otomatis, jadi jangan ditulis manual).
 *
 * Kenapa dirender dengan Navbar dan Footer: sebelumnya halaman ini hanya kotak
 * gelap tanpa navigasi, jadi pengunjung yang salah alamat tidak punya jalan
 * selain tombol kembali. Halaman publik lain di repo ini memasang chrome situs
 * sendiri (bukan dari root layout) — lihat `ProfilPeriodeKosong`, `RouteState`,
 * dan `ProfilView` — dan 404 ikut konvensi itu. `ContactModalProvider` tersedia
 * karena root layout tetap dirender untuk halaman 404, jadi Navbar aman dipakai.
 *
 * Catatan tema: tema terang, mengikuti ADR 0007 (tidak ada mode gelap). Halaman
 * ini menggantikan versi gelap `bg-[#020617]` yang sudah tidak sesuai palet.
 */
export const metadata: Metadata = {
  title: "Halaman Tidak Ditemukan · GenBI Jatim",
  description: "Halaman yang Anda cari tidak tersedia atau sudah dipindahkan.",
};

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <Navbar />

      <StatusPageMain
        eyebrow="Error 404"
        title="Halaman Tidak Ditemukan"
        description="Alamat yang Anda buka tidak tersedia. Halaman mungkin sudah dipindahkan, tautannya salah ketik, atau memang tidak pernah ada. Gunakan menu di atas, atau kembali ke beranda untuk menelusuri halaman lain."
        texture="404"
        actions={<StatusPageLink href="/" label="Kembali ke Beranda" />}
      />

      <StatusPageBand />

      <Footer />
    </div>
  );
}
