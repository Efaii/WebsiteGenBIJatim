"use client";

import Link from "next/link";
import { useEffect } from "react";
import { RefreshCw, ShieldAlert, TriangleAlert } from "lucide-react";

import { ADMIN_BADGE, BTN_CLEAN_PRIMARY, BTN_CLEAN_SECONDARY, SURFACE } from "@/app/admin/ui";

/*
 * Batas galat KHUSUS area admin.
 *
 * Tanpa berkas ini, galat render pada halaman admin naik ke `app/error.tsx`,
 * yang merender Navbar/Footer PUBLIK — sehingga operator yang sedang mengurus
 * data melihat "Konten gagal dimuat" berbalut tampilan pengunjung, tanpa cara
 * kembali ke panel. Batas ini menjaga kegagalan tetap di dalam konteks admin.
 *
 * Ini jaring pengaman, bukan pengganti penanganan galat yang benar di halaman:
 * pesan yang dapat dibaca operator tetap harus datang dari halaman itu sendiri.
 */
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Galat tetap tercatat di konsol peramban supaya dapat dilaporkan apa adanya.
    console.error("[admin] render gagal:", error);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-16">
      <div className={`${SURFACE} w-full max-w-xl p-6`}>
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-red-200 bg-red-50">
            <TriangleAlert className="h-5 w-5 text-red-500" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <span className={ADMIN_BADGE}>
              <ShieldAlert className="h-3 w-3" aria-hidden />
              Panel Admin
            </span>
            <h1 className="mt-2 text-lg font-semibold text-slate-900">
              Halaman admin gagal ditampilkan
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-600" role="alert">
              Terjadi kesalahan saat merender halaman ini, jadi isinya tidak dapat
              ditampilkan. Tidak ada data yang berubah karena kegagalan tampilan ini —
              periksa kembali daftar sebelum mengulang tindakan apa pun.
            </p>
            {error.message ? (
              <p className="mt-3 rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-600 break-words">
                {error.message}
                {error.digest ? ` (digest: ${error.digest})` : ""}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className={BTN_CLEAN_PRIMARY} onClick={() => reset()}>
                <RefreshCw className="h-4 w-4" aria-hidden />
                Coba lagi
              </button>
              <Link href="/admin" className={BTN_CLEAN_SECONDARY}>
                Kembali ke Dasbor Admin
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
