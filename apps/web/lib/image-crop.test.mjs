import test from "node:test";
import assert from "node:assert/strict";
import {
  CROP_MAX_ZOOM,
  CROP_MIN_ZOOM,
  clampCropTransform,
  computeOutputDimensions,
  computeSourceCropRect,
  coverScale,
  formatAspectLabel,
  getProfileHighlightAspect,
} from "./image-crop.mjs";

test("coverScale always fills the entire crop frame without leaving blank margins", () => {
  // Landscape 1600x900 into square 300x300: height is limiting, scale = 300/900 = 1/3
  const scale = coverScale(1600, 900, 300, 300);
  assert.ok(Math.abs(scale - 1 / 3) < 1e-9);
  assert.ok(1600 * scale >= 300);
  assert.ok(900 * scale >= 300);
});

test("clampCropTransform prevents dragging image edges inside the frame", () => {
  const clamped = clampCropTransform({
    naturalWidth: 1600,
    naturalHeight: 900,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 1,
    offsetX: 9999,
    offsetY: -9999,
  });
  // Rendered width = 533.33, maxX = (533.33 - 300)/2 = 116.67; renderedHeight = 300, maxY = 0
  assert.equal(clamped.zoom, CROP_MIN_ZOOM);
  assert.ok(Math.abs(clamped.offsetX - clamped.maxX) < 1e-6);
  assert.equal(clamped.offsetY, 0);

  const overZoom = clampCropTransform({
    naturalWidth: 1000,
    naturalHeight: 1000,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 9,
    offsetX: 0,
    offsetY: 0,
  });
  assert.equal(overZoom.zoom, CROP_MAX_ZOOM);
});

test("computeSourceCropRect maps centered and panned crop frames accurately to source pixels", () => {
  const centered = computeSourceCropRect({
    naturalWidth: 1600,
    naturalHeight: 900,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
  });
  assert.ok(Math.abs(centered.sx - 350) < 1e-6);
  assert.ok(Math.abs(centered.sy - 0) < 1e-6);
  assert.ok(Math.abs(centered.sw - 900) < 1e-6);
  assert.ok(Math.abs(centered.sh - 900) < 1e-6);

  // Panning image to the right (+offsetX) reveals the left edge of the source (sx -> 0).
  const pannedRight = computeSourceCropRect({
    naturalWidth: 1600,
    naturalHeight: 900,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 1,
    offsetX: 500,
    offsetY: 0,
  });
  assert.ok(Math.abs(pannedRight.sx - 0) < 1e-6);
  assert.ok(Math.abs(pannedRight.sw - 900) < 1e-6);

  // Zoom 2x halves the sampled source region.
  const zoomed = computeSourceCropRect({
    naturalWidth: 1600,
    naturalHeight: 900,
    frameWidth: 300,
    frameHeight: 300,
    zoom: 2,
    offsetX: 0,
    offsetY: 0,
  });
  assert.ok(Math.abs(zoomed.sw - 450) < 1e-6);
  assert.ok(Math.abs(zoomed.sh - 450) < 1e-6);
});

test("computeOutputDimensions respects target aspect ratio and maxLongSide", () => {
  assert.deepEqual(computeOutputDimensions(16 / 9, 2400, 1350, 1920), {
    width: 1920,
    height: 1080,
  });
  assert.deepEqual(computeOutputDimensions(0.8, 1200, 1500, 1600), {
    width: 1200,
    height: 1500,
  });
});

test("aspect ratio helpers switch highlight geometry cleanly between 4 and 6 photos", () => {
  assert.equal(getProfileHighlightAspect(0, 4), 1.18);
  assert.equal(getProfileHighlightAspect(0, 6), 1.38);
  assert.equal(getProfileHighlightAspect(5, 6), 0.8);
  assert.equal(formatAspectLabel(16 / 9), "Lanskap lebar");
  assert.equal(formatAspectLabel(1.25), "Lanskap");
  assert.equal(formatAspectLabel(1), "Kotak");
  assert.equal(formatAspectLabel(0.76), "Potret");
});
