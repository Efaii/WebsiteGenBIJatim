import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { Container } from "@/components/Container";
import { cn } from "@/lib/utils";

/**
 * Kerangka visual halaman status penuh: 404, galat global, dan periode kosong.
 *
 * Kenapa dipisah dari halamannya: ketiganya memakai pola yang sama (label kecil,
 * judul besar, satu kalimat penjelas, satu tombol, lalu angka raksasa samar
 * sebagai tekstur latar). Sebelumnya pola itu hanya hidup di dalam
 * `ProfilPeriodeKosong`, sehingga halaman 404 dan galat global tidak bisa ikut
 * memakainya tanpa menyalin seluruh markup.
 *
 * Kenapa komponen ini tidak menyentuh Navbar/Footer/provider apa pun: halaman
 * galat global (`app/global-error.tsx`) merender dokumennya sendiri dan Next
 * mengganti root layout, jadi `ContactModalProvider` tidak ada di sana. Navbar
 * dan Footer memanggil `useContactModal()` yang melempar galat bila provider
 * tidak ada. Chrome situs tetap dipasang oleh halaman pemakainya, bukan di sini.
 *
 * Komponen ini murni presentasional (tanpa hook, tanpa akses API server) supaya
 * aman diimpor dari server component maupun client component.
 */

/** Kelas tombol utama halaman status, dipakai juga oleh halaman yang butuh elemen lain. */
export const statusPageCtaClass =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full bg-genbi-blue px-7 text-sm font-semibold text-white shadow-[0_12px_26px_-14px_rgba(16,42,92,0.65)] transition-colors hover:bg-genbi-blue-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60";

/** Kelas aksi sekunder (jalan keluar cadangan) dengan bobot visual lebih rendah. */
export const statusPageSecondaryClass =
  "inline-flex h-12 items-center justify-center gap-2 rounded-full border border-slate-300 bg-white px-6 text-sm font-semibold text-slate-700 transition-colors hover:border-genbi-blue hover:text-genbi-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60";

const defaultPadding = "pt-28 md:pt-32";

export function StatusPageMain({
  eyebrow,
  title,
  description,
  texture,
  actions,
  paddingClassName = defaultPadding,
  className,
}: {
  /** Label kecil di atas judul, mis. `Error 404`. */
  eyebrow: string;
  title: string;
  description: React.ReactNode;
  /** Angka raksasa samar di dasar halaman, murni tekstur: `404`, `500`, atau periode. */
  texture?: string;
  /** Deretan tombol/tautan jalan keluar. */
  actions?: React.ReactNode;
  /** Padding atas; halaman tanpa Navbar perlu nilai lebih kecil. */
  paddingClassName?: string;
  className?: string;
}) {
  return (
    <main
      className={cn(
        "relative isolate flex flex-1 flex-col overflow-hidden",
        paddingClassName,
        className,
      )}
    >
      {/* Tekstur kisi halus seperti latar rujukan, memakai utilitas yang ada. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-grid-slate-50" />

      <Container className="relative z-10 flex flex-1 items-center justify-center py-12">
        <div className="mx-auto flex max-w-4xl flex-col items-center text-center">
          <p className="font-heading text-xs font-extrabold uppercase tracking-[0.18em] text-slate-500">
            {eyebrow}
          </p>
          <h1 className="mt-4 text-balance font-heading text-[2rem] font-bold leading-[1.15] tracking-tight text-genbi-ink md:text-[2.75rem] lg:text-[3rem]">
            {title}
          </h1>
          <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-slate-600 md:text-base">
            {description}
          </p>
          {actions ? (
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">{actions}</div>
          ) : null}
        </div>
      </Container>

      {/*
       * Angka raksasa sebagai tekstur, bukan informasi: diredupkan dengan
       * text-slate-100, tidak bisa dipilih, dan tepi bawahnya dipotong oleh
       * `overflow-hidden` induknya.
       */}
      {texture ? (
        <p
          aria-hidden="true"
          className="pointer-events-none relative -mb-[0.22em] select-none whitespace-nowrap text-center font-heading text-[clamp(4rem,14vw,14rem)] font-bold leading-[0.85] tracking-tight text-slate-100"
        >
          {texture}
        </p>
      ) : null}
    </main>
  );
}

/** Pita gradien penutup dengan warna GenBI. */
export function StatusPageBand({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("h-1.5 w-full bg-gradient-to-r from-genbi-blue via-genbi-cyan to-genbi-yellow", className)}
    />
  );
}

/** Tautan utama halaman status. Memakai `next/link` supaya navigasi tetap lunak. */
export function StatusPageLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className={statusPageCtaClass}>
      {label}
      <ArrowRight size={17} aria-hidden="true" />
    </Link>
  );
}
