"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.applyProfilePeriodLabels = exports.collectProfileMediaRefs = exports.collectProfileMediaPaths = exports.validateSeedProfileContent = exports.validateProfileContent = exports.applyProfilePeriodToken = exports.profilePeriodFromInput = exports.profilePeriodLabel = exports.isSeedSourcePath = exports.isManagedProfilePath = exports.profileMediaPrefix = exports.PROFILE_MEDIA_DIR = exports.PROFILE_LIMITS = exports.PROFILE_DEFAULTS = exports.PROFILE_PERIOD_TOKEN = void 0;
const api_error_1 = require("../lib/api-error");
const public_periods_1 = require("./public-periods");
exports.PROFILE_PERIOD_TOKEN = '{period}';
/** String yang saat ini tampil di halaman publik (Oktober 2026). */
exports.PROFILE_DEFAULTS = {
    hero: {
        heading: 'Kenali Koordinator Komisariat',
        accent: 'GenBI Jawa Timur',
        periodLabel: `Periode ${exports.PROFILE_PERIOD_TOKEN}`,
    },
    labels: {
        visionMission: 'Visi & Misi',
        vision: 'Visi',
        mission: 'Misi',
        activities: 'Apa saja yang telah kami lakukan?',
        structure: 'Struktur Organisasi',
        structureDescription: `Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode ${exports.PROFILE_PERIOD_TOKEN}.`,
    },
    storyTitle: 'Cerita Kami',
};
exports.PROFILE_LIMITS = {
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
    contentBytes: 200000,
    /** Batas berkas media yang diterima (sebelum konversi WebP). */
    mediaBytes: 8 * 1024 * 1024,
    /** Sisi panjang maksimum gambar yang disimpan. */
    mediaMaxSide: 1920,
};
exports.PROFILE_MEDIA_DIR = 'profil';
/** `/uploads/profil/<slug>/` — satu direktori per periode, tidak pernah dibagi. */
const profileMediaPrefix = (periodSlug) => `/uploads/${exports.PROFILE_MEDIA_DIR}/${periodSlug}/`;
exports.profileMediaPrefix = profileMediaPrefix;
const MANAGED_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/;
const hasUnsafeUrlSyntax = (value) => value.includes('\\') ||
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
const isManagedProfilePath = (value, periodSlug) => {
    if (typeof value !== 'string' || value.length === 0)
        return false;
    if (hasUnsafeUrlSyntax(value))
        return false;
    const prefix = (0, exports.profileMediaPrefix)(periodSlug);
    if (!value.startsWith(prefix))
        return false;
    const filename = value.slice(prefix.length);
    return MANAGED_FILENAME.test(filename);
};
exports.isManagedProfilePath = isManagedProfilePath;
/**
 * `true` untuk path aset lokal repo yang boleh dipakai skrip seed sebagai
 * sumber. Nilai `src` mentah hanya sah di dalam seed; API selalu menolaknya.
 */
