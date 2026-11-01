/**
 * Sinyal "kesiapan kepengurusan berubah" untuk halaman Divisi Kepengurusan.
 *
 * `DivisionManager` (kartu kesiapan Divisi) dan `AccountRequestPanel` (pengajuan
 * akun Sekretaris divisi) adalah dua komponen BERSAUDARA di satu halaman, dan
 * masing-masing membaca datanya sendiri. Panel pengajuan memperbarui daftarnya
 * sendiri setelah mengirim pengajuan, sedangkan kartu kesiapan tetap memakai
 * hasil muat sebelumnya. Akibatnya kartu itu berbohong tepat setelah pengajuan
 * dibuat: "0 pengajuan menunggu keputusan" padahal tabel di bawahnya sudah
 * menampilkan pengajuan yang menunggu.
 *
 * Sinyal ini sengaja kecil dan tanpa keadaan: satu-satunya tugasnya memberi tahu
 * pembaca lain bahwa angka kesiapan sudah basi dan perlu dimuat ulang.
 */
type Listener = () => void;

const listeners = new Set<Listener>();

/** Daftarkan pembaca; nilai kembaliannya adalah fungsi berhenti berlangganan. */
export const subscribeDivisionReadiness = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Beri tahu pembaca bahwa data kesiapan perlu dimuat ulang. */
export const notifyDivisionReadinessChanged = (): void => {
  for (const listener of [...listeners]) listener();
};
