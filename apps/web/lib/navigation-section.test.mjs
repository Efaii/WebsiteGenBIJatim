import assert from "node:assert/strict";
import test from "node:test";

import {
  cancelPendingRelease,
  claimPendingNavigation,
  clearPendingNavigation,
  firstSegment,
  getPendingNavigation,
  isAdminPath,
  isCrossSectionNavigation,
  isNavigationExpected,
  isSplashPending,
  markPendingNavigation,
  normalizePath,
  releasePendingNavigation,
  schedulePendingRelease,
  subscribePendingNavigation,
} from "./navigation-section.mjs";

/** Beri kesempatan pelepasan tertunda (setTimeout 0) untuk berjalan. */
function flushTimers() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test("normalizePath drops query and hash", () => {
  assert.equal(normalizePath("/news?page=2"), "/news");
  assert.equal(normalizePath("/news#daftar"), "/news");
  assert.equal(normalizePath("/news?page=2#daftar"), "/news");
  assert.equal(normalizePath(""), "/");
  assert.equal(normalizePath(undefined), "/");
});

test("firstSegment treats the home page as its own empty section", () => {
  assert.equal(firstSegment("/"), "");
  assert.equal(firstSegment("/profil"), "profil");
  assert.equal(firstSegment("/profil/2024-2025"), "profil");
  assert.equal(firstSegment("/news/tiga-berita"), "news");
  assert.equal(firstSegment("/commissariat/unesa"), "commissariat");
});

test("admin area is detected for the root and its descendants", () => {
  assert.equal(isAdminPath("/admin"), true);
  assert.equal(isAdminPath("/admin/login"), true);
  assert.equal(isAdminPath("/administrasi"), false);
  assert.equal(isAdminPath("/news"), false);
});

test("cross-section navigation is detected between different sections", () => {
  assert.equal(isCrossSectionNavigation("/", "/profil"), true);
  assert.equal(isCrossSectionNavigation("/profil", "/commissariat"), true);
  assert.equal(isCrossSectionNavigation("/news", "/awardee"), true);
  assert.equal(isCrossSectionNavigation("/news/tiga-berita", "/profil"), true);
  assert.equal(isCrossSectionNavigation("/program/12", "/commissariat"), true);
  assert.equal(isCrossSectionNavigation("/", "/news"), true);
});

test("navigation inside one section never counts as cross-section", () => {
  assert.equal(isCrossSectionNavigation("/commissariat", "/commissariat/unesa"), false);
  assert.equal(isCrossSectionNavigation("/profil", "/profil/2024-2025"), false);
  assert.equal(isCrossSectionNavigation("/news", "/news/tiga-berita"), false);
  assert.equal(isCrossSectionNavigation("/news", "/news?page=2"), false);
  assert.equal(isCrossSectionNavigation("/profil", "/profil/"), false);
  assert.equal(isCrossSectionNavigation("/news", "/news"), false);
  assert.equal(isCrossSectionNavigation("/", "/"), false);
});

test("admin navigation never triggers the splash", () => {
  assert.equal(isCrossSectionNavigation("/admin", "/news"), false);
  assert.equal(isCrossSectionNavigation("/news", "/admin"), false);
  assert.equal(isCrossSectionNavigation("/admin/login", "/admin"), false);
});

test("a marked navigation counts as expected before and after a fallback claims it", () => {
  clearPendingNavigation();

  assert.equal(isNavigationExpected(), false);
  assert.equal(isSplashPending(), false);
  assert.equal(claimPendingNavigation(), null);

  markPendingNavigation("/news", "/profil");
  assert.equal(isNavigationExpected(), true);
  assert.equal(isSplashPending(), false);

  /*
   * Fallback akar mengklaim lebih dulu, fallback segmen tujuan baru merender
   * beberapa milidetik kemudian. Keduanya harus melihat navigasi yang sama,
   * jadi "sudah diklaim" tidak boleh mematikan `isNavigationExpected`.
   */
  const token = claimPendingNavigation();
  assert.notEqual(token, null);
  assert.equal(isNavigationExpected(), true);
  assert.equal(isSplashPending(), true);

  releasePendingNavigation(token);
  assert.equal(isSplashPending(), false);
  assert.equal(isNavigationExpected(), false);
  assert.equal(getPendingNavigation(), null);
});

