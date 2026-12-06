import assert from 'node:assert/strict';
import { ApiError } from '../lib/api-error';
import {
  PROFILE_DEFAULTS,
  applyProfilePeriodLabels,
  collectProfileMediaPaths,
  isManagedProfilePath,
  isSeedSourcePath,
  profileMediaPrefix,
  profilePeriodFromInput,
  validateProfileContent,
  validateSeedProfileContent,
} from '../domain/profile-content';

/*
 * Validasi konten Profil: bentuk kontrak, batas ukuran, geometri halaman, dan
 * kepemilikan berkas media per periode.
 */
const SLUG = '2025-2026';
const PREFIX = profileMediaPrefix(SLUG);

const image = (name: string, alt = '') => ({ src: `${PREFIX}${name}.webp`, alt });

const baseContent = (): Record<string, any> => ({
  hero: {
    heading: PROFILE_DEFAULTS.hero.heading,
    accent: PROFILE_DEFAULTS.hero.accent,
    periodLabel: PROFILE_DEFAULTS.hero.periodLabel,
  },
  labels: { ...PROFILE_DEFAULTS.labels },
  mainImage: image('main', 'Foto utama'),
  vision: 'Menjadi komunitas penerima Beasiswa Bank Indonesia yang berdampak.',
  missions: ['Memperkuat solidaritas lintas komisariat.', 'Menjalankan program berdampak.'],
  highlights: [{ title: 'GenBI Mancing', summary: 'Together We Reel, Together We Heal' }],
  highlightPhotos: [image('h1'), image('h2'), image('h3'), image('h4')],
  quote: 'Energi Untuk Negeri.',
  divisions: [1, 2, 3, 4].map((index) => ({
    title: `Divisi ${index}`,
    images: [image(`d${index}-1`)],
  })),
  story: {
    title: PROFILE_DEFAULTS.storyTitle,
    paragraphs: ['Perjalanan kami dimulai dari kampus.'],
    photos: Array.from({ length: 10 }, (_, index) => image(`s${index + 1}`)),
  },
});

const expectInvalid = (value: unknown, pattern: RegExp, field?: string) => {
  assert.throws(
    () => validateProfileContent(value, SLUG),
    (error: unknown) => {
      const apiError = error as ApiError;
      assert.equal(apiError.code, 'VALIDATION_ERROR');
      assert.equal(apiError.status, 400);
      assert.match(apiError.message, pattern);
      return true;
    },
    `seharusnya ditolak: ${field ?? String(pattern)}`,
  );
};

// Konten lengkap diterima dan ternormalisasi.
const valid = validateProfileContent(baseContent(), SLUG);
assert.equal(valid.content.vision, baseContent().vision);
assert.equal(valid.content.missions.length, 2);
assert.equal(valid.content.highlightPhotos.length, 4);
assert.equal(valid.content.divisions.length, 4);
assert.equal(valid.content.story.photos.length, 10);
// 1 foto utama + 4 foto highlight + 4 slide divisi + 10 foto cerita.
assert.equal(valid.referencedPaths.length, 19);
assert.equal(new Set(valid.referencedPaths).size, 19);

// Kunci asing dibuang; konten tersimpan hanya berisi kunci kontrak.
const withExtras = validateProfileContent(
  { ...baseContent(), unexpected: 'buang', hero: { ...baseContent().hero, extra: 'x' } },
  SLUG,
);
assert.equal(Object.prototype.hasOwnProperty.call(withExtras.content, 'unexpected'), false);
assert.deepEqual(Object.keys(withExtras.content), [
  'hero',
  'labels',
  'mainImage',
  'vision',
  'missions',
  'highlights',
  'highlightPhotos',
  'quote',
  'divisions',
  'story',
]);

// Teks dirapikan (trim) dan token periode dibiarkan apa adanya saat disimpan.
const spaced = validateProfileContent(
  { ...baseContent(), vision: '  Visi dengan spasi.  ' },
  SLUG,
);
assert.equal(spaced.content.vision, 'Visi dengan spasi.');
assert.equal(spaced.content.hero.periodLabel, 'Periode {period}');

