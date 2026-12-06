import { ApiError } from '../lib/api-error';
import { parsePeriodLabel, parsePeriodSlug, periodToSlug } from './public-periods';

/**
 * Kontrak konten halaman Profil tingkat Korwil, per periode.
 *
 * Semua teks dan foto dapat diedit dari CMS; yang tetap adalah geometrinya
 * (jumlah foto kolase highlight, jumlah divisi, jumlah foto cerita), karena
 * tata letak halaman mengasumsikan angka itu (lihat `apps/web/app/profil/*`).
 * Nilai bawaan di bawah adalah string yang saat ini tampil di halaman publik,
 * jadi editor yang belum pernah menyimpan melihat teks yang sama.
 *
 * `{period}` adalah token yang diganti label periode saat dibaca, supaya
 * kalimat seperti "periode 2025/2026." tetap akurat untuk periode lain tanpa
 * menyimpan salinan berbeda per periode.
 */

export type ProfileImage = { src: string; alt: string };

export type ProfileContent = {
  hero: { heading: string; accent: string; periodLabel: string };
  labels: {
    visionMission: string;
    vision: string;
    mission: string;
    activities: string;
    structure: string;
    structureDescription: string;
  };
  mainImage: ProfileImage;
  vision: string;
  missions: string[];
  highlights: { title: string; summary: string }[];
  highlightPhotos: ProfileImage[];
  quote: string;
  divisions: { title: string; images: ProfileImage[] }[];
  story: { title: string; paragraphs: string[]; photos: ProfileImage[] };
};

export const PROFILE_PERIOD_TOKEN = '{period}';

/** String yang saat ini tampil di halaman publik (Oktober 2026). */
export const PROFILE_DEFAULTS = {
  hero: {
    heading: 'Kenali Koordinator Komisariat',
    accent: 'GenBI Jawa Timur',
    periodLabel: `Periode ${PROFILE_PERIOD_TOKEN}`,
  },
  labels: {
    visionMission: 'Visi & Misi',
    vision: 'Visi',
    mission: 'Misi',
    activities: 'Apa saja yang telah kami lakukan?',
    structure: 'Struktur Organisasi',
    structureDescription: `Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode ${PROFILE_PERIOD_TOKEN}.`,
  },
  storyTitle: 'Cerita Kami',
} as const;

export const PROFILE_LIMITS = {
  heading: 120,
  periodLabel: 80,
  label: 160,
  structureDescription: 400,
  vision: 1000,
  mission: 400,
  missions: { min: 1, max: 10 },
  highlights: { min: 1, max: 12 },
  highlightTitle: 160,
  highlightSummary: 1200,
  highlightPhotos: { min: 4, max: 6 },
  divisions: 4,
  divisionTitle: 120,
  divisionSlides: { min: 1, max: 12 },
  paragraphs: { min: 1, max: 12 },
  paragraph: 1500,
  storyTitle: 120,
  storyPhotos: 10,
  quote: 600,
  alt: 300,
  /** Pagar pengaman terakhir ukuran dokumen JSON (batas per bidang lebih dulu). */
  contentBytes: 200_000,
  /** Batas berkas media yang diterima (sebelum konversi WebP). */
  mediaBytes: 8 * 1024 * 1024,
  /** Sisi panjang maksimum gambar yang disimpan. */
  mediaMaxSide: 1920,
} as const;

export const PROFILE_MEDIA_DIR = 'profil';

/** `/uploads/profil/<slug>/` — satu direktori per periode, tidak pernah dibagi. */
export const profileMediaPrefix = (periodSlug: string) =>
  `/uploads/${PROFILE_MEDIA_DIR}/${periodSlug}/`;

const MANAGED_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/;

const hasUnsafeUrlSyntax = (value: string) =>
  value.includes('\\') ||
  value.includes('?') ||
  value.includes('#') ||
  value.includes('..') ||
  value.startsWith('//') ||
  /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);

/**
 * `true` hanya untuk path media yang kita kelola untuk periode itu sendiri:
 * `/uploads/profil/<slug>/<nama>.webp`. Protokol, `//`, `..`, query, fragmen,
 * dan direktori periode lain semuanya ditolak (tidak ada fallback periode).
 */
export const isManagedProfilePath = (value: unknown, periodSlug: string): value is string => {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (hasUnsafeUrlSyntax(value)) return false;
  const prefix = profileMediaPrefix(periodSlug);
  if (!value.startsWith(prefix)) return false;
  const filename = value.slice(prefix.length);
  return MANAGED_FILENAME.test(filename);
};

/**
 * `true` untuk path aset lokal repo yang boleh dipakai skrip seed sebagai
 * sumber. Nilai `src` mentah hanya sah di dalam seed; API selalu menolaknya.
 */
export const isSeedSourcePath = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (!value.startsWith('/')) return false;
  if (hasUnsafeUrlSyntax(value)) return false;
  return !value.startsWith(`/uploads/${PROFILE_MEDIA_DIR}/`);
};

