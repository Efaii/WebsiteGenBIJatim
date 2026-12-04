"use client";

import { useEffect } from "react";
import Link from "next/link";

import { StatusPageBand, StatusPageMain, statusPageCtaClass, statusPageSecondaryClass } from "@/components/StatusPage";
import "./globals.css";

/**
 * Halaman galat global: kegagalan render yang lolos dari semua `error.tsx`.
 *
 * Kenapa berkas ini harus berupa client component dan merender `<html>`/`<body>`
 * sendiri: Next mengganti root layout sepenuhnya, sehingga `app/layout.tsx`
 * tidak dirender. Artinya `ContactModalProvider` juga tidak ada — jadi Navbar
 * dan Footer TIDAK BOLEH dipakai di sini, karena keduanya memanggil
 * `useContactModal()` yang melempar galat bila provider tidak terpasang.
 * Karena itu halaman ini memakai chrome minimal: lambang, judul, jalan keluar.
 *
 * Kenapa `./globals.css` diimpor di sini: dokumen galat global tidak mewarisi
 * stylesheet mana pun. Tanpa impor ini seluruh kelas Tailwind di bawah tidak
 * punya arti dan halaman tampil tanpa gaya.
 *
 * Kenapa ada blok `<style>` kecil untuk variabel font: `globals.css` memetakan
 * `--font-sans` ke `--font-geist-sans`, dan variabel itu hanya dipasang oleh
 * root layout lewat `next/font`. Di dokumen ini nilainya tidak ada, sehingga
 * `font-family: var(--font-sans), …` menjadi tidak valid dan jatuh ke font
 * bawaan peramban. Blok itu mengisi nilai cadangan bergaya sistem.
 *
 * Catatan metadata: `metadata`/`generateMetadata` tidak didukung di sini; judul
 * dokumen ditulis langsung sebagai `<title>`.
 */
export default function GlobalError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  /** Nama resmi prop di Next 16; `reset` hanya dipertahankan sebagai cadangan. */
  retry?: () => void;
  reset?: () => void;
}) {
  const recover = retry ?? reset;

  useEffect(() => {
    // Galat tetap tercatat supaya bisa dilaporkan apa adanya.
    console.error("[global-error] render gagal:", error);
  }, [error]);

  return (
    <html lang="id">
      <head>
        <title>Terjadi Kesalahan · GenBI Jatim</title>
        <style
          // Nilai cadangan untuk variabel font yang biasanya dipasang root layout.
          dangerouslySetInnerHTML={{
            __html:
              ':root{--font-geist-sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;--font-geist-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}',
          }}
        />
      </head>
      <body className="antialiased min-h-screen bg-white text-slate-900">
        <div className="flex min-h-screen flex-col bg-white text-slate-900">
          {/* Chrome minimal pengganti Navbar: hanya identitas dan jalan pulang. */}
          <header className="w-full border-b border-slate-100">
            <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center px-6 md:px-10 xl:px-16">
              <Link href="/" className="flex items-center gap-2 text-base font-bold tracking-tight">
                <span className="text-genbi-ink">GenBI</span>
                <span className="text-genbi-brand-red">Jatim</span>
              </Link>
            </div>
          </header>

          <StatusPageMain
            eyebrow="Error 500"
            title="Terjadi Kesalahan"
            description={
              <>
                Halaman ini gagal dimuat karena ada gangguan di server. Silakan coba lagi.
                {error.digest ? (
                  <>
                    {" "}
                    Kode kesalahan: <span className="font-mono text-slate-700">{error.digest}</span>.
                  </>
                ) : null}
              </>
            }
            texture="500"
            paddingClassName="pt-16 md:pt-20"
            actions={
              <>
                {recover ? (
                  <button type="button" onClick={() => recover()} className={statusPageCtaClass}>
                    Coba Lagi
                  </button>
                ) : null}
                {/*
                 * Tautan biasa, bukan `retry()`, karena pulang ke beranda memang
                 * harus mengganti pohon halaman — bukan mencoba merender ulang
                 * halaman yang gagal.
                 */}
                <Link href="/" className={statusPageSecondaryClass}>
                  Kembali ke Beranda
                </Link>
              </>
            }
          />

          <StatusPageBand />
        </div>
      </body>
    </html>
  );
}
