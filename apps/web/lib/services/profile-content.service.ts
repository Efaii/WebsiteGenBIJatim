import { z } from "zod";
import api from "@/lib/api";
import { apiFetch } from "./api-fetch.mjs";
import { periodSlug } from "./period.service";

/**
 * Konten halaman Profil per periode (kontrak kanonik v1).
 *
 * Sumber data:
 * - `GET /api/v1/profile` → periode kanonik (`periods`), periode yang telah
 *   memiliki konten (`availablePeriods`), dan `latestPeriod` dari konten tersebut.
 *   Ketersediaan Profil tidak diturunkan dari jumlah awardee.
 * - `GET /api/v1/profile/:slug` → `{ period, content }`; `content: null` berarti
 *   periode itu dikenal tetapi belum punya konten.
 * - `PUT /api/v1/profile/:slug` → menyimpan konten penuh (hanya ADMIN_GLOBAL,
 *   sesi cookie).
 * - `POST /api/v1/profile/:slug/media` (multipart, field `file`) → `{ src, alt }`
 *   untuk SATU berkas bertahap; konten publik baru berubah setelah PUT.
 *
 * Semua fungsi baca melempar error bila API gagal atau bentuk responsnya tidak
 * sesuai kontrak. Halaman publik sengaja tidak punya jatuhan ke periode lain
 * atau konten statis: lebih baik gagal terang-terangan daripada menampilkan
 * data periode yang salah.
 */

// Simpan harus terlihat pada permintaan publik berikutnya, tanpa cache 60 detik.
const PUBLIC_CACHE = { cache: "no-store" } as const;

/**
 * Basis URL API publik. Di browser hanya `NEXT_PUBLIC_API_URL` yang tersedia,
 * mengikuti pola `lib/api.ts`.
 */
const publicApiBase = () =>
  (typeof window === "undefined" ? process.env.API_URL : undefined) ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://localhost:5000/api";

const mediaSchema = z.object({
  src: z.string(),
  alt: z.string(),
});

const highlightSchema = z.object({
  title: z.string(),
  summary: z.string(),
});

const divisionSchema = z.object({
  title: z.string(),
  images: z.array(mediaSchema),
});

export const profileContentSchema = z.object({
  hero: z.object({
    heading: z.string(),
    accent: z.string(),
    periodLabel: z.string(),
  }),
  labels: z.object({
    visionMission: z.string(),
    vision: z.string(),
    mission: z.string(),
    activities: z.string(),
    structure: z.string(),
    structureDescription: z.string(),
  }),
  mainImage: mediaSchema,
  vision: z.string(),
  missions: z.array(z.string()),
  highlights: z.array(highlightSchema),
  /** Empat hingga enam slot; lihat `PROFILE_HIGHLIGHT_PHOTO_MIN`/`MAX`. */
  highlightPhotos: z.array(mediaSchema),
  quote: z.string(),
  /** Tepat empat divisi, masing-masing minimal satu foto. */
  divisions: z.array(divisionSchema),
  story: z.object({
    title: z.string(),
    paragraphs: z.array(z.string()),
    /** Tepat sepuluh slot; lihat `PROFILE_STORY_PHOTO_COUNT`. */
    photos: z.array(mediaSchema),
  }),
});

export type ProfileMedia = z.infer<typeof mediaSchema>;
export type ProfileHighlight = z.infer<typeof highlightSchema>;
export type ProfileDivision = z.infer<typeof divisionSchema>;
export type ProfileContent = z.infer<typeof profileContentSchema>;

/** Periode yang punya konten profil, plus periode terbarunya. */
export type ProfileAvailability = {
  periods: string[];
  availablePeriods: string[];
  latestPeriod: string | null;
};

/** Konten satu periode; `content: null` berarti periode belum punya konten. */
export type ProfileDetail = {
  period: string;
  content: ProfileContent | null;
};

const availabilitySchema = z.object({
  periods: z.array(z.string().min(1)),
  availablePeriods: z.array(z.string().min(1)),
  latestPeriod: z
    .string()
    .min(1)
    .nullish()
    .transform((value) => value ?? null),
});