/** Parse syntax only; the application service checks database registration. */
export const profilePeriodLabel = (slug: string): string | null => parsePeriodSlug(slug);

/** Terima label (`2025/2026`) atau slug (`2025-2026`) dari fixture seed. */
export const profilePeriodFromInput = (
  value: unknown,
): { slug: string; label: string } | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const label = parsePeriodLabel(trimmed) ?? parsePeriodSlug(trimmed);
  return label ? { slug: periodToSlug(label), label } : null;
};

/** Ganti seluruh token `{period}` dengan label periode. */
export const applyProfilePeriodToken = (value: string, label: string) =>
  value.split(PROFILE_PERIOD_TOKEN).join(label);

const fail = (field: string, message: string): never => {
  throw new ApiError('VALIDATION_ERROR', `${field} ${message}`, 400);
};

const requireText = (value: unknown, field: string, max: number): string => {
  if (typeof value !== 'string') fail(field, 'harus berupa teks.');
  const text = (value as string).trim();
  if (text.length === 0) fail(field, 'tidak boleh kosong.');
  if (text.length > max) fail(field, `maksimal ${max} karakter.`);
  return text;
};

const requireOptionalText = (value: unknown, field: string, max: number): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(field, 'harus berupa teks.');
  const text = (value as string).trim();
  if (text.length > max) fail(field, `maksimal ${max} karakter.`);
  return text;
};

const requireObject = (value: unknown, field: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(field, 'harus berupa objek.');
  }
  return value as Record<string, unknown>;
};

const requireArray = (
  value: unknown,
  field: string,
  bounds: { min: number; max: number },
): unknown[] => {
  if (!Array.isArray(value)) fail(field, 'harus berupa daftar.');
  const items = value as unknown[];
  if (items.length < bounds.min || items.length > bounds.max) {
    fail(field, `harus berisi ${bounds.min}-${bounds.max} item.`);
  }
  return items;
};

const requireExactArray = (value: unknown, field: string, length: number): unknown[] => {
  if (!Array.isArray(value) || value.length !== length) {
    fail(field, `harus berisi tepat ${length} item.`);
  }
  return value as unknown[];
};

const requireImageWith =
  (allowLocalSource: boolean) =>
  (value: unknown, field: string, periodSlug: string): ProfileImage => {
    const object = requireObject(value, field);
    const src = object.src;
    if (!isManagedProfilePath(src, periodSlug) && !(allowLocalSource && isSeedSourcePath(src))) {
      fail(
        field,
        allowLocalSource
          ? `harus memakai berkas periode ini (${profileMediaPrefix(periodSlug)}...webp) atau aset lokal repo.`
          : `harus memakai berkas media periode ini (${profileMediaPrefix(periodSlug)}...webp).`,
      );
    }
    return {
      src: src as string,
      alt: requireOptionalText(object.alt, `${field}.alt`, PROFILE_LIMITS.alt),
    };
  };

