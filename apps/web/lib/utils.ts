import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function normalizeAssetUrl(url: string | null | undefined): string {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return url.startsWith("/") ? url : `/${url}`;
}

/**
 * Origin server API tanpa sufiks `/api`, dipakai untuk media yang hanya
 * dilayani API (`/uploads/profil/...`, `/uploads/home/...`).
 */
const API_ORIGIN = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api"
).replace(/\/api\/?$/, "");

/**
 * Prefix media yang dilayani API sendiri dan karena itu WAJIB absolut untuk
 * `next/image`.
 *
 * `/uploads/proker/` sengaja TIDAK ada di sini: galeri hasil rekonsiliasi
 * dilayani web (`apps/web/public/uploads/proker`) dan tetap relatif. Galeri
 * Program Kerja yang dikelola CMS (T10 / #124) ditulis API, jadi ia absolut.
 */
const API_MEDIA_PREFIXES = ["/uploads/profil/", "/uploads/home/", "/uploads/program/"];

/**
 * Path media kelolaan API (`/uploads/profil/...`, `/uploads/program/...`)
 * dijadikan absolut supaya `next/image` mengambil dari server API, sementara
 * aset web (`/assets/...`, `/uploads/proker/...`) tetap relatif karena dilayani
 * web sendiri.
 */
export function profileMediaSrc(src: string | null | undefined): string {
  const path = normalizeAssetUrl(src);
  if (path === "" || /^https?:\/\//i.test(path)) return path;
  return API_MEDIA_PREFIXES.some((prefix) => path.startsWith(prefix))
    ? `${API_ORIGIN}${path}`
    : path;
}

/**
 * Sumber gambar anggota galeri Program Kerja (T10 / #124).
 *
 * Sama seperti `profileMediaSrc`, tetapi dinamai sesuai pemakainya supaya niat
 * pemanggil terbaca: anggota galeri CMS hidup di storage API
 * (`/uploads/program/...`) dan harus absolut, sedangkan foto warisan
 * (`/uploads/proker/...`) tetap relatif karena dilayani web. URL yang sudah
 * absolut (mis. endpoint bersesi pratinjau atau CDN) diteruskan apa adanya.
 */
export const programMediaSrc = (src: string | null | undefined): string =>
  profileMediaSrc(src);

if (process.env.NODE_ENV === "development" && typeof window === "undefined") {
  console.assert(
    normalizeAssetUrl("http://localhost:5000/uploads/a.png") ===
      "http://localhost:5000/uploads/a.png",
    "Asset URL test failed for absolute HTTP URL"
  );
  console.assert(
    normalizeAssetUrl("uploads/proker/a.jpg") === "/uploads/proker/a.jpg",
    "Asset URL test failed for relative path without leading slash"
  );
  console.assert(
    normalizeAssetUrl("/uploads/proker/a.jpg") === "/uploads/proker/a.jpg",
    "Asset URL test failed for relative path with leading slash"
  );
  console.assert(
    profileMediaSrc("/uploads/proker/a.jpg") === "/uploads/proker/a.jpg",
    "Media path test failed for web-served proker upload"
  );
  console.assert(
    profileMediaSrc("/assets/struktur/bph.webp") === "/assets/struktur/bph.webp",
    "Media path test failed for web-served static asset"
  );
  console.assert(
    profileMediaSrc("/uploads/profil/a.webp") ===
      `${API_ORIGIN}/uploads/profil/a.webp`,
    "Media path test failed for API-managed profil upload"
  );
}
