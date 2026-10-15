/**
 * Pengacakan sekali pakai untuk daftar Program Kerja.
 *
 * Kenapa seed TETAP, bukan `Math.random()`:
 * - Halaman detail komisariat dirender di server lalu di-hydrate di klien.
 *   `Math.random()` memberi urutan berbeda di kedua sisi, sehingga React
 *   melaporkan hydration mismatch dan kartu "melompat" setelah hydrate.
 * - Permintaan pemilik produk: cukup diacak sekali, tidak perlu berubah tiap
 *   muat ulang maupun tiap hari.
 *
 * Hasilnya deterministik: urutannya tidak lagi mengikuti urutan API, tetapi
 * sama untuk semua pengunjung dan sama di server maupun klien.
 */

/**
 * Konstanta tetap (golden-ratio hash). Nilainya tidak penting selain harus
 * stabil: mengubahnya berarti mengubah urutan tampil semua komisariat.
 */
export const PROKER_SHUFFLE_SEED = 0x9e3779b9;

/** Satu langkah xorshift32; selalu mengembalikan bilangan 32-bit tak bertanda. */
const nextState = (state) => {
  let value = state >>> 0;
  value ^= (value << 13) >>> 0;
  value >>>= 0;
  value ^= value >>> 17;
  value ^= (value << 5) >>> 0;
  return value >>> 0;
};

/**
 * Fisher-Yates dengan sumber acak deterministik.
 * Daftar asli tidak diubah; panjang 0/1 dikembalikan apa adanya.
 *
 * @template T
 * @param {T[]} items
 * @param {number} [seed]
 * @returns {T[]}
 */
export const shuffleOnce = (items, seed = PROKER_SHUFFLE_SEED) => {
  const result = [...items];
  if (result.length < 2) return result;

  let state = seed >>> 0 || PROKER_SHUFFLE_SEED;
  for (let index = result.length - 1; index > 0; index -= 1) {
    state = nextState(state) || PROKER_SHUFFLE_SEED;
    const swapWith = state % (index + 1);
    [result[index], result[swapWith]] = [result[swapWith], result[index]];
  }
  return result;
};
