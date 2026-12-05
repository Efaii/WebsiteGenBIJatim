"use client";

import { useEffect, useRef } from "react";

type HeroVideoProps = {
  src: string;
  type: string;
  /**
   * `true` hanya saat video dimatikan: yang dirender cuma poster, tanpa sumber.
   * Tanpa `src` tidak ada byte video yang diunduh di lebar layar berapa pun.
   */
  posterMode?: boolean;
};

/**
 * Berapa lama frame pertama ditahan sebelum video mulai berputar. Frame awal
 * video disukai pemilik produk, jadi pengunjung harus melihatnya lebih dulu.
 * Satu detik (revisi dari 2 detik) supaya hero tidak terasa diam terlalu lama.
 */
const FIRST_FRAME_HOLD_MS = 1000;

/**
 * Lebar minimum untuk memuat video, samakan dengan breakpoint `md` Tailwind.
 *
 * Di bawah ambang ini hero memakai gambar poster (lapisan `<Image>` di
 * Hero.tsx menutupi video). Penjagaan ini diperlukan karena CSS `hidden`
 * hanya menyembunyikan elemen — tanpa ini peramban seluler TETAP mengunduh
 * 2,4 MB video meski tidak pernah terlihat.
 */
const MIN_VIDEO_VIEWPORT_WIDTH = 768;

/**
 * Latar video untuk hero.
 *
 * Komponen ini TIDAK merender gambar. Poster adalah lapisan terpisah di
 * Hero.tsx yang selalu ada, menutupi tombol video saat layar sempit dan
 * menutupi `<video>` selama frame pertamanya belum siap.
 *
 * Alur pemuatan:
 * - markup awal `<video>` TANPA `src`, sehingga tidak ada byte video yang
 *   diunduh sebelum keputusan diambil;
 * - setelah mount, bila layar cukup lebar dan tidak ada alasan untuk menahan
 *   diri, `src` dipasang lalu `preload="auto"` dan `load()` — TANPA memutar
 *   apa pun — dan kita menunggu `loadeddata`: frame pertama siap dilukis;
 * - frame pertama itu ditahan `FIRST_FRAME_HOLD_MS` (dan `currentTime` tetap 0,
 *   jadi yang terlihat memang frame awal), baru `play()` dipanggil;
 * - `prefers-reduced-motion`, koneksi hemat data, dan 2G tidak pernah memuat
 *   atau memutar video, jadi hero tetap menampilkan poster;
 * - autoplay yang ditolak browser (mis. mode hemat daya) dibiarkan gagal
 *   dengan tenang: poster tetap terlihat.
 */
export function HeroVideo({ src, type, posterMode = false }: HeroVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (posterMode) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    /*
     * Layar sempit memakai poster statis. Keluar lebih awal supaya `preload`
     * tidak pernah dinaikkan ke "auto" — inilah yang benar-benar mencegah
     * unduhan, bukan sekadar menyembunyikan elemen lewat CSS.
     */
    if (window.innerWidth < MIN_VIDEO_VIEWPORT_WIDTH) return;

    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (connection?.saveData) return;
    if (connection?.effectiveType && /^(slow-)?2g$/.test(connection.effectiveType)) {
      return;
    }

    /*
     * Periksa dukungan format sebelum mengunduh. Bila peramban menyatakan
     * tidak dapat memutar tipe ini, poster tetap tampil dan tidak ada byte
     * video yang terbuang.
     */
    if (type && element.canPlayType(type) === "") return;

    // `muted` juga dipastikan lewat properti: autoplay tanpa mute ditolak
    // browser, dan atribut dari HTML tidak selalu terbaca sebagai properti.
    element.muted = true;

    let holdTimer: number | undefined;
    let revealed = false;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      element.dataset.ready = "true";
      holdTimer = window.setTimeout(() => {
        void element.play().catch(() => {
          // Autoplay ditolak (mis. mode hemat daya): frame pertama tetap diam.
        });
      }, FIRST_FRAME_HOLD_MS);
    };

    const onLoadedData = () => reveal();
    // Jaring pengaman: kalau `playing` lebih dulu terjadi, jangan biarkan
    // video berputar tanpa terlihat.
    const onPlaying = () => reveal();

    element.addEventListener("loadeddata", onLoadedData);
    element.addEventListener("playing", onPlaying);

    if (element.readyState >= 2 /* HAVE_CURRENT_DATA: frame pertama siap */) {
      reveal();
    } else {
      /*
       * Sumber dipasang lewat properti, bukan `<source>` di markup: `load()`
       * hanya memakai sumber yang sudah terpasang sebagai atribut. Markup
       * sengaja tidak memuat `src` supaya peramban tidak mengunduh apa pun
       * sebelum keputusan diambil di sini.
       */
      element.src = src;
      element.preload = "auto";
      element.load();
    }

    return () => {
      element.removeEventListener("loadeddata", onLoadedData);
      element.removeEventListener("playing", onPlaying);
      if (holdTimer !== undefined) window.clearTimeout(holdTimer);
    };
  }, [src, type, posterMode]);

  return (
    <video
      ref={ref}
      className="absolute inset-0 h-full w-full object-cover object-center opacity-0 transition-opacity duration-400 data-ready:opacity-100 motion-reduce:transition-none"
      muted
      loop
      playsInline
      preload="none"
      aria-hidden="true"
      tabIndex={-1}
    />
  );
}
