/**
 * Logika murni konten Profil per periode.
 *
 * Dipisah dari `profile-content.service.ts` supaya bisa diuji langsung dengan
 * `node --test` tanpa menjalankan Next.js, dan supaya editor CMS serta halaman
 * publik memakai aturan bentuk data yang sama.
 *
 * Kontrak kanonik menerima 4 sampai 6 foto highlight (slot 1-4 wajib, slot 5-6
 * opsional) dan mempertahankan sepuluh slot foto cerita. Poster struktur dari
 * konten lama tetap terbawa, tetapi periode baru boleh tidak memiliki divisi
 * karena bagian itu tidak dikelola melalui CMS.
 *
 */

/** Jumlah minimum foto kegiatan yang wajib diisi. */
export const PROFILE_HIGHLIGHT_PHOTO_MIN = 4;
/** Jumlah maksimum foto kegiatan yang ditampilkan di kolase. */
export const PROFILE_HIGHLIGHT_PHOTO_MAX = 6;
/** Jumlah slot foto kegiatan yang tampil di editor CMS. */
export const PROFILE_HIGHLIGHT_PHOTO_COUNT = PROFILE_HIGHLIGHT_PHOTO_MAX;
/** Jumlah slot foto cerita yang tetap. */
export const PROFILE_STORY_PHOTO_COUNT = 10;

/** Token periode yang dikenali di teks CMS (mis. deskripsi struktur). */
export const PERIOD_TOKEN = "{period}";

/** @typedef {{ src: string, alt: string }} ProfileMedia */
/** @typedef {{ title: string, summary: string }} ProfileHighlight */
/** @typedef {{ title: string, images: ProfileMedia[] }} ProfileDivision */

/**
 * Sisipkan label periode aktif ke setiap token `{period}`.
 *
 * Dipakai untuk `hero.periodLabel` dan `labels.structureDescription`, jadi
 * konten tidak perlu diubah saat periode berganti. Substitusi bersifat
 * idempoten: teks tanpa token dikembalikan apa adanya.
 *
 * @param {unknown} value
 * @param {string} period
 * @returns {string}
 */
export function applyPeriodToken(value, period) {
  if (typeof value !== "string") return "";
  if (typeof period !== "string" || period.length === 0) return value;
  return value.split(PERIOD_TOKEN).join(period);
}

/**
 * Label struktural yang boleh dipakai ulang antar periode.
 *
 * Bagian ini murni kerangka tampilan (judul section, kata "Visi"/"Misi"), bukan
 * narasi atau foto, jadi periode baru boleh mewarasinya. Narasi dan media tetap
 * mulai kosong.
 */
export const STRUCTURAL_LABELS = Object.freeze({
  visionMission: "Visi & Misi",
  vision: "Visi",
  mission: "Misi",
  activities: "Apa saja yang telah kami lakukan?",
  structure: "Struktur Organisasi",
  structureDescription:
    "Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode {period}.",
});

/** @returns {ProfileMedia} */
const blankMedia = () => ({ src: "", alt: "" });

/** @param {number} count @returns {ProfileMedia[]} */
const blankMediaSlots = (count) =>
  Array.from({ length: count }, () => blankMedia());

/**
 * Kerangka kosong untuk periode baru.
 *
 * Sengaja TIDAK menyalin narasi, foto, atau judul editorial periode lain: hanya
 * label struktural dan label periode bertoken yang terisi. Periode baru karena
 * itu tidak bisa tersimpan sebelum admin mengisi bagian wajibnya.
 *
 * @returns {Record<string, unknown>}
 */
export function makeBlankProfileContent() {
  return {
    hero: { heading: "", accent: "", periodLabel: `Periode ${PERIOD_TOKEN}` },
    labels: { ...STRUCTURAL_LABELS },
    mainImage: blankMedia(),
    vision: "",
    missions: [],
    highlights: [],
    highlightPhotos: blankMediaSlots(PROFILE_HIGHLIGHT_PHOTO_COUNT),
    quote: "",
    divisions: [],
    story: {
      title: "",
      paragraphs: [],
      photos: blankMediaSlots(PROFILE_STORY_PHOTO_COUNT),
    },
  };
}

