/**
 * Aturan "navigasi antar-section" untuk splash pemuatan rute.
 *
 * Splash hanya dipakai saat pengguna berpindah BAGIAN situs, bukan saat
 * berpindah halaman di dalam bagian yang sama. Alasannya: perpindahan di dalam
 * bagian (mis. daftar berita -> detail berita, atau ganti periode profil)
 * sudah punya fallback rute yang lebih ringan, dan splash layar penuh terasa
 * berlebihan untuk itu.
 *
 * Bagian ditentukan oleh segmen pertama path:
 *   "/"                  -> bagian kosong (beranda, berdiri sendiri)
 *   "/profil"            -> "profil"
 *   "/profil/2024-2025"  -> "profil"   (sama, bukan antar-section)
 *   "/news/tiga-berita"  -> "news"     (sama, bukan antar-section)
 *
 * Area admin dikecualikan sepenuhnya: admin punya tata letak dan fallback
 * sendiri, dan kerangka admin tidak memakai splash publik.
 *
 * Query dan hash diabaikan lebih dulu, jadi perubahan hanya-query atau
 * hanya-hash tidak pernah dianggap navigasi antar-section.
 */

const ADMIN_ROOT = "/admin";

/**
 * Umur penanda navigasi yang tidak pernah dipakai fallback rute.
 *
 * Klik pada tautan bisa dibatalkan sebelum rute benar-benar berpindah (tombol
 * di dalam kartu memanggil `preventDefault`). Penanda seperti itu harus
 * kedaluwarsa sendiri, kalau tidak fallback rute pada navigasi BERIKUTNYA akan
 * salah dianggap bagian dari navigasi antar-section dan tampil kosong.
 */
const PENDING_TTL_MS = 2000;

/** Buang query dan hash, rapikan path kosong menjadi "/". */
export function normalizePath(pathname) {
  if (typeof pathname !== "string") return "/";
  const withoutHash = pathname.split("#")[0];
  const withoutQuery = withoutHash.split("?")[0];
  return withoutQuery.length === 0 ? "/" : withoutQuery;
}

/** Segmen pertama path, atau string kosong untuk beranda. */
export function firstSegment(pathname) {
  const segments = normalizePath(pathname).split("/").filter(Boolean);
  return segments[0] ?? "";
}

/** True untuk "/admin" dan seluruh path di bawahnya. */
export function isAdminPath(pathname) {
  const path = normalizePath(pathname);
  return path === ADMIN_ROOT || path.startsWith(`${ADMIN_ROOT}/`);
}

/**
 * True bila perpindahan `from` -> `to` menyeberangi bagian situs.
 *
 * `from` dan `to` boleh berisi query/hash; keduanya dinormalisasi lebih dulu.
 */
export function isCrossSectionNavigation(from, to) {
  const fromPath = normalizePath(from);
  const toPath = normalizePath(to);

  if (fromPath === toPath) return false;
  if (isAdminPath(fromPath) || isAdminPath(toPath)) return false;

  return firstSegment(fromPath) !== firstSegment(toPath);
}

/*
 * Penanda navigasi yang sedang berjalan.
 *
 * Siapa yang menulis apa:
 *
 *   klik tautan (fase capture) -> `markPendingNavigation`  (niat)
 *   fallback rute dirender     -> `claimPendingNavigation` (bukti)
 *   fallback rute dilepas      -> `releasePendingNavigation` (selesai)
 *   rute baru tampil           -> `clearPendingNavigation` (jaring pengaman)
 *
 * Kenapa "selesai" tidak diambil dari perubahan path: Next menulis alamat baru
 * di AWAL navigasi, puluhan milidetik setelah klik, jauh sebelum halaman baru
 * siap. Pathname karena itu menipu. Fallback rute sebaliknya hidup tepat
 * selama halaman tujuan belum siap: ia dipasang saat navigasi mulai dan
 * dilepas saat konten benar-benar commit. Siklus fallback itulah satu-satunya
 * penanda "mulai" dan "selesai" yang tepat.
 *
 * Konsekuensi yang disengaja: bila Next menganggap rute tujuan langsung siap
 * (tidak ada fallback yang dipasang), splash tidak pernah muncul. Itu benar —
 * tidak ada yang perlu ditutupi.
 */
let pendingNavigation = null;

/*
 * Fallback yang sedang memegang penanda (fallback akar dan fallback segmen
 * tujuan bisa hidup bersamaan). Disimpan sebagai token, bukan angka, supaya
 * setiap fallback bisa melepas pegangannya sendiri-sendiri — penting untuk
 * pelepasan tertunda di bawah.
 */
let holderTokens = new Set();
let nextToken = 1;