const isSeedSourcePath = (value) => {
    if (typeof value !== 'string' || value.length === 0)
        return false;
    if (!value.startsWith('/'))
        return false;
    if (hasUnsafeUrlSyntax(value))
        return false;
    return !value.startsWith(`/uploads/${exports.PROFILE_MEDIA_DIR}/`);
};
exports.isSeedSourcePath = isSeedSourcePath;
/** Parse syntax only; the application service checks database registration. */
const profilePeriodLabel = (slug) => (0, public_periods_1.parsePeriodSlug)(slug);
exports.profilePeriodLabel = profilePeriodLabel;
/** Terima label (`2025/2026`) atau slug (`2025-2026`) dari fixture seed. */
const profilePeriodFromInput = (value) => {
    if (typeof value !== 'string')
        return null;
    const trimmed = value.trim();
    const label = (0, public_periods_1.parsePeriodLabel)(trimmed) ?? (0, public_periods_1.parsePeriodSlug)(trimmed);
    return label ? { slug: (0, public_periods_1.periodToSlug)(label), label } : null;
};
exports.profilePeriodFromInput = profilePeriodFromInput;
/** Ganti seluruh token `{period}` dengan label periode. */
const applyProfilePeriodToken = (value, label) => value.split(exports.PROFILE_PERIOD_TOKEN).join(label);
exports.applyProfilePeriodToken = applyProfilePeriodToken;
const fail = (field, message) => {
    throw new api_error_1.ApiError('VALIDATION_ERROR', `${field} ${message}`, 400);
};
const requireText = (value, field, max) => {
    if (typeof value !== 'string')
        fail(field, 'harus berupa teks.');
    const text = value.trim();
    if (text.length === 0)
        fail(field, 'tidak boleh kosong.');
    if (text.length > max)
        fail(field, `maksimal ${max} karakter.`);
    return text;
};
const requireOptionalText = (value, field, max) => {
    if (value === undefined || value === null)
        return '';
    if (typeof value !== 'string')
        fail(field, 'harus berupa teks.');
    const text = value.trim();
    if (text.length > max)
        fail(field, `maksimal ${max} karakter.`);
    return text;
};
const requireObject = (value, field) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail(field, 'harus berupa objek.');
    }
    return value;
};
const requireArray = (value, field, bounds) => {
    if (!Array.isArray(value))
        fail(field, 'harus berupa daftar.');
    const items = value;
    if (items.length < bounds.min || items.length > bounds.max) {
        fail(field, `harus berisi ${bounds.min}-${bounds.max} item.`);
    }
    return items;
};
const requireExactArray = (value, field, length) => {
    if (!Array.isArray(value) || value.length !== length) {
        fail(field, `harus berisi tepat ${length} item.`);
    }
    return value;
};
const requireImageWith = (allowLocalSource) => (value, field, periodSlug) => {
    const object = requireObject(value, field);
    const src = object.src;
    if (!(0, exports.isManagedProfilePath)(src, periodSlug) && !(allowLocalSource && (0, exports.isSeedSourcePath)(src))) {
        fail(field, allowLocalSource
            ? `harus memakai berkas periode ini (${(0, exports.profileMediaPrefix)(periodSlug)}...webp) atau aset lokal repo.`
            : `harus memakai berkas media periode ini (${(0, exports.profileMediaPrefix)(periodSlug)}...webp).`);
    }
    return {
        src: src,
        alt: requireOptionalText(object.alt, `${field}.alt`, exports.PROFILE_LIMITS.alt),
    };
};
const validateProfileContentWith = (raw, periodSlug, requireImage) => {
    const root = requireObject(raw, 'Konten profil');
    const heroRaw = requireObject(root.hero, 'hero');
    const hero = {
        heading: requireText(heroRaw.heading, 'hero.heading', exports.PROFILE_LIMITS.heading),
        accent: requireText(heroRaw.accent, 'hero.accent', exports.PROFILE_LIMITS.heading),
        periodLabel: requireText(heroRaw.periodLabel, 'hero.periodLabel', exports.PROFILE_LIMITS.periodLabel),
    };
    const labelsRaw = requireObject(root.labels, 'labels');
    const labels = {
        visionMission: requireText(labelsRaw.visionMission, 'labels.visionMission', exports.PROFILE_LIMITS.label),
        vision: requireText(labelsRaw.vision, 'labels.vision', exports.PROFILE_LIMITS.label),
        mission: requireText(labelsRaw.mission, 'labels.mission', exports.PROFILE_LIMITS.label),
        activities: requireText(labelsRaw.activities, 'labels.activities', exports.PROFILE_LIMITS.label),
        structure: requireText(labelsRaw.structure, 'labels.structure', exports.PROFILE_LIMITS.label),
        structureDescription: requireText(labelsRaw.structureDescription, 'labels.structureDescription', exports.PROFILE_LIMITS.structureDescription),
    };
    const mainImage = requireImage(root.mainImage, 'mainImage', periodSlug);
    const vision = requireText(root.vision, 'vision', exports.PROFILE_LIMITS.vision);
    const missions = requireArray(root.missions, 'missions', exports.PROFILE_LIMITS.missions).map((item, index) => requireText(item, `missions[${index}]`, exports.PROFILE_LIMITS.mission));
    const highlights = requireArray(root.highlights, 'highlights', exports.PROFILE_LIMITS.highlights).map((item, index) => {
        const object = requireObject(item, `highlights[${index}]`);
        return {
            title: requireText(object.title, `highlights[${index}].title`, exports.PROFILE_LIMITS.highlightTitle),
            summary: requireText(object.summary, `highlights[${index}].summary`, exports.PROFILE_LIMITS.highlightSummary),
        };
    });
    const highlightPhotos = requireArray(root.highlightPhotos, 'highlightPhotos', exports.PROFILE_LIMITS.highlightPhotos).map((item, index) => requireImage(item, `highlightPhotos[${index}]`, periodSlug));
    const quote = requireText(root.quote, 'quote', exports.PROFILE_LIMITS.quote);
    const divisions = root.divisions === undefined
        ? []
        : requireArray(root.divisions, 'divisions', { min: 0, max: exports.PROFILE_LIMITS.divisions }).map((item, index) => {
            const object = requireObject(item, `divisions[${index}]`);
            return {
                title: requireText(object.title, `divisions[${index}].title`, exports.PROFILE_LIMITS.divisionTitle),
                images: requireArray(object.images, `divisions[${index}].images`, exports.PROFILE_LIMITS.divisionSlides).map((image, imageIndex) => requireImage(image, `divisions[${index}].images[${imageIndex}]`, periodSlug)),
            };
        });
    const storyRaw = requireObject(root.story, 'story');
    const story = {
        title: requireText(storyRaw.title, 'story.title', exports.PROFILE_LIMITS.storyTitle),
        paragraphs: requireArray(storyRaw.paragraphs, 'story.paragraphs', exports.PROFILE_LIMITS.paragraphs).map((item, index) => requireText(item, `story.paragraphs[${index}]`, exports.PROFILE_LIMITS.paragraph)),
        photos: requireExactArray(storyRaw.photos, 'story.photos', exports.PROFILE_LIMITS.storyPhotos).map((item, index) => requireImage(item, `story.photos[${index}]`, periodSlug)),
    };
    const content = {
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
    if (bytes > exports.PROFILE_LIMITS.contentBytes) {
        fail('Konten profil', `melebihi ${exports.PROFILE_LIMITS.contentBytes} byte (${bytes} byte).`);
    }
    return { content, referencedPaths: (0, exports.collectProfileMediaPaths)(content) };
};
/**
 * Validasi + normalisasi konten Profil untuk satu periode.
 *
 * Menolak isi yang tidak lengkap, tipe yang salah, ukuran melebihi batas,
 * jumlah foto yang tidak sesuai geometri halaman, dan `src` yang bukan media
 * milik periode itu. Nilai yang tidak dikenal dibuang, sehingga yang tersimpan
 * selalu tepat berisi kunci kontrak.
 */
const validateProfileContent = (raw, periodSlug) => validateProfileContentWith(raw, periodSlug, requireImageWith(false));
exports.validateProfileContent = validateProfileContent;
/**
 * Validasi konten fixture seed: bentuknya sama ketatnya, tetapi `src` masih
 * boleh menunjuk aset lokal repo. Skrip seed menggantinya dengan media
 * terkelola sebelum apa pun disimpan.
 */
const validateSeedProfileContent = (raw, periodSlug) => validateProfileContentWith(raw, periodSlug, requireImageWith(true));
exports.validateSeedProfileContent = validateSeedProfileContent;
/** Semua referensi gambar pada konten (urut, tanpa duplikat). */
const collectProfileMediaPaths = (content) => {
    const paths = [
        content.mainImage.src,
        ...content.highlightPhotos.map((image) => image.src),
        ...content.divisions.flatMap((division) => division.images.map((image) => image.src)),
        ...content.story.photos.map((image) => image.src),
    ];
    return [...new Set(paths)];
};
exports.collectProfileMediaPaths = collectProfileMediaPaths;
/**
 * Semua referensi gambar beserta alt-nya, dipakai skrip seed untuk memetakan
 * `src` lokal repo ke media terkelola.
 */
const collectProfileMediaRefs = (content) => {
    const images = [
        content.mainImage,
        ...content.highlightPhotos,
        ...content.divisions.flatMap((division) => division.images),
        ...content.story.photos,
    ];
    const byPath = new Map();
    for (const image of images)
        if (!byPath.has(image.src))
            byPath.set(image.src, image.alt);
    return [...byPath].map(([path, alt]) => ({ path, alt }));
};
exports.collectProfileMediaRefs = collectProfileMediaRefs;
/** Ganti label periode pada string bertoken (judul hero + deskripsi struktur). */
const applyProfilePeriodLabels = (content, label) => ({
    ...content,
    hero: { ...content.hero, periodLabel: (0, exports.applyProfilePeriodToken)(content.hero.periodLabel, label) },
    labels: {
        ...content.labels,
        structureDescription: (0, exports.applyProfilePeriodToken)(content.labels.structureDescription, label),
    },
});
exports.applyProfilePeriodLabels = applyProfilePeriodLabels;
