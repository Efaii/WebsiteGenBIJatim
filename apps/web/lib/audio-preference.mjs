/**
 * Aturan musik latar: nilai awal, batas, dan cara membaca/menyimpan preferensi.
 *
 * Dipisahkan dari komponen supaya dapat diuji tanpa merender React — pola yang
 * sama dipakai `program-presentation.mjs` dan `proker-order.mjs` di folder ini.
 */

/** Volume awal saat pengunjung belum pernah menyentuh kontrol. */
export const DEFAULT_VOLUME = 0.25;

/** Batas atas slider. 100% untuk musik latar terlalu keras; dibuka penuh pun
 * pengunjung tetap dapat menurunkannya. */
export const MAX_VOLUME = 1;

/**
 * Nilai volume terkecil yang masih dianggap "menyala". Di bawah ini slider
 * dianggap mematikan audio, supaya pengunjung dapat mematikan lewat slider
 * tanpa harus mencari tombol lain.
 */
export const SILENT_THRESHOLD = 0.001;

export const STORAGE_KEY = "genbi-audio-preference";

/** Selang pengurangan volume tiap langkah tombol panah / slider. */
export const VOLUME_STEP = 0.05;

/**
 * Rute yang tidak boleh memutar musik latar. CMS dipakai operator yang sedang
 * bekerja; musik latar di sana mengganggu dan tidak diminta.
 */
const EXCLUDED_PREFIXES = ["/admin"];

export const isAudioAllowedOnPath = (pathname) => {
  if (typeof pathname !== "string") return false;
  return !EXCLUDED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
};

/**
 * Volume → angka bulat untuk ditampilkan. Dibulatkan ke bawah supaya 0.999
 * tidak pernah tampil "100%" saat slider belum di ujung.
 */
export const volumeToPercent = (volume) => {
  const clamped = clampVolume(volume);
  return Math.round(clamped * 100);
};

export const clampVolume = (volume) => {
  if (typeof volume !== "number" || Number.isNaN(volume)) return DEFAULT_VOLUME;
  if (volume <= SILENT_THRESHOLD) return 0;
  if (volume > MAX_VOLUME) return MAX_VOLUME;
  return volume;
};

export const isMuted = (volume) => clampVolume(volume) <= SILENT_THRESHOLD;

/**
 * Membaca preferensi tersimpan. Selalu mengembalikan bentuk yang sah walau
 * localStorage kosong, rusak, atau berisi tipe yang salah — audio tidak boleh
 * gagal berbunyi karena data lama.
 */
export const readPreference = (storage) => {
  const fallback = { volume: DEFAULT_VOLUME, muted: true, touched: false };
  if (!storage || typeof storage.getItem !== "function") return fallback;

  let raw;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    // localStorage dapat melempar di mode privat / saat kuota penuh.
    return fallback;
  }
  if (!raw) return fallback;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (!parsed || typeof parsed !== "object") return fallback;

  const volume = clampVolume(parsed.volume);
  return {
    volume,
    // `muted` dihitung dari volume, bukan dipercaya dari berkas: satu sumber
    // kebenaran supaya slider dan tombol tidak pernah bertentangan.
    muted: isMuted(volume) || parsed.muted === true,
    touched: parsed.touched === true,
  };
};

export const writePreference = (storage, preference) => {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        volume: clampVolume(preference.volume),
        muted: preference.muted === true,
        touched: preference.touched === true,
      }),
    );
  } catch {
    // Kuota penuh / mode privat: preferensi tidak tersimpan, audio tetap jalan.
  }
};
