/**
 * Pemilihan gambar galeri Program Kerja di sisi web (T10 / issue #124).
 *
 * Berkas `.mjs` bebas-DOM ini mengikuti pola `program-presentation.mjs`: logika
 * murni yang dipakai komponen server/klien DAN dapat diuji `node --test` tanpa
 * build. Itu penting di sini karena aturan "cover menang atas galeri" harus
 * sama di kartu daftar komisariat, kurasi thumbnail, dan pemanggil lama.
 *
 * Sumbernya adalah kontrak baca kanonik (`ProkerData` dari `@repo/types`):
 * `cover` selalu salah satu anggota `gallery`, sehingga memilihnya tidak pernah
 * menghasilkan berkas ketujuh.
 */

/** @param {unknown} value */
const usableSrc = (value) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  (value.trim().startsWith("/") || /^https?:\/\//.test(value.trim()))
    ? value.trim()
    : null;

/**
 * Kandidat gambar sebuah kartu, COVER lebih dulu.
 *
 * Urutannya: cover pilihan operator → kolom `image` warisan → anggota galeri.
 * Nilai yang tidak dapat dipakai `next/image` (mis. URL rusak atau path relatif
 * tanpa garis miring) dibuang, sehingga komponen tidak pernah menerima src yang
 * membuat render gagal.
 *
 * @param {{ image?: string; gallery?: string[]; cover?: string | null }} program
 * @returns {string[]}
 */
export const programImageCandidates = (program) =>
  [program?.cover, program?.image, ...(Array.isArray(program?.gallery) ? program.gallery : [])]
    .map(usableSrc)
    .filter((value) => value !== null);

/**
 * Gambar utama kartu daftar Program Kerja.
 *
 * @param {{ image?: string; gallery?: string[]; cover?: string | null }} program
 * @returns {string | null}
 */
export const programCoverSrc = (program) => {
  const candidates = programImageCandidates(program);
  return candidates.length > 0 ? candidates[0] : null;
};

/**
 * Apakah program punya dokumentasi yang dapat ditampilkan.
 *
 * @param {{ image?: string; gallery?: string[]; cover?: string | null }} program
 */
export const hasProgramCover = (program) => programCoverSrc(program) !== null;