/** @param {unknown} value @returns {string} */
const asText = (value) => (typeof value === "string" ? value : "");

/** @param {unknown} value @returns {string[]} */
const asTextArray = (value) =>
  Array.isArray(value) ? value.map(asText) : [];

/** @param {unknown} value @returns {ProfileMedia} */
const asMedia = (value) => {
  const record =
    typeof value === "object" && value !== null
      ? /** @type {Record<string, unknown>} */ (value)
      : {};
  return { src: asText(record.src), alt: asText(record.alt) };
};

/**
 * Rapikan media pada slot tetap: pertahankan urutan, isi kekurangan dengan slot
 * kosong, dan buang kelebihan di luar kontrak (tidak mungkin disimpan API).
 *
 * @param {unknown} value
 * @param {number} count
 * @returns {ProfileMedia[]}
 */
const asFixedMediaSlots = (value, count) => {
  const list = Array.isArray(value) ? value : [];
  return Array.from({ length: count }, (_, index) =>
    index < list.length ? asMedia(list[index]) : blankMedia(),
  );
};

/**
 * Bentuk ulang data dari API menjadi draft editor yang lengkap.
 *
 * Semua slot tetap selalu ada di draft, sehingga editor tidak perlu menebak
 * indeks dan pengguna bisa mengganti satu slot tanpa menggeser yang lain.
 *
 * @param {unknown} content
 * @returns {Record<string, unknown>}
 */
export function normalizeProfileDraft(content) {
  const record =
    typeof content === "object" && content !== null
      ? /** @type {Record<string, unknown>} */ (content)
      : {};
  const hero =
    typeof record.hero === "object" && record.hero !== null
      ? /** @type {Record<string, unknown>} */ (record.hero)
      : {};
  const labels =
    typeof record.labels === "object" && record.labels !== null
      ? /** @type {Record<string, unknown>} */ (record.labels)
      : {};
  const story =
    typeof record.story === "object" && record.story !== null
      ? /** @type {Record<string, unknown>} */ (record.story)
      : {};
  const divisions = Array.isArray(record.divisions) ? record.divisions : [];
  const highlights = Array.isArray(record.highlights) ? record.highlights : [];

  return {
    hero: {
      heading: asText(hero.heading),
      accent: asText(hero.accent),
      periodLabel: asText(hero.periodLabel),
    },
    labels: {
      visionMission: asText(labels.visionMission),
      vision: asText(labels.vision),
      mission: asText(labels.mission),
      activities: asText(labels.activities),
      structure: asText(labels.structure),
      structureDescription: asText(labels.structureDescription),
    },
    mainImage: asMedia(record.mainImage),
    vision: asText(record.vision),
    missions: asTextArray(record.missions),
    highlights: highlights.map((item) => {
      const entry =
        typeof item === "object" && item !== null
          ? /** @type {Record<string, unknown>} */ (item)
          : {};
      return { title: asText(entry.title), summary: asText(entry.summary) };
    }),
    highlightPhotos: asFixedMediaSlots(
      record.highlightPhotos,
      PROFILE_HIGHLIGHT_PHOTO_COUNT,
    ),
    quote: asText(record.quote),
    divisions: divisions.map((item) => {
      const entry =
        typeof item === "object" && item !== null
          ? /** @type {Record<string, unknown>} */ (item)
          : {};
      const images = Array.isArray(entry.images) ? entry.images : [];
      return {
        title: asText(entry.title),
        images: images.map(asMedia),
      };
    }),
    story: {
      title: asText(story.title),
      paragraphs: asTextArray(story.paragraphs),
      photos: asFixedMediaSlots(story.photos, PROFILE_STORY_PHOTO_COUNT),
    },
  };
}

/**
 * Daftar masalah yang membuat konten belum layak disimpan.
 *
 * Dipakai editor (pesan di UI) sekaligus mengunci aturan yang sama dengan
 * validasi API. Urutannya mengikuti urutan section halaman supaya pesan pertama
 * menunjuk bagian paling atas yang perlu diisi.
 *
 * @param {unknown} content
 * @returns {string[]}
 */