// Vision dan misi adalah konten per periode, bukan template bersama.
const otherMissions = validateProfileContent(
  { ...baseContent(), missions: ['Misi khusus periode ini.'] },
  SLUG,
);
assert.deepEqual(otherMissions.content.missions, ['Misi khusus periode ini.']);

// Misi: 1-10 item, tidak boleh kosong.
expectInvalid({ ...baseContent(), missions: [] }, /missions harus berisi 1-10 item/);
expectInvalid(
  { ...baseContent(), missions: Array.from({ length: 11 }, () => 'Misi.') },
  /missions harus berisi 1-10 item/,
);
expectInvalid({ ...baseContent(), missions: [''] }, /missions\[0\] tidak boleh kosong/);
expectInvalid({ ...baseContent(), missions: [123] }, /missions\[0\] harus berupa teks/);

// Foto kegiatan unggulan menerima 4-6 foto (4 kompatibel dengan data awal, 6 penuh).
assert.equal(
  validateProfileContent(
    { ...baseContent(), highlightPhotos: [image('h1'), image('h2'), image('h3'), image('h4'), image('h5')] },
    SLUG,
  ).content.highlightPhotos.length,
  5,
);
const sixPhotos = validateProfileContent(
  {
    ...baseContent(),
    highlightPhotos: [image('h1'), image('h2'), image('h3'), image('h4'), image('h5'), image('h6')],
  },
  SLUG,
);
assert.equal(sixPhotos.content.highlightPhotos.length, 6);
assert.equal(sixPhotos.referencedPaths.length, 21);
expectInvalid(
  { ...baseContent(), highlightPhotos: [image('h1'), image('h2'), image('h3')] },
  /highlightPhotos harus berisi 4-6 item/,
);
expectInvalid(
  {
    ...baseContent(),
    highlightPhotos: [
      image('h1'),
      image('h2'),
      image('h3'),
      image('h4'),
      image('h5'),
      image('h6'),
      image('h7'),
    ],
  },
  /highlightPhotos harus berisi 4-6 item/,
);
assert.equal(
  validateProfileContent({ ...baseContent(), divisions: baseContent().divisions.slice(0, 3) }, SLUG).content.divisions.length,
  3,
);
assert.deepEqual(validateProfileContent({ ...baseContent(), divisions: [] }, SLUG).content.divisions, []);
assert.deepEqual(validateProfileContent({ ...baseContent(), divisions: undefined }, SLUG).content.divisions, []);
expectInvalid(
  { ...baseContent(), divisions: [...baseContent().divisions, baseContent().divisions[0]] },
  /divisions harus berisi 0-4 item/,
);
expectInvalid(
  {
    ...baseContent(),
    story: { ...baseContent().story, photos: baseContent().story.photos.slice(0, 9) },
  },
  /story\.photos harus berisi tepat 10 item/,
);

// Divisi boleh punya beberapa slide, tetapi minimal satu.
const multiSlide = baseContent();
multiSlide.divisions[0].images = [image('d1-1'), image('d1-2'), image('d1-3')];
assert.equal(validateProfileContent(multiSlide, SLUG).content.divisions[0].images.length, 3);
const emptySlides = baseContent();
emptySlides.divisions[2].images = [];
expectInvalid(emptySlides, /divisions\[2\]\.images harus berisi 1-12 item/);

// Jumlah highlight mengikuti konten publik (5 saat ini) dan tidak dibatasi 4.
const fiveHighlights = baseContent();
fiveHighlights.highlights = Array.from({ length: 5 }, (_, index) => ({
  title: `Highlight ${index + 1}`,
  summary: 'Ringkasan.',
}));
assert.equal(validateProfileContent(fiveHighlights, SLUG).content.highlights.length, 5);
assert.doesNotThrow(() =>
  validateProfileContent(
    {
      ...baseContent(),
      highlights: Array.from({ length: 12 }, (_, index) => ({
        title: `Highlight ${index + 1}`,
        summary: 'Ringkasan.',
      })),
    },
    SLUG,
  ),
);
expectInvalid(
  {
    ...baseContent(),
    highlights: Array.from({ length: 13 }, (_, index) => ({
      title: `Highlight ${index + 1}`,
      summary: 'Ringkasan.',
    })),
  },
  /highlights harus berisi 1-12 item/,
);

