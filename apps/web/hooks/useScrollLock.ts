"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Kunci scroll halaman tanpa membuat tata letak "melompat".
 *
 * Masalah yang diselesaikan: memberi `body.style.overflow = "hidden"`
 * menghilangkan scrollbar (12 px di Windows), sehingga lebar pandang yang bisa
 * dipakai tumbuh dari 1428 px menjadi 1440 px. Semua yang terpusat di dalam
 * viewport — dialog modal, lightbox, panel ber-`inset-0` — lalu bergeser tepat
 * 6 px (setengah lebar scrollbar) saat dibuka, dan bergeser balik saat ditutup.
 * Itu yang terlihat sebagai "blink" atau panel yang bergerak.
 *
 * Perbaikannya dua lapis:
 * 1. `body` diberi `padding-right` selebar scrollbar, supaya isi halaman yang
 *    mengalir tidak ikut melebar.
 * 2. Hook mengembalikan lebar scrollbar itu, supaya pemanggil dapat menyisakan
 *    ruang yang sama pada elemen `fixed` miliknya (mis.
 *    `style={{ right: offset }}`). Elemen `fixed` tidak terpengaruh padding
 *    `body`, jadi lapis kedua ini memang harus dilakukan pemanggil.
 *
 * `lockedRef` menjaga kunci tetap sekali saja: React StrictMode di dev
 * menjalankan efek dua kali (pasang -> bersihkan -> pasang), dan tanpa penjaga
 * ini pemasangan kedua akan mencatat `overflow: "hidden"` sebagai nilai
 * sebelumnya sehingga scroll tidak pernah dikembalikan.
 */
type ScrollLock = {
  previousOverflow: string;
  previousPaddingRight: string;
  /** Lebar scrollbar yang dihilangkan saat kunci pertama dipasang. */
  width: number;
  /** Jumlah pemakai kunci; kunci hanya dilepas saat yang terakhir keluar. */
  count: number;
};

const bodyScrollLock: ScrollLock = {
  previousOverflow: "",
  previousPaddingRight: "",
  width: 0,
  count: 0,
};

function lockBodyScroll(): number {
  bodyScrollLock.count += 1;
  /*
   * Kunci bersarang (mis. popup "Hubungi Kami" dibuka di atas drawer menu):
   * pemakai berikutnya harus menerima lebar scrollbar yang SAMA dengan kunci
   * pertama. Menghitungnya ulang di sini akan menghasilkan 0, karena scrollbar
   * sudah terlanjur dihilangkan oleh kunci pertama.
   */
  if (bodyScrollLock.count > 1) return bodyScrollLock.width;

  // Lebar scrollbar = selisih lebar viewport dengan area tata letak.
  const scrollbarWidth = Math.max(
    0,
    window.innerWidth - document.documentElement.clientWidth,
  );
  bodyScrollLock.width = scrollbarWidth;
  bodyScrollLock.previousOverflow = document.body.style.overflow;
  bodyScrollLock.previousPaddingRight = document.body.style.paddingRight;
  document.body.style.overflow = "hidden";
  if (scrollbarWidth > 0) {
    document.body.style.paddingRight = `${scrollbarWidth}px`;
  }
  return scrollbarWidth;
}

function unlockBodyScroll() {
  bodyScrollLock.count = Math.max(0, bodyScrollLock.count - 1);
  if (bodyScrollLock.count > 0) return;
  bodyScrollLock.width = 0;
  document.body.style.overflow = bodyScrollLock.previousOverflow;
  document.body.style.paddingRight = bodyScrollLock.previousPaddingRight;
}

/**
 * Kunci scroll `body` selama `active` bernilai true.
 *
 * @returns lebar scrollbar yang dihilangkan (0 bila memang tidak ada scrollbar).
 *   Sisakan ruang selebar nilai ini di sisi kanan elemen `fixed inset-0` milik
 *   pemanggil agar isinya tetap terpusat di posisi semula.
 */
export function useScrollLock(active: boolean): number {
  const [offset, setOffset] = useState(0);
  const lockedRef = useRef(false);

  useEffect(() => {
    if (!active) return;
    if (!lockedRef.current) {
      lockedRef.current = true;
      setOffset(lockBodyScroll());
    }
    return () => {
      if (!lockedRef.current) return;
      lockedRef.current = false;
      unlockBodyScroll();
      setOffset(0);
    };
  }, [active]);

  return offset;
}
