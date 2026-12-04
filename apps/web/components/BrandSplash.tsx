/**
 * Wajah splash pemuatan rute. Dipakai dua tempat:
 *
 * 1. `app/loading.tsx` — fallback akar yang tampil sebelum hidrasi. Di sana
 *    bilah progres memakai animasi CSS murni karena JavaScript belum berjalan.
 * 2. `components/NavigationSplash.tsx` — lapisan overlay saat navigasi
 *    antar-bagian. Di sana bilah dikendalikan angka `progress` supaya bisa
 *    berhenti di 85%, melompat ke 100%, lalu memudar bersama overlay-nya.
 *
 * Keduanya menampilkan wajah yang SAMA. Itu disengaja: ketika fallback akar
 * sempat tampil lalu overlay mengambil alih, peralihannya tidak terlihat.
 */

import Image from "next/image";

import { cn } from "@/lib/utils";

const BRAND_NAME = "GenBI Jatim";
const [BRAND_LEAD, ...BRAND_REST] = BRAND_NAME.split(" ");
const BRAND_TRAIL = BRAND_REST.join(" ");

export function BrandSplash({
  progress,
  durationMs = 600,
  hold = false,
  label = "Memuat halaman...",
  className,
}: {
  /**
   * Bila diisi (0-100), bilah digerakkan komponen pemanggil. Bila kosong,
   * bilah memakai animasi CSS yang mengisi 0 -> 85% lalu berhenti di sana.
   */
  progress?: number;
  /** Durasi transisi bilah saat `progress` dikendalikan. */
  durationMs?: number;
  /** Nyalakan denyut halus selama bilah berhenti menunggu di 85%. */
  hold?: boolean;
  label?: string;
  className?: string;
}) {
  const controlled = typeof progress === "number";

  return (
    <div
      className={cn(
        "flex min-h-screen w-full flex-col items-center justify-center bg-white px-6",
        !controlled && "animate-splash-in",
        className,
      )}
    >
      {/*
       * Kunci merek: lambang + kata merek dua warna, mengikuti Navbar
       * (`components/navbar/navbarLogo.tsx`) supaya splash tidak terasa seperti
       * halaman lain. Lambang ditandai dekoratif karena teks di sebelahnya
       * sudah menyebut nama organisasi.
       */}
      <div className="flex items-center gap-3">
        <div className="relative h-12 w-12 shrink-0">
          <Image
            src="/assets/logos/genbi.svg"
            alt=""
            fill
            sizes="48px"
            className="object-contain"
            priority
          />
        </div>
        <span className="text-2xl font-bold tracking-tight">
          <span className="text-genbi-ink">{BRAND_LEAD}</span>
          {BRAND_TRAIL ? (
            <span className="text-genbi-brand-red"> {BRAND_TRAIL}</span>
          ) : null}
        </span>
      </div>

      {/*
       * Bilah progres 6px: cukup terlihat sebagai penanda tunggu, tidak lebih
       * menarik perhatian daripada lambang. Sempat 4px, tetapi pada layar
       * lebar bilah itu terbaca sebagai garis ramping, bukan bilah.
       *
       * Saat animasi dimatikan (prefers-reduced-motion), bilah tidak lagi
       * diisi bertahap melainkan langsung penuh — pengguna yang meminta
       * gerakan minimum tetap mendapat penanda "sedang memuat", tanpa gerak.
       */}
      <div
        className="mt-8 h-1.5 w-56 overflow-hidden rounded-full bg-genbi-light"
        aria-hidden="true"
      >
        <div
          className={cn(
            "h-full rounded-full bg-genbi-blue ease-out",
            controlled ? "transition-[width]" : "w-full animate-splash-progress",
            controlled && hold && "animate-splash-hold",
          )}
          style={
            controlled
              ? {
                  width: `${Math.min(100, Math.max(0, progress))}%`,
                  transitionDuration: `${durationMs}ms`,
                }
              : undefined
          }
        />
      </div>

      {/*
       * Status dibacakan pembaca layar tanpa menambah teks yang terlihat.
       * `role="status"` memberi tahu bahwa perubahan ini bukan kegagalan.
       */}
      <p role="status" aria-live="polite" className="sr-only">
        {label}
      </p>
    </div>
  );
}