const validateProfileContentWith = (
  raw: unknown,
  periodSlug: string,
  requireImage: (value: unknown, field: string, periodSlug: string) => ProfileImage,
): { content: ProfileContent; referencedPaths: string[] } => {
  const root = requireObject(raw, 'Konten profil');

  const heroRaw = requireObject(root.hero, 'hero');
  const hero = {
    heading: requireText(heroRaw.heading, 'hero.heading', PROFILE_LIMITS.heading),
    accent: requireText(heroRaw.accent, 'hero.accent', PROFILE_LIMITS.heading),
    periodLabel: requireText(heroRaw.periodLabel, 'hero.periodLabel', PROFILE_LIMITS.periodLabel),
  };

  const labelsRaw = requireObject(root.labels, 'labels');
  const labels = {
    visionMission: requireText(labelsRaw.visionMission, 'labels.visionMission', PROFILE_LIMITS.label),
    vision: requireText(labelsRaw.vision, 'labels.vision', PROFILE_LIMITS.label),
    mission: requireText(labelsRaw.mission, 'labels.mission', PROFILE_LIMITS.label),
    activities: requireText(labelsRaw.activities, 'labels.activities', PROFILE_LIMITS.label),
    structure: requireText(labelsRaw.structure, 'labels.structure', PROFILE_LIMITS.label),
    structureDescription: requireText(
      labelsRaw.structureDescription,
      'labels.structureDescription',
      PROFILE_LIMITS.structureDescription,
    ),
  };

  const mainImage = requireImage(root.mainImage, 'mainImage', periodSlug);
  const vision = requireText(root.vision, 'vision', PROFILE_LIMITS.vision);

  const missions = requireArray(root.missions, 'missions', PROFILE_LIMITS.missions).map(
    (item, index) => requireText(item, `missions[${index}]`, PROFILE_LIMITS.mission),
  );

  const highlights = requireArray(root.highlights, 'highlights', PROFILE_LIMITS.highlights).map(
    (item, index) => {
      const object = requireObject(item, `highlights[${index}]`);
      return {
        title: requireText(object.title, `highlights[${index}].title`, PROFILE_LIMITS.highlightTitle),
        summary: requireText(
          object.summary,
          `highlights[${index}].summary`,
          PROFILE_LIMITS.highlightSummary,
        ),
      };
    },
  );

  const highlightPhotos = requireArray(
    root.highlightPhotos,
    'highlightPhotos',
    PROFILE_LIMITS.highlightPhotos,
  ).map((item, index) => requireImage(item, `highlightPhotos[${index}]`, periodSlug));

  const quote = requireText(root.quote, 'quote', PROFILE_LIMITS.quote);

  const divisions = root.divisions === undefined
    ? []
    : requireArray(root.divisions, 'divisions', { min: 0, max: PROFILE_LIMITS.divisions }).map(
        (item, index) => {
          const object = requireObject(item, `divisions[${index}]`);
          return {
            title: requireText(object.title, `divisions[${index}].title`, PROFILE_LIMITS.divisionTitle),
            images: requireArray(
              object.images,
              `divisions[${index}].images`,
              PROFILE_LIMITS.divisionSlides,
            ).map((image, imageIndex) =>
              requireImage(image, `divisions[${index}].images[${imageIndex}]`, periodSlug),
            ),
          };
        },
      );

  const storyRaw = requireObject(root.story, 'story');
  const story = {
    title: requireText(storyRaw.title, 'story.title', PROFILE_LIMITS.storyTitle),
    paragraphs: requireArray(storyRaw.paragraphs, 'story.paragraphs', PROFILE_LIMITS.paragraphs).map(
      (item, index) => requireText(item, `story.paragraphs[${index}]`, PROFILE_LIMITS.paragraph),
    ),
    photos: requireExactArray(storyRaw.photos, 'story.photos', PROFILE_LIMITS.storyPhotos).map(
      (item, index) => requireImage(item, `story.photos[${index}]`, periodSlug),
    ),
  };

  const content: ProfileContent = {
    hero,
    labels,
    mainImage,
    vision,
    missions,
    highlights,
    highlightPhotos,
    quote,
    divisions,
    story,
  };

  const bytes = Buffer.byteLength(JSON.stringify(content), 'utf8');
  if (bytes > PROFILE_LIMITS.contentBytes) {
    fail('Konten profil', `melebihi ${PROFILE_LIMITS.contentBytes} byte (${bytes} byte).`);
  }

  return { content, referencedPaths: collectProfileMediaPaths(content) };
};

/**
 * Validasi + normalisasi konten Profil untuk satu periode.
 *
 * Menolak isi yang tidak lengkap, tipe yang salah, ukuran melebihi batas,
 * jumlah foto yang tidak sesuai geometri halaman, dan `src` yang bukan media
 * milik periode itu. Nilai yang tidak dikenal dibuang, sehingga yang tersimpan
 * selalu tepat berisi kunci kontrak.
 */
export const validateProfileContent = (raw: unknown, periodSlug: string) =>
  validateProfileContentWith(raw, periodSlug, requireImageWith(false));

/**
 * Validasi konten fixture seed: bentuknya sama ketatnya, tetapi `src` masih
 * boleh menunjuk aset lokal repo. Skrip seed menggantinya dengan media
 * terkelola sebelum apa pun disimpan.
 */
export const validateSeedProfileContent = (raw: unknown, periodSlug: string) =>
  validateProfileContentWith(raw, periodSlug, requireImageWith(true));

/** Semua referensi gambar pada konten (urut, tanpa duplikat). */
export const collectProfileMediaPaths = (content: ProfileContent): string[] => {
  const paths = [
    content.mainImage.src,
    ...content.highlightPhotos.map((image) => image.src),
    ...content.divisions.flatMap((division) => division.images.map((image) => image.src)),
    ...content.story.photos.map((image) => image.src),
  ];
  return [...new Set(paths)];
};

/**
 * Semua referensi gambar beserta alt-nya, dipakai skrip seed untuk memetakan
 * `src` lokal repo ke media terkelola.
 */
export const collectProfileMediaRefs = (
  content: ProfileContent,
): { path: string; alt: string }[] => {
  const images = [
    content.mainImage,
    ...content.highlightPhotos,
    ...content.divisions.flatMap((division) => division.images),
    ...content.story.photos,
  ];
  const byPath = new Map<string, string>();
  for (const image of images) if (!byPath.has(image.src)) byPath.set(image.src, image.alt);
  return [...byPath].map(([path, alt]) => ({ path, alt }));
};

/** Ganti label periode pada string bertoken (judul hero + deskripsi struktur). */
export const applyProfilePeriodLabels = (content: ProfileContent, label: string): ProfileContent => ({
  ...content,
  hero: { ...content.hero, periodLabel: applyProfilePeriodToken(content.hero.periodLabel, label) },
  labels: {
    ...content.labels,
    structureDescription: applyProfilePeriodToken(content.labels.structureDescription, label),
  },
});