// Teks wajib: kosong, tipe salah, dan melebihi batas ditolak.
expectInvalid({ ...baseContent(), vision: '' }, /vision tidak boleh kosong/);
expectInvalid({ ...baseContent(), vision: undefined }, /vision harus berupa teks/);
expectInvalid({ ...baseContent(), vision: 'x'.repeat(1001) }, /vision maksimal 1000 karakter/);
expectInvalid({ ...baseContent(), quote: '   ' }, /quote tidak boleh kosong/);
expectInvalid({ ...baseContent(), quote: 'x'.repeat(601) }, /quote maksimal 600 karakter/);
expectInvalid({ ...baseContent(), hero: { ...baseContent().hero, heading: '' } }, /hero\.heading tidak boleh kosong/);
expectInvalid(
  { ...baseContent(), labels: { ...baseContent().labels, structureDescription: 'x'.repeat(401) } },
  /labels\.structureDescription maksimal 400 karakter/,
);
expectInvalid({ ...baseContent(), labels: undefined }, /labels harus berupa objek/);
expectInvalid(
  { ...baseContent(), story: { ...baseContent().story, paragraphs: [] } },
  /story\.paragraphs harus berisi 1-12 item/,
);
expectInvalid(
  { ...baseContent(), story: { ...baseContent().story, paragraphs: ['x'.repeat(1501)] } },
  /story\.paragraphs\[0\] maksimal 1500 karakter/,
);
expectInvalid(
  { ...baseContent(), highlights: [{ title: '', summary: 'Ringkasan.' }] },
  /highlights\[0\]\.title tidak boleh kosong/,
);

// Alt foto opsional, dibatasi 300 karakter.
assert.equal(validateProfileContent({ ...baseContent(), quote: 'Kutipan.' }, SLUG).content.mainImage.alt, 'Foto utama');
assert.equal(
  validateProfileContent(
    { ...baseContent(), mainImage: { src: `${PREFIX}main.webp` } },
    SLUG,
  ).content.mainImage.alt,
  '',
);
expectInvalid(
  { ...baseContent(), mainImage: { src: `${PREFIX}main.webp`, alt: 'x'.repeat(301) } },
  /mainImage\.alt maksimal 300 karakter/,
);
expectInvalid({ ...baseContent(), mainImage: 'bukan objek' }, /mainImage harus berupa objek/);

