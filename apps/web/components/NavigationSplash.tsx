"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { BrandSplash } from "@/components/BrandSplash";
import {
  getPendingNavigation,
  isCrossSectionNavigation,
  isSplashPending,
  markPendingNavigation,
  subscribePendingNavigation,
} from "@/lib/navigation-section.mjs";

/**
 * Splash pemuatan untuk perpindahan ANTAR-BAGIAN situs.
 *
 * Kenapa lapisan sendiri, bukan `loading.tsx` saja: fallback rute di-unmount
 * begitu rute baru selesai, jadi fallback tidak bisa menahan diri tetap tampil
 * minimal 350 ms. Lapisan ini hidup di akar aplikasi, jadi ia yang memegang
 * seluruh waktu splash.
 *
 * Alur satu navigasi:
 *
 *   klik tautan (fase capture)
 *     -> `markPendingNavigation` (niat; belum tentu navigasi terjadi)
 *     -> fallback rute benar-benar dirender -> mengklaim penanda
 *     -> tunggu 120 ms; bila belum selesai, splash muncul
 *     -> bilah mengisi ke 85% lalu berhenti di sana
 *     -> fallback rute dilepas (halaman siap) -> tunggu sisa tampil minimal
 *     -> bilah ke 100%, lalu memudar
 *
 * Kenapa "selesai" bukan dari `usePathname()`: Next menulis alamat baru di AWAL
 * navigasi, puluhan milidetik setelah klik, sedangkan halaman baru baru siap
 * ratusan milidetik kemudian. Pathname karena itu berubah terlalu cepat untuk
 * dipakai; memakainya akan membatalkan splash tepat sebelum ia sempat tampil.
 * Siklus fallback rute (dipasang saat navigasi mulai, dilepas saat konten
 * commit) adalah isyarat yang tepat, dan `lib/navigation-section.mjs` yang
 * mengurusnya.
 *
 * Back/forward peramban ikut tertangani. Saat `popstate`, alamat sudah berubah
 * tetapi halaman lama masih ter-commit, sehingga asal dan tujuan bisa dibaca
 * persis.
 *
 * Pengguna yang meminta gerakan minimum tetap melihat splash sebagai penanda
 * tunggu, tetapi tanpa gerak: bilah langsung penuh, tanpa denyut, tanpa pudar.
 */

/** Jeda sebelum splash boleh tampil, supaya navigasi cepat tidak berkedip. */
const APPEAR_DELAY_MS = 120;

/** Lama splash minimal terlihat setelah ia muncul, agar tidak terasa berkedip. */
const MIN_VISIBLE_MS = 350;

/** Waktu bilah mengisi 0 -> 85% (mengikuti token CSS `splash-progress`). */
const FILL_MS = 600;

/** Waktu bilah menyelesaikan 85% -> 100% saat halaman siap. */
const FILL_TO_FULL_MS = 200;

/** Waktu overlay memudar setelah bilah penuh. */
const FADE_MS = 150;

/**
 * Batas pengaman. Bila fallback rute tidak pernah dilepas (mis. galat tak
 * terduga), splash tidak boleh menutup layar selamanya.
 */
const SAFETY_MS = 8000;

