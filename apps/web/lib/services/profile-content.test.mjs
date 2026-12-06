import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  makeBlankProfileContent,
  normalizeProfileDraft,
  prepareProfileContentForSave,
  validateProfileContent,
  applyPeriodToken,
  pickRecommendedPeriod,
} from './profile-content.mjs';

const fixture = JSON.parse(await readFile(new URL('../../content/profile-seed.json', import.meta.url), 'utf8'));

test('a new period starts empty and cannot publish another period narrative or photos', () => {
  const draft = makeBlankProfileContent();
  assert.equal(draft.vision, '');
  assert.deepEqual(draft.missions, []);
  assert.deepEqual(draft.highlights, []);
  assert.equal(draft.highlightPhotos.length, 6);
  assert.equal(draft.story.photos.length, 10);
  assert.deepEqual(draft.divisions, []);
  assert.ok(draft.story.photos.every(photo => photo.src === ''));
  assert.ok(validateProfileContent(draft).length > 0);
  draft.story.photos[0].src = 'one';
  assert.equal(draft.story.photos[1].src, '', 'blank slots must not share mutable objects');
});

test('curated migration content has all required sections and fixed photo slots', () => {
  const content = normalizeProfileDraft(fixture.content);
  assert.deepEqual(validateProfileContent(content), []);
  assert.equal(content.highlights.length, 8);
  assert.equal(content.highlightPhotos.length, 6);
  assert.equal(content.story.photos.length, 10);
  assert.equal(content.divisions.flatMap(division => division.images).length, 13);
  content.vision = 'Visi untuk periode baru';
  assert.notEqual(content.vision, fixture.content.vision);
  content.story.photos[0].alt = 'Ganti';
  assert.notEqual(content.story.photos[0].alt, fixture.content.story.photos[0].alt);
});

test('period labels substitute only for rendering, without modifying stored tokens', () => {
  assert.equal(applyPeriodToken('Periode {period}', '2026/2027'), 'Periode 2026/2027');
  assert.equal(fixture.content.hero.periodLabel, 'Periode {period}');
  assert.equal(applyPeriodToken('Judul tanpa token', '2025/2026'), 'Judul tanpa token');
});

test('empty profile points only to an older period with available profile content', () => {
  assert.equal(pickRecommendedPeriod(['2025/2026'], '2026/2027'), '2025/2026');
  assert.equal(pickRecommendedPeriod(['2026/2027'], '2025/2026'), null);
  assert.equal(pickRecommendedPeriod([], '2026/2027'), null);
  assert.equal(pickRecommendedPeriod(['2023/2024', '2025/2026', '2024/2025'], '2026/2027'), '2025/2026');
});

test('highlight photos allow 4 to 6 filled slots and strip blank optional slots before save', () => {
  const fourOnly = normalizeProfileDraft({
    ...fixture.content,
    highlightPhotos: fixture.content.highlightPhotos.slice(0, 4),
  });
  assert.equal(fourOnly.highlightPhotos.length, 6);
  assert.equal(fourOnly.highlightPhotos[4].src, '');
  assert.equal(fourOnly.highlightPhotos[5].src, '');
  assert.deepEqual(validateProfileContent(fourOnly), []);

  const payloadFour = prepareProfileContentForSave(fourOnly);
  assert.equal(payloadFour.highlightPhotos.length, 4);

  const fivePhotos = normalizeProfileDraft(fourOnly);
  fivePhotos.highlightPhotos[5] = { src: '/assets/images/hero.JPG', alt: 'Foto kelima' };
  assert.deepEqual(validateProfileContent(fivePhotos), []);
  const payloadFive = prepareProfileContentForSave(fivePhotos);
  assert.equal(payloadFive.highlightPhotos.length, 5);

  const threeOnly = normalizeProfileDraft({
    ...fixture.content,
    highlightPhotos: fixture.content.highlightPhotos.slice(0, 3),
  });
  assert.ok(
    validateProfileContent(threeOnly).some((message) =>
      message.includes('Minimal empat foto kegiatan unggulan pertama'),
    ),
  );
});