const detailSchema = z.object({
  period: z.string().min(1),
  content: profileContentSchema.nullable(),
});

/** Ambil bagian `data` dari envelope respons API v1. */
const readData = (body: unknown): unknown =>
  typeof body === "object" && body !== null && "data" in body
    ? (body as { data: unknown }).data
    : undefined;

const shapeError = (message: string) => new Error(message);

/** Periode-periode yang punya konten profil, terbaru lebih dulu. */
export const getProfileAvailability = async (): Promise<ProfileAvailability> => {
  const response = await apiFetch(
    `${publicApiBase()}/v1/profile`,
    PUBLIC_CACHE,
  );
  if (!response.ok) {
    throw new Error(`Daftar periode profil gagal dimuat (HTTP ${response.status}).`);
  }
  const parsed = availabilitySchema.safeParse(readData(await response.json()));
  if (!parsed.success) {
    throw shapeError("Respons daftar periode profil tidak sesuai kontrak.");
  }
  return {
    periods: [...parsed.data.periods],
    availablePeriods: [...parsed.data.availablePeriods],
    latestPeriod: parsed.data.latestPeriod,
  };
};

/**
 * Konten profil satu periode.
 *
 * Periode dikenal tanpa konten dijawab API dengan 200 dan `content: null`.
 * HTTP 404 bukan keadaan kosong; jangan menyembunyikan route/API yang tidak valid.
 */
export const getProfileDetail = async (period: string): Promise<ProfileDetail> => {
  const slug = encodeURIComponent(periodSlug(period));
  const response = await apiFetch(
    `${publicApiBase()}/v1/profile/${slug}`,
    PUBLIC_CACHE,
  );
  if (response.status === 404) throw new Error(`Periode profil "${period}" tidak dikenal API.`);
  if (!response.ok) {
    throw new Error(
      `Konten profil ${period} gagal dimuat (HTTP ${response.status}).`,
    );
  }
  const parsed = detailSchema.safeParse(readData(await response.json()));
  if (!parsed.success) {
    throw shapeError("Respons konten profil tidak sesuai kontrak.");
  }
  return parsed.data;
};

/**
 * Simpan konten profil satu periode (konten penuh, bukan tambalan bidang).
 *
 * Galat dibiarkan naik ke pemanggil supaya pesan validasi API tampil di editor,
 * dan respons yang tidak sesuai kontrak ikut gagal agar ketidakcocokan bentuk
 * data cepat terlihat.
 */
export const saveProfileContent = async (
  period: string,
  content: ProfileContent,
): Promise<ProfileDetail> => {
  const slug = encodeURIComponent(periodSlug(period));
  const response = await api.put<{ data?: unknown }>(
    `/v1/profile/${slug}`,
    content,
    { withCredentials: true },
  );
  const parsed = detailSchema.safeParse(readData(response.data));
  if (!parsed.success) {
    throw shapeError("Respons simpan tidak sesuai kontrak.");
  }
  return parsed.data;
};

/**
 * Unggah satu berkas ke media periode (bertahap).
 *
 * Berkas tidak langsung mengubah konten publik: editor menaruh `src` hasil
 * unggahan ke draft lebih dulu, dan konten baru berubah setelah PUT.
 */
export const uploadProfileMedia = async (
  period: string,
  file: File,
): Promise<ProfileMedia> => {
  const slug = encodeURIComponent(periodSlug(period));
  const form = new FormData();
  form.append("file", file);
  const response = await api.post<{ data?: unknown }>(
    `/v1/profile/${slug}/media`,
    form,
    {
      withCredentials: true,
      headers: { "Content-Type": "multipart/form-data" },
    },
  );
  const parsed = mediaSchema.safeParse(readData(response.data));
  if (!parsed.success || parsed.data.src.length === 0) {
    throw shapeError("Respons unggah tidak berisi media.");
  }
  return parsed.data;
};