export function validateProfileContent(content) {
  const draft = normalizeProfileDraft(content);
  const errors = [];
  const filled = (value) => asText(value).trim().length > 0;

  if (!filled(draft.hero.heading)) errors.push("Judul hero wajib diisi.");
  if (!filled(draft.hero.accent)) errors.push("Aksen judul hero wajib diisi.");
  if (!filled(draft.hero.periodLabel)) errors.push("Label periode wajib diisi.");
  if (!filled(draft.mainImage.src))
    errors.push("Foto utama wajib dipilih.");
  if (!filled(draft.mainImage.alt))
    errors.push("Teks alternatif foto utama wajib diisi.");
  if (!filled(draft.vision)) errors.push("Visi wajib diisi.");

  if (draft.missions.length === 0) {
    errors.push("Minimal satu misi harus ditambahkan.");
  } else if (draft.missions.some((item) => !filled(item))) {
    errors.push("Setiap misi wajib diisi.");
  }

  if (draft.highlights.length === 0) {
    errors.push("Minimal satu kegiatan unggulan harus ditambahkan.");
  } else if (
    draft.highlights.some(
      (item) => !filled(item.title) || !filled(item.summary),
    )
  ) {
    errors.push("Judul dan ringkasan setiap kegiatan unggulan wajib diisi.");
  }

  const requiredHighlights = draft.highlightPhotos.slice(
    0,
    PROFILE_HIGHLIGHT_PHOTO_MIN,
  );
  if (requiredHighlights.some((photo) => !filled(photo.src))) {
    errors.push(
      `Minimal empat foto kegiatan unggulan pertama wajib diisi (slot 1-${PROFILE_HIGHLIGHT_PHOTO_MIN}).`,
    );
  }

  if (!filled(draft.quote)) errors.push("Kutipan wajib diisi.");

  draft.divisions.forEach((division, index) => {
    if (!filled(division.title)) {
      errors.push(`Judul divisi ${index + 1} wajib diisi.`);
    }
    if (division.images.length === 0) {
      errors.push(`Divisi ${index + 1} butuh minimal satu foto.`);
    } else if (division.images.some((image) => !filled(image.src))) {
      errors.push(`Semua foto divisi ${index + 1} wajib dipilih.`);
    }
  });

  if (!filled(draft.story.title)) errors.push("Judul cerita wajib diisi.");
  if (draft.story.paragraphs.length === 0) {
    errors.push("Minimal satu paragraf cerita harus ditambahkan.");
  } else if (draft.story.paragraphs.some((item) => !filled(item))) {
    errors.push("Setiap paragraf cerita wajib diisi.");
  }
  if (draft.story.photos.some((photo) => !filled(photo.src))) {
    errors.push(
      `Kesepuluh foto cerita wajib diisi (slot 1-${PROFILE_STORY_PHOTO_COUNT}).`,
    );
  }

  return errors;
}

/**
 * Siapkan payload Simpan untuk API: rapikan draft dan buang slot foto
 * kegiatan opsional yang masih kosong agar API menerima 4-6 media valid.
 *
 * @param {unknown} content
 * @returns {Record<string, unknown>}
 */
export function prepareProfileContentForSave(content) {
  const draft = normalizeProfileDraft(content);
  return {
    ...draft,
    highlightPhotos: draft.highlightPhotos.filter(
      (photo) => asText(photo.src).trim().length > 0,
    ),
  };
}

/**
 * Periode rekomendasi untuk halaman periode kosong: periode terbaru yang punya
 * konten profil DAN lebih tua dari periode aktif.
 *
 * Sengaja tidak pernah menunjuk periode yang lebih baru, karena tautan "Cek
 * Periode ..." di `ProfilPeriodeKosong` dimaksudkan sebagai mundur ke arsip.
 *
 * @param {unknown} periods
 * @param {string | null} active
 * @returns {string | null}
 */
export function pickRecommendedPeriod(periods, active) {
  if (!Array.isArray(periods) || typeof active !== "string" || !active) {
    return null;
  }
  const older = periods.filter(
    (period) =>
      typeof period === "string" &&
      period.length > 0 &&
      period !== active &&
      period.localeCompare(active) < 0,
  );
  if (older.length === 0) return null;
  return [...older].sort((a, b) => b.localeCompare(a))[0];
}
