import api from "@/lib/api";

export const NEWS_CATEGORIES = [
  "KEGIATAN",
  "WEBINAR",
  "SOSIAL",
  "EDUKASI",
  "PELATIHAN",
] as const;
export type NewsCategoryValue = (typeof NEWS_CATEGORIES)[number];

export type PublicationStatusValue =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED";

/**
 * Hak tulis akun pemanggil atas satu baris Berita (#127).
 *
 * `null`/absen berarti hak tulis tidak dibatasi kepemilikan penulis
 * (Admin Global). `LEGACY_UNOWNED` menandai baris lama tanpa pemilik akun yang
 * tercatat: hanya Admin Global yang boleh mengubahnya, dan itu keputusan
 * administrasi — bukan tebakan pemilik oleh sistem.
 */
export type CmsNewsWriteRightsReason =
  | "OWNER"
  | "FOREIGN_AUTHOR"
  | "LEGACY_UNOWNED";

export type CmsNewsWriteRights = {
  canEdit: boolean;
  reason: CmsNewsWriteRightsReason | null;
};

export type CmsNewsAsset = {
  id: string;
  storageKey: string;
  status: string;
  visibility: string;
  role: string;
  sortOrder: number;
  mimeType: string | null;
  byteSize: number;
};

export type CmsNewsItem = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: NewsCategoryValue | null;
  publicationStatus: PublicationStatusValue;
  publishedAt: string | null;
  updatedAt: string;
  featuredOrder: number | null;
  author: string;
  publisher: string | null;
  rejectionReason: string | null;
  coverAssets: CmsNewsAsset[];
  /** Komisariat asal Berita; null untuk Berita kanal GenBI Jatim. */
  commissariat?: { name: string; slug: string } | null;
  /** Hak tulis akun pemanggil; absen/null berarti tanpa batasan kepemilikan. */
  writeRights?: CmsNewsWriteRights | null;
};

/**
 * Bentuk pratinjau terautentikasi (`GET /v1/news/:id/preview`).
 *
 * Proyeksi publik yang sama dengan `/news/[slug]` — `<b>tanpa</b>` metadata
 * admin (tanpa `authorAccountId`, tanpa daftar revisi) — ditambah penanda
 * pratinjau yang jujur: status publikasi, catatan penolakan, komisariat asal,
 * dan hak tulis akun pemanggil.
 */
export type CmsNewsPreview = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: NewsCategoryValue | null;
  coverImage: string | null;
  /**
   * Galeri pratinjau. `null` berarti aset masih STAGED (belum punya URL
   * publik); komponen galeri bersama merendernya sebagai "gambar privat".
   */
  images: (string | null)[];
  publishedAt: string | null;
  author: string;
  publisher: string | null;
  featuredOrder: number | null;
  isPreview: true;
  publicationStatus: PublicationStatusValue;
  rejectionReason: string | null;
  updatedAt: string;
  commissariat: { name: string; slug: string } | null;
  writeRights: CmsNewsWriteRights;
};

const pickData = <T>(data: T | undefined, message: string): T => {
  if (data === undefined) throw new Error(message);
  return data;
};

/**
 * Apakah akun pemanggil boleh menyunting/mengajukan Berita ini?
 *
 * Server adalah otoritas sebenarnya (`assertNewsWriteOwnership`); helper ini
 * hanya menyelaraskan UI supaya aksi yang pasti ditolak tidak ditampilkan
 * sebagai aksi yang tampak bisa dipakai. `writeRights` absen (mis. respons lama
 * tanpa metadata) dianggap TIDAK boleh, bukan boleh — gagal tertutup.
 */
export const canEditCmsNews = (
  news: Pick<CmsNewsItem, "writeRights">,
): boolean => news.writeRights?.canEdit === true;

/**
 * Alasan hak tulis dalam bahasa Indonesia untuk ditampilkan ke operator.
 * `null` berarti tidak ada batasan kepemilikan (Admin Global).
 */
export const cmsNewsWriteRestrictionLabel = (
  news: Pick<CmsNewsItem, "writeRights">,
): string | null => {
  if (canEditCmsNews(news)) return null;
  if (news.writeRights?.reason === "LEGACY_UNOWNED")
    return "Berita lama ini belum punya pemilik akun yang tercatat, jadi hanya Admin Global yang dapat mengubahnya.";
  return "Berita ini ditulis akun lain pada Komisariat yang sama. Anda hanya dapat mengubah dan mengajukan Berita yang Anda tulis sendiri.";
};