const listeners = new Set();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribePendingNavigation(listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Catat niat berpindah bagian. Belum berarti splash akan tampil. */
export function markPendingNavigation(from, to, now = Date.now()) {
  pendingNavigation = {
    from: normalizePath(from),
    to: normalizePath(to),
    claimed: false,
    mintedAt: now,
  };
  holderTokens = new Set();
  notify();
}

/**
 * Dipanggil fallback rute saat ia benar-benar dirender.
 *
 * Mengembalikan token pemegang bila fallback ini milik navigasi antar-bagian,
 * atau `null` bila fallback berdiri sendiri (navigasi di dalam bagian yang
 * sama, muatan awal, atau klik yang telanjur kedaluwarsa). Token dipakai lagi
 * saat fallback dilepas, sehingga setiap fallback hanya melepas pegangannya
 * sendiri.
 *
 * Klaim pertama memberi tahu pelanggan (splash perlu isyarat "navigasi ini
 * nyata" untuk mulai menghitung jeda 120 ms). Klaim berikutnya — fallback akar
 * dan fallback segmen tujuan bisa sama-sama mengklaim — tidak perlu memberi
 * tahu lagi.
 */
export function claimPendingNavigation(now = Date.now()) {
  if (pendingNavigation === null) return null;

  /*
   * Penanda yang telanjur tua tidak boleh dipakai: ia sisa klik yang batal,
   * bukan navigasi ini. Buang supaya fallback tampil normal.
   */
  if (now - pendingNavigation.mintedAt > PENDING_TTL_MS) {
    pendingNavigation = null;
    holderTokens = new Set();
    notify();
    return null;
  }

  const wasClaimed = pendingNavigation.claimed;
  pendingNavigation.claimed = true;

  const token = nextToken++;
  holderTokens.add(token);

  if (!wasClaimed) notify();

  return token;
}

/**
 * Lepas pegangan satu fallback.
 *
 * Navigasi baru dianggap selesai setelah pemegang terakhir lepas, jadi
 * fallback akar dan fallback segmen tujuan bisa hidup berdampingan tanpa saling
 * menutup splash.
 */
export function releasePendingNavigation(token) {
  if (token === undefined || token === null) return;
  if (!holderTokens.delete(token)) return;

  if (holderTokens.size > 0) return;

  if (pendingNavigation === null) return;
  pendingNavigation = null;
  notify();
}

/*
 * Pelepasan tertunda.
 *
 * Mode ketat React (aktif di `next dev`) memasang efek, melepasnya, lalu
 * memasangnya lagi pada instance yang SAMA. Bila pelepasan pertama dijalankan
 * langsung, penanda navigasi terhapus sebelum pemasangan kedua sempat
 * mengklaimnya — splash tidak pernah muncul, dan itu hanya terjadi di `dev`,
 * tidak pernah di build produksi.
 *
 * Karena itu fallback tidak melepas secara langsung. Ia menjadwalkan pelepasan
 * pada giliran berikutnya, dan pemasangan kedua membatalkannya. Pada produksi
 * (satu kali pasang/lepas) jadwal itu berjalan sendirian dan hasilnya sama.
 */
const releaseTimers = new Map();

/** Jadwalkan pelepasan token ini sampai giliran berikutnya; bisa dibatalkan. */
export function schedulePendingRelease(token) {
  if (token === undefined || token === null) return;
  if (!holderTokens.has(token)) return;
  if (releaseTimers.has(token)) return;

  const timer = setTimeout(() => {
    releaseTimers.delete(token);
    releasePendingNavigation(token);
  }, 0);

  releaseTimers.set(token, timer);
}

/** Batalkan pelepasan tertunda milik token ini (fallback yang sama dipasang kembali). */
export function cancelPendingRelease(token) {
  if (token === undefined || token === null) return;
  const timer = releaseTimers.get(token);
  if (timer === undefined) return;
  clearTimeout(timer);
  releaseTimers.delete(token);
}

/** Buang penanda tanpa menunggu pelepasan fallback. */
export function clearPendingNavigation() {
  for (const timer of releaseTimers.values()) clearTimeout(timer);
  releaseTimers.clear();
  holderTokens = new Set();
  if (pendingNavigation === null) return;
  pendingNavigation = null;
  notify();
}

export function getPendingNavigation() {
  return pendingNavigation;
}

/**
 * True selama ada navigasi antar-bagian yang belum selesai.
 *
 * Dipakai fallback rute untuk memilih tampil kosong; keputusan itu harus
 * diambil saat render, sedangkan klaim terjadi di efek.
 *
 * Sengaja TIDAK membedakan "belum diklaim" dari "sudah diklaim". Fallback akar
 * dan fallback segmen tujuan dipasang pada commit yang berbeda: fallback akar
 * mengklaim penanda lebih dulu, lalu beberapa milidetik kemudian fallback
 * segmen tujuan merender. Bila keadaan "sudah diklaim" dianggap bukan navigasi,
 * fallback kedua itu akan menampilkan spinner lama di bawah splash.
 */
export function isNavigationExpected(now = Date.now()) {
  if (pendingNavigation === null) return false;
  return now - pendingNavigation.mintedAt <= PENDING_TTL_MS;
}

/** True selama splash perlu menutup layar: ada navigasi yang sudah diklaim. */
export function isSplashPending(now = Date.now()) {
  if (pendingNavigation === null) return false;
  if (!pendingNavigation.claimed) return false;
  return now - pendingNavigation.mintedAt <= PENDING_TTL_MS;
}
