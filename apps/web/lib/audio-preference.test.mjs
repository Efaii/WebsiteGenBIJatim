import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_VOLUME,
  MAX_VOLUME,
  STORAGE_KEY,
  clampVolume,
  isAudioAllowedOnPath,
  isMuted,
  readPreference,
  volumeToPercent,
  writePreference,
} from "./audio-preference.mjs";

const fakeStorage = (initial) => {
  const store = new Map(Object.entries(initial ?? {}));
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    dump: () => Object.fromEntries(store),
  };
};

test("default 25% dan tidak berbunyi sebelum disentuh", () => {
  const pref = readPreference(fakeStorage());
  assert.equal(pref.volume, DEFAULT_VOLUME);
  assert.equal(pref.muted, true);
  assert.equal(pref.touched, false);
});

test("musik latar tidak pernah berbunyi di area admin", () => {
  assert.equal(isAudioAllowedOnPath("/admin"), false);
  assert.equal(isAudioAllowedOnPath("/admin/proker"), false);
  assert.equal(isAudioAllowedOnPath("/"), true);
  assert.equal(isAudioAllowedOnPath("/administrator"), true);
  assert.equal(isAudioAllowedOnPath(undefined), false);
});

test("volume di luar batas dijepit, bukan dibiarkan merusak pemutaran", () => {
  assert.equal(clampVolume(5), MAX_VOLUME);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume("0.5"), DEFAULT_VOLUME);
  assert.equal(clampVolume(Number.NaN), DEFAULT_VOLUME);
});

test("persentase dibulatkan dan nol berarti senyap", () => {
  assert.equal(volumeToPercent(0.25), 25);
  assert.equal(volumeToPercent(1), 100);
  assert.equal(volumeToPercent(0.004), 0);
  assert.equal(isMuted(0), true);
  assert.equal(isMuted(0.25), false);
});

test("preferensi tersimpan dibaca kembali apa adanya", () => {
  const storage = fakeStorage();
  writePreference(storage, { volume: 0.4, muted: false, touched: true });
  const pref = readPreference(storage);
  assert.equal(pref.volume, 0.4);
  assert.equal(pref.muted, false);
  assert.equal(pref.touched, true);
  assert.ok(storage.dump()[STORAGE_KEY]);
});

test("data rusak tidak membuat audio gagal berbunyi", () => {
  for (const broken of ["{bukan json", "null", "[]", '"teks"']) {
    const pref = readPreference(fakeStorage({ [STORAGE_KEY]: broken }));
    assert.equal(pref.volume, DEFAULT_VOLUME);
    assert.equal(pref.touched, false);
  }
});

test("localStorage yang melempar tidak menjatuhkan komponen", () => {
  const throwing = {
    getItem: () => {
      throw new Error("mode privat");
    },
    setItem: () => {
      throw new Error("kuota penuh");
    },
  };
  assert.equal(readPreference(throwing).volume, DEFAULT_VOLUME);
  assert.doesNotThrow(() =>
    writePreference(throwing, { volume: 0.5, muted: false, touched: true }),
  );
});
