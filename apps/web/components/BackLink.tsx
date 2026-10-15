"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";

import { cn } from "@/lib/utils";

/*
 * Tombol "kembali" generik untuk halaman detail.
 *
 * Perilaku (permintaan pemilik produk): kembali ke HALAMAN SEBELUMNYA lewat
 * riwayat peramban, bukan selalu membuka halaman daftar.
 * - Kalau datang dari halaman situs ini (`document.referrer` searah), pakai
 *   `router.back()`.
 * - Kalau tidak, cek riwayat tab: `history.length > 2` berarti ada minimal
 *   satu halaman lain sebelum halaman ini (angka 2 bisa berasal dari entri
 *   awal peramban), baru pakai `router.back()`.
 * - Selain itu (tautan dibuka langsung), jatuh ke `fallbackHref` supaya
 *   tombol tidak diam atau mundur ke halaman kosong.
 * Komponen ini klien karena butuh `useRouter`.
 *
 * `tone` memilih warna teks: `"dark"` (bawaan) untuk latar terang, `"light"`
 * untuk latar biru gelap — di sana `text-genbi-ink/75` nyaris tidak terbaca.
 * Halaman detail program kerja memakai `"light"` karena tombol kembali kini
 * duduk di dalam pita biru.
 */
export function BackLink({
  label,
  fallbackHref,
  tone = "dark",
}: {
  label: string;
  fallbackHref: string;
  tone?: "dark" | "light";
}) {
  const router = useRouter();

  function handleClick() {
    const cameFromThisSite =
      document.referrer !== "" &&
      document.referrer.startsWith(window.location.origin);

    if (cameFromThisSite || window.history.length > 2) {
      router.back();
    } else {
      router.push(fallbackHref);
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        "group inline-flex cursor-pointer items-center gap-2 rounded-sm text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
        tone === "light"
          ? "text-white/85 hover:text-white focus-visible:ring-white/70"
          : "text-genbi-ink/75 hover:text-genbi-blue focus-visible:ring-genbi-blue/60",
      )}
    >
      <ArrowLeft
        size={16}
        className="transition-transform group-hover:-translate-x-0.5"
      />
      {label}
    </button>
  );
}
