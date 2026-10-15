import assert from "node:assert/strict";
import test from "node:test";
import { PROKER_SHUFFLE_SEED, shuffleOnce } from "./proker-order.mjs";

/** Daftar acuan: 12 id berurutan, seperti urutan asli dari API. */
const items = Array.from({ length: 12 }, (_, index) => index + 1);

test("keeps every item exactly once", () => {
  const shuffled = shuffleOnce(items);
  assert.equal(shuffled.length, items.length);
  assert.deepEqual([...shuffled].sort((a, b) => a - b), items);
});

test("does not mutate the input list", () => {
  const original = [...items];
  shuffleOnce(items);
  assert.deepEqual(items, original);
});

test("stops following the API order", () => {
  const shuffled = shuffleOnce(items);
  assert.notDeepEqual(shuffled, items);
});

test("is deterministic across calls, so SSR and hydration agree", () => {
  assert.deepEqual(shuffleOnce(items), shuffleOnce(items));
  assert.deepEqual(shuffleOnce(items, PROKER_SHUFFLE_SEED), shuffleOnce(items));
});

test("produces a different order for a different seed", () => {
  assert.notDeepEqual(shuffleOnce(items, 1), shuffleOnce(items, 2));
});

test("handles empty and single-item lists without change", () => {
  assert.deepEqual(shuffleOnce([]), []);
  assert.deepEqual(shuffleOnce(["only"]), ["only"]);
});

test("spreads items rather than rotating or reversing them", () => {
  // Rotasi/reversal akan menaruh item pertama di posisi yang dapat diprediksi;
  // pemeriksaan ini memastikan hasilnya bukan sekadar pergeseran posisi.
  const shuffled = shuffleOnce(items);
  const rotation = items.map((_, start) => [
    ...items.slice(start),
    ...items.slice(0, start),
  ]);
  assert.equal(
    rotation.some((candidate) => candidate.join() === shuffled.join()),
    false,
  );
  assert.notDeepEqual(shuffled, [...items].reverse());
});
