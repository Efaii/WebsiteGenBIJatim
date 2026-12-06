/**
 * Geometri murni untuk crop & pan gambar berbasis Canvas.
 *
 * Dipisahkan ke modul `.mjs` tanpa ketergantungan DOM supaya seluruh perhitungan
 * batas geser, skala `cover`, koordinat sumber piksel, dan dimensi keluaran bisa
 * diuji langsung lewat `node --test`.
 */

export const CROP_MIN_ZOOM = 1;
export const CROP_MAX_ZOOM = 3;

/** Rasio slot gambar halaman Beranda, diselaraskan dengan layout publik. */
export const HOME_IMAGE_ASPECTS = Object.freeze({
  "hero.poster": 16 / 9,
  "about.image.1": 1.18,
  "about.image.2": 1.18,
  "about.image.3": 1.26,
  "about.image.4": 1.76,
  "pilar.image.1": 3 / 2,
  "pilar.image.2": 3 / 2,
  "pilar.image.3": 3 / 2,
});

/** Rasio slot Foto Kegiatan (ProfilHighlights) untuk 4 foto vs 5-6 foto. */
export const PROFILE_HIGHLIGHT_ASPECTS_4 = Object.freeze([1.18, 1.18, 1.26, 1.76]);
export const PROFILE_HIGHLIGHT_ASPECTS_6 = Object.freeze([1.38, 0.97, 1.2, 1.72, 1.68, 0.8]);

/** Rasio eksak 10 slot kolase Cerita Kami (sesuai `PHOTO_SLOTS` di ProfilCerita.tsx). */
export const PROFILE_STORY_ASPECTS = Object.freeze([
  265 / 265,
  265 / 276,
  383 / 305,
  318 / 322,
  315 / 394,
  318 / 235,
  265 / 190,
  265 / 348,
  440 / 276,
  597 / 378,
]);

export const PROFILE_MAIN_IMAGE_ASPECT = 16 / 10;

/**
 * Rasio slot foto kegiatan pada halaman Profil.
 *
 * Saat 4 foto terisi dan slot 5-6 masih kosong, slot 1-4 mengikuti komposisi
 * 2 baris (4 foto); saat slot 5 atau 6 mulai digunakan, seluruh slot mengikuti
 * komposisi 3 baris (6 foto).
 *
 * @param {number} index
 * @param {number} filledCount
 * @returns {number}
 */
export function getProfileHighlightAspect(index, filledCount) {
  const table =
    filledCount <= 4 && index < 4
      ? PROFILE_HIGHLIGHT_ASPECTS_4
      : PROFILE_HIGHLIGHT_ASPECTS_6;
  return table[index] ?? 4 / 3;
}

/**
 * Label singkat bentuk bingkai untuk membantu admin mengenali orientasi slot.
 *
 * @param {number} aspectRatio
 * @returns {string}
 */
export function formatAspectLabel(aspectRatio) {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return "4:3";
  if (aspectRatio >= 1.55) return "Lanskap lebar";
  if (aspectRatio >= 1.12) return "Lanskap";
  if (aspectRatio >= 0.9) return "Kotak";
  return "Potret";
}

/** @param {number} value @param {number} min @param {number} max */
const clamp = (value, min, max) => Math.min(max, Math.max(min, value)) || 0;

/**
 * Skala minimum agar gambar menutup seluruh bingkai crop tanpa celah kosong.
 *
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @param {number} frameWidth
 * @param {number} frameHeight
 * @returns {number}
 */
export function coverScale(naturalWidth, naturalHeight, frameWidth, frameHeight) {
  if (
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    frameWidth <= 0 ||
    frameHeight <= 0
  ) {
    return 1;
  }
  return Math.max(frameWidth / naturalWidth, frameHeight / naturalHeight);
}

/**
 * Batasi offset geser (px pada koordinat bingkai) agar tepi gambar tidak pernah
 * meninggalkan celah kosong di dalam bingkai crop.
 *
 * @param {{
 *   naturalWidth: number,
 *   naturalHeight: number,
 *   frameWidth: number,
 *   frameHeight: number,
 *   zoom: number,
 *   offsetX: number,
 *   offsetY: number,
 * }} params
 * @returns {{ zoom: number, offsetX: number, offsetY: number, maxX: number, maxY: number, scale: number }}
 */
export function clampCropTransform({
  naturalWidth,
  naturalHeight,
  frameWidth,
  frameHeight,
  zoom,
  offsetX,
  offsetY,
}) {
  const safeZoom = clamp(
    Number.isFinite(zoom) ? zoom : CROP_MIN_ZOOM,
    CROP_MIN_ZOOM,
    CROP_MAX_ZOOM,
  );
  const scale =
    coverScale(naturalWidth, naturalHeight, frameWidth, frameHeight) * safeZoom;
  const renderedWidth = naturalWidth * scale;
  const renderedHeight = naturalHeight * scale;
  const maxX = Math.max(0, (renderedWidth - frameWidth) / 2);
  const maxY = Math.max(0, (renderedHeight - frameHeight) / 2);
  return {
    zoom: safeZoom,
    offsetX: clamp(Number.isFinite(offsetX) ? offsetX : 0, -maxX, maxX),
    offsetY: clamp(Number.isFinite(offsetY) ? offsetY : 0, -maxY, maxY),
    maxX,
    maxY,
    scale,
  };
}

/**
 * Petakan bingkai crop ke koordinat piksel asli gambar untuk `ctx.drawImage`.
 *
 * @param {{
 *   naturalWidth: number,
 *   naturalHeight: number,
 *   frameWidth: number,
 *   frameHeight: number,
 *   zoom: number,
 *   offsetX: number,
 *   offsetY: number,
 * }} params
 * @returns {{ sx: number, sy: number, sw: number, sh: number }}
 */
export function computeSourceCropRect(params) {
  const { naturalWidth, naturalHeight, frameWidth, frameHeight } = params;
  const { offsetX, offsetY, scale } = clampCropTransform(params);
  const sw = Math.min(naturalWidth, frameWidth / scale);
  const sh = Math.min(naturalHeight, frameHeight / scale);
  const renderedLeft = (frameWidth - naturalWidth * scale) / 2 + offsetX;
  const renderedTop = (frameHeight - naturalHeight * scale) / 2 + offsetY;
  const sx = clamp(-renderedLeft / scale, 0, Math.max(0, naturalWidth - sw));
  const sy = clamp(-renderedTop / scale, 0, Math.max(0, naturalHeight - sh));
  return { sx, sy, sw, sh };
}

/**
 * Hitung dimensi piksel keluaran canvas sesuai rasio target tanpa memperbesar
 * melampaui batas sisi panjang maupun resolusi sumber secara berlebihan.
 *
 * @param {number} aspectRatio
 * @param {number} sourceWidth
 * @param {number} sourceHeight
 * @param {number} [maxLongSide=1600]
 * @returns {{ width: number, height: number }}
 */
export function computeOutputDimensions(
  aspectRatio,
  sourceWidth,
  sourceHeight,
  maxLongSide = 1600,
) {
  const safeRatio = aspectRatio > 0 ? aspectRatio : 1;
  const sourceLong = Math.max(sourceWidth, sourceHeight, 1);
  const targetLong = Math.min(maxLongSide, Math.max(sourceLong, 640));
  if (safeRatio >= 1) {
    return {
      width: Math.max(1, Math.round(targetLong)),
      height: Math.max(1, Math.round(targetLong / safeRatio)),
    };
  }
  return {
    width: Math.max(1, Math.round(targetLong * safeRatio)),
    height: Math.max(1, Math.round(targetLong)),
  };
}
