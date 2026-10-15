"use client";

import { useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, FileImage } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Satu gambar galeri berita.
 *
 * `src` null berarti gambar belum punya URL publik (aset masih berstatus
 * STAGED, mis. draft yang belum terbit). Slot seperti itu tetap ditampilkan
 * sebagai penanda "gambar privat (tayang saat terbit)" supaya bentuk pratinjau
 * tidak menyembunyikan gambar yang akan muncul setelah penerbitan.
 */
export type NewsGalleryImage = {
  src: string | null;
  alt?: string;
};

/**
 * Galeri dokumentasi berita: satu gambar tampil penuh (tanpa potongan gambar
 * berikutnya, tanpa scrollbar), dengan tombol panah kiri/kanan di sisi gambar.
 *
 * Semua gambar dirender bertumpuk dan saling berganti lewat opacity supaya
 * perpindahan tidak menggeser layout; hanya tombol dan penghitung yang tampil
 * sebagai kendali.
 *
 * Lebar gambar mengikuti penuh kolom pemakainya. Sebelumnya dipatok `lg:w-[92%]`
 * sehingga selalu tersisa celah kosong di kanan gambar yang menambah kesan
 * lowong di samping kolom kanan; gambar yang mentok kolom membuat batas kolom
 * terbaca tegas.
 *
 * `className` menampung penyesuaian tata letak dari pemakainya (mis. jarak atas
 * atau lebar), sehingga halaman yang menaruh galeri di baris grid sendiri bisa
 * mengaturnya tanpa mengubah bentuk baku komponen ini. Nilainya digabung lewat
 * `cn`, jadi kelas Tailwind yang bertabrakan tetap dimenangkan pemakainya.
 *
 * Dipakai bersama oleh halaman publik `/news/[slug]` dan halaman pratinjau
 * admin, jadi keduanya tidak mungkin berbeda bentuk.
 */
export function NewsGalleryCarousel({
  images,
  title,
  className,
}: {
  images: NewsGalleryImage[];
  title: string;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  if (images.length === 0) return null;

  const total = images.length;
  const go = (direction: number) => setIndex((current) => (current + direction + total) % total);

  return (
    <div className={cn("relative mt-8 bg-genbi-light", className)}>
      <div className="relative aspect-[16/10] w-full overflow-hidden">
        {images.map((image, position) => {
          const alt = image.alt || `Dokumentasi ${position + 1}: ${title}`;
          const classes = cn(
            "object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none",
            position === index ? "opacity-100" : "opacity-0",
          );
          return image.src ? (
            <Image
              key={`${position}-${image.src}`}
              src={image.src}
              alt={alt}
              fill
              priority={position === 0}
              sizes="(max-width: 1024px) 100vw, 875px"
              className={classes}
            />
          ) : (
            <span
              key={`staged-${position}`}
              className={cn(
                "absolute inset-0 flex flex-col items-center justify-center gap-2 bg-genbi-soft/70 text-center text-sm leading-snug text-slate-500 transition-opacity duration-300 ease-out motion-reduce:transition-none",
                position === index ? "opacity-100" : "opacity-0",
              )}
            >
              <FileImage className="h-6 w-6" aria-hidden />
              <span className="max-w-xs px-6">
                <span className="font-semibold text-slate-600">
                  Gambar privat
                </span>
                <br />
                (tayang saat terbit)
              </span>
            </span>
          );
        })}
      </div>

      {total > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Gambar sebelumnya"
            className="absolute top-1/2 left-3 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors duration-200 hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 md:left-4 md:h-11 md:w-11"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Gambar berikutnya"
            className="absolute top-1/2 right-3 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors duration-200 hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 md:right-4 md:h-11 md:w-11"
          >
            <ChevronRight className="h-5 w-5" strokeWidth={2} />
          </button>
          <p
            aria-live="polite"
            className="absolute right-3 bottom-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold tabular-nums text-white md:right-4 md:bottom-4"
          >
            {index + 1} / {total}
          </p>
        </>
      )}
    </div>
  );
}
