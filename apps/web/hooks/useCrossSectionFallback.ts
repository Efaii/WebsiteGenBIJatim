"use client";

import { useEffect, useRef, useState } from "react";

import {
  cancelPendingRelease,
  claimPendingNavigation,
  isNavigationExpected,
  schedulePendingRelease,
} from "@/lib/navigation-section.mjs";

/**
 * Dipakai fallback rute (`RouteLoading`, skeleton komisariat, dan fallback akar).
 *
 * Mengembalikan `true` ketika fallback ini milik navigasi antar-bagian. Dalam
 * keadaan itu fallback sengaja TIDAK merender apa pun: layar dibiarkan putih
 * kosong selama jeda singkat sebelum splash muncul, supaya tidak ada spinner
 * yang sempat berkedip lalu tertutup splash.
 *
 * Efek sampingnya justru yang paling penting. Siklus hidup fallback inilah
 * penanda waktu yang dipakai splash:
 *
 *   mount  -> `claimPendingNavigation`   : navigasi benar-benar berjalan,
 *                                          splash boleh mulai menghitung 120 ms
 *   unmount -> `schedulePendingRelease`  : halaman tujuan sudah siap,
 *                                          splash boleh menutup
 *
 * Karena itu splash tidak pernah memakai perubahan `usePathname()` sebagai
 * isyarat "selesai". Next menulis alamat baru di awal navigasi, jauh sebelum
 * halaman siap, sehingga pathname berubah terlalu cepat untuk dipercaya.
 */
export function useCrossSectionFallback() {
  /*
   * Keputusan "tampil kosong" diambil sekali saat render pertama dan tidak
   * pernah dihitung ulang — ia harus STICKY. Selama navigasi berjalan penanda
   * bisa berubah (mis. dilepas sebagian), dan fallback tidak boleh berubah
   * pikiran di tengah jalan lalu memunculkan spinner di bawah splash.
   *
   * Nilai awalnya sudah cukup akurat: penanda ditulis di fase capture saat
   * klik, jauh sebelum React merender fallback ini.
   */
  const [hidden] = useState(() => isNavigationExpected());

  const tokenRef = useRef<number | null>(null);

  useEffect(() => {
    /*
     * Pemasangan kedua mode ketat React: pelepasan tertunda milik instance ini
     * dibatalkan, klaim lama dipertahankan — tetapi pembersihan WAJIB dipasang
     * lagi. Tanpa itu, saat fallback benar-benar dilepas nanti tidak ada yang
     * melepas pegangan, dan splash tidak pernah menutup.
     */
    if (tokenRef.current !== null) {
      cancelPendingRelease(tokenRef.current);

      return () => {
        schedulePendingRelease(tokenRef.current);
      };
    }

    const token = claimPendingNavigation();
    tokenRef.current = token;
    if (token === null) return;

    /*
     * `schedulePendingRelease`, bukan `releasePendingNavigation` langsung:
     * mode ketat React melepas efek segera setelah memasangnya, dan pelepasan
     * langsung akan membuang penanda sebelum navigasi sempat terlihat.
     */
    return () => {
      schedulePendingRelease(token);
    };
  }, []);

  return hidden;
}