test("nested route fallbacks share one navigation until the last one releases", () => {
  clearPendingNavigation();
  markPendingNavigation("/", "/profil");

  const rootFallback = claimPendingNavigation();
  const segmentFallback = claimPendingNavigation();
  assert.notEqual(rootFallback, null);
  assert.notEqual(segmentFallback, null);

  /* Masih ada satu fallback yang memegang penanda, jadi navigasi belum selesai. */
  releasePendingNavigation(rootFallback);
  assert.equal(isSplashPending(), true);

  releasePendingNavigation(segmentFallback);
  assert.equal(isSplashPending(), false);
});

test("an abandoned click stops counting as a fallback before the next navigation", () => {
  clearPendingNavigation();
  markPendingNavigation("/news", "/profil", 1_000);

  /* Batas umur masih dihitung sebagai navigasi yang sah. */
  assert.equal(isNavigationExpected(1_100), true);
  assert.equal(isNavigationExpected(1_000 + 2_000), true);
  assert.equal(isNavigationExpected(1_000 + 2_001), false);

  /* Penanda yang telanjur tua dibuang saat diklaim, bukan diwarisi. */
  assert.equal(claimPendingNavigation(1_000 + 2_001), null);
  assert.equal(getPendingNavigation(), null);
});

test("releasing without a claim leaves the pending marker intact", () => {
  clearPendingNavigation();
  markPendingNavigation("/news", "/profil");

  /* Tidak ada token yang dipegang, jadi pelepasan ini tidak boleh berpengaruh. */
  releasePendingNavigation(99);
  assert.equal(isNavigationExpected(), true);
  assert.equal(isSplashPending(), false);

  clearPendingNavigation();
});

test("subscribers hear about mark, the first claim and clear", () => {
  clearPendingNavigation();

  const events = [];
  const unsubscribe = subscribePendingNavigation(() => events.push("change"));

  markPendingNavigation("/news", "/profil");
  claimPendingNavigation();
  claimPendingNavigation();
  clearPendingNavigation();
  unsubscribe();
  markPendingNavigation("/news", "/profil");
  clearPendingNavigation();

  /*
   * mark, klaim pertama, lalu clear. Klaim kedua (pemegang bertambah) sengaja
   * tidak memberi kabar karena status splash tidak berubah.
   */
  assert.deepEqual(events, ["change", "change", "change"]);
});

test("a cancelled deferred release keeps the splash pending across a remount", async () => {
  clearPendingNavigation();
  markPendingNavigation("/", "/profil");

  const token = claimPendingNavigation();
  assert.notEqual(token, null);

  /*
   * Bentuk mode ketat React: pasang, lepas, pasang lagi pada instance yang
   * sama. Pelepasan pertama hanya dijadwalkan, lalu dibatalkan pemasangan
   * kedua — splash harus tetap hidup.
   */
  schedulePendingRelease(token);
  cancelPendingRelease(token);

  await flushTimers();

  assert.equal(isSplashPending(), true);

  releasePendingNavigation(token);
  assert.equal(isSplashPending(), false);
});

test("a deferred release still closes the splash when it is allowed to run", async () => {
  clearPendingNavigation();
  markPendingNavigation("/news", "/awardee");

  const token = claimPendingNavigation();
  assert.notEqual(token, null);

  schedulePendingRelease(token);

  /* Sebelum giliran berikutnya, navigasi masih dianggap berjalan. */
  assert.equal(isSplashPending(), true);

  await flushTimers();

  assert.equal(isSplashPending(), false);
  assert.equal(getPendingNavigation(), null);
});

test("deferred releases are tracked per fallback token", async () => {
  clearPendingNavigation();
  markPendingNavigation("/", "/news");

  const rootFallback = claimPendingNavigation();
  const segmentFallback = claimPendingNavigation();

  /* Fallback akar dilepas lebih dulu; fallback segmen tujuan masih memegang. */
  schedulePendingRelease(rootFallback);
  await flushTimers();
  assert.equal(isSplashPending(), true);

  /* Fallback terakhir baru menutup splash. */
  schedulePendingRelease(segmentFallback);
  await flushTimers();
  assert.equal(isSplashPending(), false);
});