type Phase = "idle" | "visible" | "leaving";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getReducedMotionSnapshot() {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Di server belum ada peramban, jadi anggap tidak meminta gerakan minimum. */
function getReducedMotionServerSnapshot() {
  return false;
}

/**
 * Baca preferensi gerakan minimum dari peramban.
 *
 * Memakai `useSyncExternalStore`, bukan `useReducedMotion()` framer-motion,
 * karena komponen ini menempel di root layout sehingga ikut dimuat di SETIAP
 * halaman. Menarik framer-motion ke bundel root berarti seluruh situs — termasuk
 * panel admin — membayar pustaka itu hanya untuk satu pembacaan media query.
 * `matchMedia` sendiri sudah memenuhi bentuk store eksternal yang React
 * butuhkan, sehingga tidak ada `setState` di dalam efek.
 */
function usePrefersReducedMotion() {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
}

export function NavigationSplash() {
  const pathname = usePathname();
  const reducedMotion = usePrefersReducedMotion();

  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [hold, setHold] = useState(false);

  const phaseRef = useRef<Phase>("idle");
  const shownAtRef = useRef(0);
  const armedRef = useRef(false);
  const timersRef = useRef(new Set<ReturnType<typeof setTimeout>>());

  /** Path yang terakhir ter-commit; dipakai sebagai asal navigasi berikutnya. */
  const pathnameRef = useRef(pathname);

  const clearTimers = useCallback(() => {
    for (const timer of timersRef.current) clearTimeout(timer);
    timersRef.current.clear();
  }, []);

  const schedule = useCallback((fn: () => void, delay: number) => {
    const timer = setTimeout(() => {
      timersRef.current.delete(timer);
      fn();
    }, delay);
    timersRef.current.add(timer);
    return timer;
  }, []);

  const reset = useCallback(() => {
    clearTimers();
    armedRef.current = false;
    shownAtRef.current = 0;
    phaseRef.current = "idle";
    setPhase("idle");
    setProgress(0);
    setHold(false);
  }, [clearTimers]);

  /** Tutup splash: hormati waktu tampil minimal, penuhi bilah, lalu pudarkan. */
  const dismiss = useCallback(() => {
    if (phaseRef.current !== "visible") {
      armedRef.current = false;
      return;
    }

    /*
     * Kunci lebih dulu. Dua pemicu bisa datang berdekatan (fallback dilepas,
     * lalu penanda dibersihkan); tanpa kunci ini keduanya memulai rangkaian
     * penutupan sendiri-sendiri.
     */
    phaseRef.current = "leaving";

    const visibleFor = Date.now() - shownAtRef.current;
    const remaining = Math.max(0, MIN_VISIBLE_MS - visibleFor);

    if (reducedMotion) {
      schedule(reset, remaining);
      return;
    }

    schedule(() => {
      setHold(false);
      setProgress(100);
      schedule(() => {
        setPhase("leaving");
        schedule(reset, FADE_MS);
      }, FILL_TO_FULL_MS);
    }, remaining);
  }, [reducedMotion, reset, schedule]);

  const show = useCallback(() => {
    if (phaseRef.current === "visible") return;

    /*
     * Boleh menimpa penutupan yang belum selesai: pengguna bisa menavigasi lagi
     * saat splash sebelumnya sedang memudar. Tanpa ini, navigasi kedua akan
     * tampil sebagai layar putih tanpa splash sama sekali.
     */
    clearTimers();
    armedRef.current = true;
    phaseRef.current = "visible";
    shownAtRef.current = Date.now();
    setPhase("visible");

    if (reducedMotion) {
      /* Tanpa gerak: bilah langsung penuh, tanpa denyut. */
      setProgress(100);
      setHold(false);
    } else {
      setProgress(0);
      setHold(false);

      /*
       * Lebar 0 harus BENAR-BENAR sudah dilukis sebelum diubah ke 85%, kalau
       * tidak peramban menghitung gaya sekali saja dan bilah melompat penuh
       * tanpa animasi. Satu frame belum menjamin hal itu: React bisa
       * menyelesaikan render 85% sebelum frame pertama tempat elemen ini
       * dilukis. Dua frame berurutan menjamin frame pertama sudah dilukis.
       */
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (phaseRef.current !== "visible") return;
          setProgress(85);
          schedule(() => {
            if (phaseRef.current === "visible") setHold(true);
          }, FILL_MS);
        });
      });
    }

    schedule(() => {
      if (phaseRef.current === "visible") dismiss();
    }, SAFETY_MS);
  }, [clearTimers, dismiss, reducedMotion, schedule]);

  /*
   * Penjaga splash. Dua peristiwa yang diperhatikan:
   *
   * - penanda DIKLAIM fallback rute  -> navigasi terbukti, mulai hitung 120 ms
   * - penanda DILEPAS / dibersihkan  -> halaman siap, tutup splash
   *
   * Klik yang dibatalkan tidak pernah mengklaim apa pun, sehingga splash tidak
   * pernah muncul untuknya.
   */
  useEffect(() => {
    return subscribePendingNavigation(() => {
      const pending = getPendingNavigation();

      if (pending === null) {
        dismiss();
        return;
      }

      if (!pending.claimed) {
        /*
         * Niat baru tercatat. Bila splash lama masih memudar, izinkan splash
         * berikutnya mengambil alih alih-alih tampil sebagai layar putih.
         */
        if (phaseRef.current === "leaving") armedRef.current = false;
        return;
      }

      if (armedRef.current) return;

      armedRef.current = true;
      schedule(() => {
        if (phaseRef.current !== "idle") return;
        if (!isSplashPending()) return;
        show();
      }, APPEAR_DELAY_MS);
    });
  }, [dismiss, schedule, show]);

  /* Tangkap niat navigasi jauh sebelum React sempat merender apa pun. */
  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const target = event.target;
      const anchor = target instanceof Element ? target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.hasAttribute("download")) return;

      const linkTarget = anchor.getAttribute("target");
      if (linkTarget && linkTarget !== "_self") return;

      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;

      /*
       * `window.location` masih berisi halaman LAMA di sini: listener ini
       * berjalan di fase capture, sebelum handler React milik tautan memulai
       * transisi. Itu sebabnya asal navigasi bisa dibaca tepat.
       */
      const from = window.location.pathname;
      if (!isCrossSectionNavigation(from, url.pathname)) return;

      /*
       * Klik baru membatalkan niat lama yang belum terbukti. Tanpa ini penanda
       * sisa klik yang dibatalkan (tombol di dalam kartu memanggil
       * `preventDefault`) bisa diwarisi oleh navigasi berikutnya.
       */
      markPendingNavigation(from, url.pathname);
    };

    const handlePopState = () => {
      /*
       * Saat `popstate`, peramban sudah mengganti alamat sedangkan halaman lama
       * masih ter-commit. Asal diambil dari path terakhir yang ter-commit.
       */
      const from = pathnameRef.current;
      const to = window.location.pathname;
      if (!isCrossSectionNavigation(from, to)) return;
      markPendingNavigation(from, to);
    };

    /*
     * Fase capture dipakai supaya penanda terpasang sebelum handler React milik
     * tautan berjalan. Konsekuensinya `defaultPrevented` belum terisi di sini —
     * karena itulah penanda baru dipakai setelah fallback rute mengklaimnya.
     */
    document.addEventListener("click", handleClick, true);
    window.addEventListener("popstate", handlePopState);

    return () => {
      document.removeEventListener("click", handleClick, true);
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  /* Jaga asal navigasi berikutnya tetap mutakhir. Tidak memicu apa pun. */
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => clearTimers, [clearTimers]);

  if (phase === "idle") return null;

  /*
   * `w-screen` (100vw), bukan lebar `inset-0` (100%), itu disengaja.
   *
   * Saat splash tampil, konten halaman lama sudah dilepas sehingga dokumen
   * menjadi pendek dan scrollbar vertikal menghilang. Begitu halaman tujuan
   * selesai commit, scrollbar muncul kembali dan memakan 12 px dari lebar
   * pandang — elemen `fixed` ikut menyempit, jadi apa pun yang berada di
   * tengahnya bergeser 6 px ke kiri. Itulah "logo bergerak" yang terlihat.
   *
   * `100vw` dihitung dari lebar pandang TERMASUK scrollbar, jadi nilainya tetap
   * 1440 px baik scrollbar muncul maupun tidak: lockup tidak pernah berpindah.
   */
  return (
    <div
      className={
        phase === "leaving"
          ? "pointer-events-none fixed inset-0 z-[300] w-screen opacity-0 transition-opacity duration-150 ease-out"
          : "fixed inset-0 z-[300] w-screen opacity-100 transition-opacity duration-150 ease-out"
      }
    >
      <BrandSplash
        progress={progress}
        durationMs={progress === 100 ? FILL_TO_FULL_MS : FILL_MS}
        hold={hold}
      />
    </div>
  );
}
