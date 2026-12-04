"use client";

import { BrandSplash } from "@/components/BrandSplash";
import { useCrossSectionFallback } from "@/hooks/useCrossSectionFallback";

/**
 * Fallback akar. Tampil sebelum hidrasi pada muatan awal yang lambat, dan pada
 * navigasi ke rute yang tidak punya `loading.tsx` sendiri (mis. beranda dan
 * halaman kontak).
 *
 * Sebelumnya berkas ini berisi tiga titik biru di atas latar navy gelap dari
 * generasi desain yang sudah tidak dipakai, sehingga sempat berkedip gelap di
 * tengah situs yang serba terang.
 *
 * Dua wajah, satu komponen:
 *
 * - Muatan awal / navigasi di dalam bagian yang sama: splash statis. Belum ada
 *   JavaScript, jadi waktunya sepenuhnya diatur CSS (`app/globals.css`): ia
 *   menahan diri 120 ms, lalu bilah mengisi 0 -> 85% dan berhenti di sana.
 * - Navigasi antar-bagian: komponen ini mengembalikan `null` dan menyerahkan
 *   layar kepada `components/NavigationSplash.tsx`, yang mengurus seluruh
 *   waktunya (termasuk 15% sisa bilah dan pemudaran).
 *
 * Merender fallback ini juga yang mengonfirmasi bahwa navigasi benar-benar
 * berjalan; lihat `hooks/useCrossSectionFallback.ts`.
 */
export default function Loading() {
  const hidden = useCrossSectionFallback();

  if (hidden) return null;

  return <BrandSplash />;
}