// Keamanan path: hanya media milik periode ini yang diterima.
expectInvalid(
  { ...baseContent(), mainImage: { src: '/uploads/profil/2026-2027/main.webp', alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: `${PREFIX}../2026-2027/main.webp`, alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: 'https://contoh.test/foto.webp', alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: '//contoh.test/foto.webp', alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: 'javascript:alert(1)', alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: `${PREFIX}nested/main.webp`, alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: `${PREFIX}main.png`, alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);
expectInvalid(
  { ...baseContent(), mainImage: { src: '/uploads/proker/upnvjt/foto1.webp', alt: '' } },
  /mainImage harus memakai berkas media periode ini/,
);

// Path terkelola: tepat satu berkas WebP, tanpa turun ke periode lain.
assert.equal(isManagedProfilePath(`${PREFIX}abc-123.webp`, SLUG), true);
assert.equal(isManagedProfilePath(`${PREFIX}nama dengan spasi.webp`, SLUG), false);
assert.equal(isManagedProfilePath(`/uploads/profil/2026-2027/abc.webp`, SLUG), false);
assert.equal(isManagedProfilePath(`/uploads/profil/${SLUG}/abc.webp`, '2026-2027'), false);
assert.equal(isManagedProfilePath(`/uploads/profil/${SLUG}/abc.mp4`, SLUG), false);
assert.equal(isManagedProfilePath(undefined, SLUG), false);

// Konten maksimum yang masih lolos batas per bidang tetap di bawah pagar
// ukuran dokumen, jadi pagar itu hanya jaring pengaman terakhir.
const maxedOut = baseContent();
maxedOut.missions = Array.from({ length: 10 }, () => 'x'.repeat(400));
maxedOut.highlights = Array.from({ length: 12 }, (_, index) => ({
  title: `Highlight ${index + 1}`,
  summary: 'x'.repeat(1200),
}));
maxedOut.story.paragraphs = Array.from({ length: 12 }, () => 'x'.repeat(1500));
const maxedBytes = Buffer.byteLength(JSON.stringify(maxedOut), 'utf8');
assert.ok(maxedBytes < 200_000, `konten maksimum ${maxedBytes} byte harus di bawah pagar`);
assert.doesNotThrow(() => validateProfileContent(maxedOut, SLUG));
const oversized = baseContent();
oversized.mainImage.src = `${PREFIX}${'x'.repeat(200_000)}.webp`;
expectInvalid(oversized, /Konten profil melebihi 200000 byte/);

// Fixture seed: path aset lokal repo boleh, media periode lain tidak.
const seedContent = baseContent();
seedContent.mainImage = { src: '/assets/images/pilar-frontliners.webp', alt: 'Foto utama' };
seedContent.story.photos = Array.from({ length: 10 }, () => ({
  src: '/assets/images/raker.jpg',
  alt: 'Dokumentasi',
}));
const seeded = validateSeedProfileContent(seedContent, SLUG);
assert.equal(seeded.referencedPaths.length, 1 + 4 + 4 + 1);
assert.equal(seeded.content.mainImage.src, '/assets/images/pilar-frontliners.webp');
assert.throws(
  () => validateProfileContent(seedContent, SLUG),
  (error: unknown) => (error as ApiError).code === 'VALIDATION_ERROR',
);
const foreignSeed = baseContent();
foreignSeed.mainImage = { src: '/uploads/profil/2026-2027/main.webp', alt: '' };
expectInvalid(foreignSeed, /mainImage harus memakai berkas media periode ini/);
assert.equal(isSeedSourcePath('/assets/images/hero.JPG'), true);
assert.equal(isSeedSourcePath('/uploads/proker/upnvjt/foto1.webp'), true);
assert.equal(isSeedSourcePath(`/uploads/profil/${SLUG}/abc.webp`), false);
assert.equal(isSeedSourcePath('assets/images/hero.JPG'), false);
assert.equal(isSeedSourcePath('/assets/../rahasia.webp'), false);

// Pure syntax parsing; application boundary verifies database registration.
assert.deepEqual(profilePeriodFromInput('2025/2026'), { slug: '2025-2026', label: '2025/2026' });
assert.deepEqual(profilePeriodFromInput('2026-2027'), { slug: '2026-2027', label: '2026/2027' });
assert.deepEqual(profilePeriodFromInput(' 2025-2026 '), { slug: '2025-2026', label: '2025/2026' });
assert.deepEqual(profilePeriodFromInput('2033/2034'), { slug: '2033-2034', label: '2033/2034' });
assert.equal(profilePeriodFromInput('2034/2033'), null);
assert.equal(profilePeriodFromInput(2025), null);

// Token {period} diganti label saat dibaca, di dua tempat saja.
const labelled = applyProfilePeriodLabels(valid.content, '2025/2026');
assert.equal(labelled.hero.periodLabel, 'Periode 2025/2026');
assert.equal(
  labelled.labels.structureDescription,
  'Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode 2025/2026.',
);
assert.equal(labelled.vision, valid.content.vision);
assert.equal(applyProfilePeriodLabels(valid.content, '2026/2027').hero.periodLabel, 'Periode 2026/2027');
// Konten yang sudah berlabel tidak berubah lagi.
assert.equal(applyProfilePeriodLabels(labelled, '2026/2027').hero.periodLabel, 'Periode 2025/2026');

// Kumpulan path urut tanpa duplikat, dipakai untuk kepemilikan berkas.
assert.deepEqual(collectProfileMediaPaths(valid.content), valid.referencedPaths);
assert.equal(collectProfileMediaPaths(valid.content)[0], `${PREFIX}main.webp`);

console.log('All profile-content assertions passed successfully!');
