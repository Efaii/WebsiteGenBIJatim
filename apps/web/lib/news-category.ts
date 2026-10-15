/**
 * Kategori Berita: satu sumber urutan dan label.
 *
 * Dipakai halaman daftar `/news` (chip filter) dan sidebar "Berita Lainnya" di
 * `/news/[slug]`, supaya label serta urutannya tidak mungkin berbeda antara
 * kedua tempat itu.
 */

/** Kategori "tanpa filter" pada chip daftar. */
export const ALL_CATEGORIES = "All";

/**
 * Urutan tampil kategori mengikuti enum API; kategori yang belum terdaftar
 * tetap ikut tampil di belakang supaya tidak ada berita yang hanya bisa
 * ditemukan lewat "Semua".
 */
export const CATEGORY_ORDER = [
  "KEGIATAN",
  "WEBINAR",
  "SOSIAL",
  "EDUKASI",
  "PELATIHAN",
];

/** "KEGIATAN" -> "Kegiatan"; "All" -> "Semua". */
export const categoryLabel = (value: string): string =>
  value === ALL_CATEGORIES
    ? "Semua"
    : value.charAt(0) + value.slice(1).toLowerCase();

/**
 * Kategori yang benar-benar ada di data, terurut. Kategori null dan duplikat
 * dibuang; daftar tetap tidak dipakai supaya filter yang pasti kosong tidak
 * pernah ditampilkan.
 */
export const presentCategories = (
  items: Array<{ category: string | null }>,
): string[] =>
  Array.from(
    new Set(
      items
        .map((item) => item.category)
        .filter((category): category is string => Boolean(category)),
    ),
  ).sort((a, b) => {
    const orderA = CATEGORY_ORDER.indexOf(a);
    const orderB = CATEGORY_ORDER.indexOf(b);
    return (
      (orderA === -1 ? CATEGORY_ORDER.length : orderA) -
        (orderB === -1 ? CATEGORY_ORDER.length : orderB) ||
      a.localeCompare(b)
    );
  });