/** Buat draft berita baru (multipart; cover opsional, dikonversi WebP server). */
export const createNews = async (form: FormData): Promise<CmsNewsItem> => {
  const response = await api.post<{ data?: CmsNewsItem }>("/v1/news", form, {
    withCredentials: true,
    /*
     * Wajib: tanpa override ini, header default instance (application/json)
     * membuat axios menyerialkan FormData menjadi JSON (termasuk file),
     * sehingga cover tampak sebagai field tak dikenal dan ditolak API.
     */
    headers: { "Content-Type": "multipart/form-data" },
  });
  return pickData(response.data.data, "Respons buat berita tidak berisi data.");
};

/** Simpan perubahan draft (multipart; sertakan cover untuk menggantinya). */
export const updateNews = async (
  id: string,
  form: FormData,
): Promise<CmsNewsItem> => {
  const response = await api.patch<{ data?: CmsNewsItem }>(
    `/v1/news/${id}`,
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return pickData(
    response.data.data,
    "Respons simpan berita tidak berisi data.",
  );
};

/**
 * Jalankan satu langkah transisi status berita (DRAFT menuju PUBLISHED).
 * `rejectionReason` wajib saat menolak; API menyimpannya sebagai catatan yang
 * terlihat oleh pengaju.
 */
export const transitionNews = async (
  id: string,
  status: PublicationStatusValue,
  rejectionReason?: string,
): Promise<void> => {
  await api.post(
    `/v1/news/${id}/transition`,
    { status, ...(rejectionReason ? { rejectionReason } : {}) },
    { withCredentials: true },
  );
};

/**
 * Keputusan review "Setujui & terbitkan" dalam satu langkah server.
 *
 * Pengajuan SUBMITTED langsung menjadi PUBLISHED secara atomik, sehingga tidak
 * ada celah status tersangkut di APPROVED bila langkah berikutnya gagal. Server
 * membalas 409 bila pengajuan sudah diproses reviewer lain.
 */
export const publishNews = async (id: string): Promise<void> => {
  await api.post(`/v1/news/${id}/publish`, {}, { withCredentials: true });
};

/**
 * Pratinjau terautentikasi Berita (#127).
 *
 * Mengambil bentuk publik Berita yang belum terbit lewat jalur CMS ber-sesi.
 * Server membalas `private, no-store`; endpoint publik `GET /v1/news/:slug`
 * tidak dilonggarkan, jadi pratinjau tidak bisa bocor ke permukaan publik.
 * Berita di luar Komisariat akun ditolak server (403), bukan dikosongkan
 * diam-diam.
 *
 * `cookie` dipakai pemanggil sisi server (server component) yang harus
 * meneruskan cookie sesi browser ke API — pola yang sama dengan `cmsApiGet`.
 * Di browser cukup dihilangkan karena axios memakai kredensial sesi sendiri.
 */
export const getNewsPreview = async (
  id: string,
  options: { cookie?: string } = {},
): Promise<CmsNewsPreview> => {
  const response = await api.get<{ data?: CmsNewsPreview }>(
    `/v1/news/${id}/preview`,
    {
      withCredentials: true,
      ...(options.cookie
        ? { headers: { cookie: options.cookie } }
        : {}),
    },
  );
  return pickData(
    response.data.data,
    "Respons pratinjau berita tidak berisi data.",
  );
};

/** Tambah satu gambar pendukung galeri (WebP otomatis di server). */
export const addNewsGalleryAsset = async (
  newsId: string,
  file: File,
): Promise<CmsNewsAsset> => {
  const form = new FormData();
  form.append("file", file);
  const response = await api.post<{ data?: CmsNewsAsset }>(
    `/v1/news/${newsId}/gallery`,
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  return pickData(
    response.data.data,
    "Respons unggah galeri tidak berisi data.",
  );
};

/** Tetapkan ulang urutan gambar galeri (index array = urutan tampil). */
export const orderNewsGalleryAssets = async (
  newsId: string,
  assetIds: string[],
): Promise<CmsNewsAsset[]> => {
  const response = await api.post<{ data?: CmsNewsAsset[] }>(
    `/v1/news/${newsId}/gallery/order`,
    { assetIds },
    { withCredentials: true },
  );
  return Array.isArray(response.data.data) ? response.data.data : [];
};

/**
 * Setel slot beranda berita (`featuredOrder` 1-3, `null` = tidak tampil).
 * Slot yang sama dilepas otomatis dari berita lain oleh API.
 */
export const setNewsFeaturedOrder = async (
  newsId: string,
  featuredOrder: number | null,
): Promise<void> => {
  await api.post(
    `/v1/news/${newsId}/featured`,
    { featuredOrder },
    { withCredentials: true },
  );
};

/** Hapus satu gambar pendukung (berkasnya ikut dihapus dari storage). */
export const deleteNewsGalleryAsset = async (
  newsId: string,
  assetId: string,
): Promise<void> => {
  await api.delete(`/v1/news/${newsId}/gallery/${assetId}`, {
    withCredentials: true,
  });
};
