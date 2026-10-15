import assert from 'node:assert/strict';
import { ApiError } from '../lib/api-error';
import { PROFILE_DEFAULTS, profileMediaPrefix } from '../domain/profile-content';
import {
  ProfileAssetRecord,
  ProfileServiceDeps,
  ProfileStore,
  listProfilePeriods,
  planProfileSave,
  readProfileContent,
  saveProfileContent,
} from '../services/profile-content.service';

/*
 * Simpan/baca konten Profil: status media, urutan penghapusan, isolasi
 * periode, dan tidak adanya penyimpanan sebagian. Database dan berkas diganti
 * fake, sehingga aturannya dapat diuji tanpa MySQL.
 */
const SLUG = '2025-2026';
const OTHER_SLUG = '2026-2027';
const PREFIX = profileMediaPrefix(SLUG);
const OTHER_PREFIX = profileMediaPrefix(OTHER_SLUG);

const managed = (name: string, alt = '') => ({ src: `${PREFIX}${name}.webp`, alt });

const contentFor = (sources: string[]) =>
  ({
    hero: { ...PROFILE_DEFAULTS.hero },
    labels: { ...PROFILE_DEFAULTS.labels },
    mainImage: { src: sources[0], alt: 'Foto utama' },
    vision: 'Visi periode ini.',
    missions: ['Misi periode ini.', 'Misi kedua.'],
    highlights: [{ title: 'GenBI Mancing', summary: 'Together We Reel, Together We Heal' }],
    highlightPhotos: sources.slice(1, 5).map((src) => ({ src, alt: '' })),
    quote: 'Energi Untuk Negeri.',
    divisions: [0, 1, 2, 3].map((index) => ({
      title: `Divisi ${index + 1}`,
      images: [{ src: sources[5 + index], alt: '' }],
    })),
    story: {
      title: PROFILE_DEFAULTS.storyTitle,
      paragraphs: ['Perjalanan kami.'],
      photos: sources.slice(9, 19).map((src) => ({ src, alt: '' })),
    },
  }) as Record<string, unknown>;

/** Konten valid dengan 19 berkas: 1 utama, 4 highlight, 4 divisi, 10 cerita. */
const fullContent = () => {
  const numbers = Array.from({ length: 19 }, (_, index) => index);
  return contentFor(numbers.map((index) => `${PREFIX}foto-${index}.webp`));
};

type Fake = {
  deps: ProfileServiceDeps;
  log: string[];
  assets: ProfileAssetRecord[];
  stored: Map<string, unknown>;
  failSave: { value: boolean };
};

const createFake = (options: {
  assets?: ProfileAssetRecord[];
  contents?: Record<string, unknown>;
} = {}): Fake => {
  const log: string[] = [];
  const assets: ProfileAssetRecord[] = (options.assets ?? []).map((asset) => ({ ...asset }));
  const stored = new Map<string, unknown>(Object.entries(options.contents ?? {}));
  const failSave = { value: false };

  const store: ProfileStore = {
    async listAssets(periodSlug) {
      return assets.filter((asset) => asset.periodSlug === periodSlug).map((asset) => ({ ...asset }));
    },
    async createAsset(asset) {
      assets.push({
        path: asset.path,
        periodSlug: asset.periodSlug,
        status: asset.status,
        alt: asset.alt,
      });
    },
    async readContent(periodSlug) {
      return stored.has(periodSlug) ? stored.get(periodSlug) : null;
    },
    async saveContent(periodSlug, content, referencedPaths) {
      if (failSave.value) throw new Error('database sedang tidak tersedia');
      log.push(`save:${periodSlug}`);
      stored.set(periodSlug, content);
      for (const asset of assets) {
        if (asset.periodSlug === periodSlug && referencedPaths.includes(asset.path)) {
          asset.status = 'LIVE';
        }
      }
    },
    async deleteAssets(paths) {
      log.push(`deleteRows:${[...paths].sort().join('|')}`);
      for (const path of paths) {
        const index = assets.findIndex((asset) => asset.path === path);
        if (index >= 0) assets.splice(index, 1);
      }
    },
    async listPeriodSlugsWithContent() {
      return [...stored.keys()];
    },
    async listRegisteredPeriodLabels() {
      return ['2025/2026', '2026/2027'];
    },
  };

  const files = {
    async convert() {
      return { data: Buffer.from('webp'), width: 10, height: 5 };
    },
    async write(_buffer: Buffer, periodSlug: string, filename: string) {
      return `/uploads/profil/${periodSlug}/${filename}`;
    },
    async remove(path: string) {
      log.push(`unlink:${path}`);
    },
  };

  return { deps: { store, files }, log, assets, stored, failSave };
};

const asset = (
  path: string,
  status: ProfileAssetRecord['status'] = 'STAGED',
  periodSlug = SLUG,
): ProfileAssetRecord => ({ path, periodSlug, status, alt: '' });

/** Rencana 19 sumber untuk satu periode, semuanya berstatus STAGED. */
const stagedSet = (periodSlug = SLUG, prefix = PREFIX) =>
  Array.from({ length: 19 }, (_, index) => asset(`${prefix}foto-${index}.webp`, 'STAGED', periodSlug));

const expectApiError = (error: unknown, code: string, status: number, pattern: RegExp) => {
  const apiError = error as ApiError;
  assert.equal(apiError.code, code);
  assert.equal(apiError.status, status);
  assert.match(apiError.message, pattern);
  return true;
};

const main = async () => {
  // --- Penyimpanan pertama: unggahan yang di-stage dipromosikan, tanpa hapus.
  {
    const fake = createFake({ assets: stagedSet() });
    const before = await readProfileContent(SLUG, fake.deps);
    assert.deepEqual(before, { period: '2025/2026', content: null });

    const plan = planProfileSave(SLUG, fullContent(), fake.assets);
    assert.equal(plan.promotedPaths.length, 19);
    assert.deepEqual(plan.orphanStagedPaths, []);
    assert.deepEqual(plan.orphanLivePaths, []);

    const saved = await saveProfileContent(SLUG, fullContent(), fake.deps);
    assert.equal(saved.period, '2025/2026');
    assert.equal(saved.content.hero.periodLabel, 'Periode {period}');
    assert.equal(
      saved.content.labels.structureDescription,
      'Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode {period}.',
    );
    assert.equal(saved.content.missions.length, 2);
    assert.deepEqual(fake.log, [`save:${SLUG}`]);
    assert.ok(fake.assets.every((item) => item.status === 'LIVE'));

    // GET dan respons Simpan tetap bertoken; renderer publik mengganti labelnya.
    const raw = fake.stored.get(SLUG) as { hero: { periodLabel: string } };
    assert.equal(raw.hero.periodLabel, 'Periode {period}');

    const read = await readProfileContent(SLUG, fake.deps);
    assert.equal(read.period, '2025/2026');
    assert.equal(read.content?.hero.periodLabel, 'Periode {period}');
    assert.equal(read.content?.story.photos.length, 10);
  }

  // --- Penggantian mempertahankan foto lama yang masih dapat dirujuk draft lain.
  {
    const livePath = `${PREFIX}foto-0.webp`;
    const staged = stagedSet().slice(1).concat(asset(`${PREFIX}baru.webp`, 'STAGED'));
    const fake = createFake({ assets: [asset(livePath, 'LIVE'), ...staged] });
    const content = fullContent();
    content.mainImage = { src: `${PREFIX}baru.webp`, alt: 'Foto utama' };

    await saveProfileContent(SLUG, content, fake.deps);
    assert.deepEqual(fake.log, [`save:${SLUG}`]);
    assert.equal(fake.assets.some((item) => item.path === livePath), true);
  }

  // --- Penyimpanan gagal: tidak ada berkas live yang dihapus.
  {
    const livePath = `${PREFIX}foto-0.webp`;
    const fake = createFake({ assets: [asset(livePath, 'LIVE'), ...stagedSet().slice(1)] });
    fake.failSave.value = true;
    await assert.rejects(
      () => saveProfileContent(SLUG, fullContent(), fake.deps),
      /database sedang tidak tersedia/,
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.stored.has(SLUG), false);
    assert.equal(
      fake.assets.some((item) => item.path === livePath),
      true,
    );
  }

  // --- Berkas asing: path valid tetapi bukan unggahan periode ini.
  {
    const fake = createFake({ assets: stagedSet().slice(0, 18) });
    await assert.rejects(
      () => saveProfileContent(SLUG, fullContent(), fake.deps),
      (error: unknown) =>
        expectApiError(error, 'VALIDATION_ERROR', 400, /belum diunggah untuk periode ini/),
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.stored.has(SLUG), false);
  }

  // --- Berkas milik periode lain tidak bisa dipakai silang.
  {
    const foreign = stagedSet(OTHER_SLUG, OTHER_PREFIX);
    const fake = createFake({ assets: foreign });
    await assert.rejects(
      () => saveProfileContent(SLUG, fullContent(), fake.deps),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /belum diunggah/),
    );

    // Baris milik periode lain dengan path periode ini tetap ditolak planner.
    assert.throws(
      () => planProfileSave(SLUG, fullContent(), [asset(`${PREFIX}foto-0.webp`, 'STAGED', OTHER_SLUG)]),
      (error: unknown) =>
        expectApiError(error, 'VALIDATION_ERROR', 400, /milik periode 2026-2027, bukan 2025-2026/),
    );
    assert.deepEqual(fake.log, []);
  }

  // --- Unggahan editor lain dipertahankan; dua draft dapat disimpan bergantian.
  {
    const fake = createFake({
      assets: stagedSet().concat(asset(`${PREFIX}tidak-dipakai.webp`, 'STAGED')),
    });
    await saveProfileContent(SLUG, fullContent(), fake.deps);
    assert.deepEqual(fake.log, [`save:${SLUG}`]);
    assert.equal(fake.assets.some((item) => item.path === `${PREFIX}tidak-dipakai.webp`), true);
    // Editor B dapat tetap menyimpan fotonya setelah editor A menyimpan.
    const secondDraft = fullContent();
    secondDraft.mainImage = { src: `${PREFIX}tidak-dipakai.webp`, alt: 'Draft B' };
    await saveProfileContent(SLUG, secondDraft, fake.deps);
    assert.equal(fake.assets.find(item => item.path === `${PREFIX}tidak-dipakai.webp`)?.status, 'LIVE');
    // Draft lain yang masih menggunakan foto versi awal juga tetap sah.
    await saveProfileContent(SLUG, fullContent(), fake.deps);
    assert.equal(fake.log.some(entry => entry.startsWith('unlink:')), false);
  }

  // --- Berkas live yang masih dipakai tetap tinggal.
  {
    const livePath = `${PREFIX}foto-0.webp`;
    const fake = createFake({
      assets: [asset(livePath, 'LIVE'), ...stagedSet().slice(1)],
    });
    await saveProfileContent(SLUG, fullContent(), fake.deps);
    assert.deepEqual(fake.log, [`save:${SLUG}`]);
    assert.equal(
      fake.assets.find((item) => item.path === livePath)?.status,
      'LIVE',
    );
  }

  // --- Isolasi periode: menyimpan satu periode tidak menyentuh periode lain.
  {
    const otherContent = contentFor(
      Array.from({ length: 19 }, (_, index) => `${OTHER_PREFIX}foto-${index}.webp`),
    );
    const fake = createFake({
      assets: stagedSet().concat(stagedSet(OTHER_SLUG, OTHER_PREFIX)),
      contents: { [SLUG]: fullContent() },
    });
    const before = fake.stored.get(SLUG);

    await saveProfileContent(OTHER_SLUG, otherContent, fake.deps);
    assert.deepEqual(fake.log, [`save:${OTHER_SLUG}`]);
    assert.equal(fake.stored.get(SLUG), before);
    assert.equal(
      fake.assets.filter((item) => item.periodSlug === SLUG).every((item) => item.status === 'LIVE'),
      false,
    );
    assert.equal(
      fake.assets.filter((item) => item.periodSlug === OTHER_SLUG).every((item) => item.status === 'LIVE'),
      true,
    );

    const read = await readProfileContent(OTHER_SLUG, fake.deps);
    assert.equal(read.period, '2026/2027');
    assert.equal(read.content?.hero.periodLabel, 'Periode {period}');
  }

  // --- Periode terbaru: yang punya konten, bukan sekadar terdaftar.
  {
    const empty = createFake();
    assert.deepEqual(await listProfilePeriods(empty.deps), {
      periods: ['2026/2027', '2025/2026'],
      availablePeriods: [],
      latestPeriod: null,
    });

    const first = createFake({ contents: { [SLUG]: fullContent() } });
    assert.deepEqual(await listProfilePeriods(first.deps), {
      periods: ['2026/2027', '2025/2026'],
      availablePeriods: ['2025/2026'],
      latestPeriod: '2025/2026',
    });

    const both = createFake({ contents: { [SLUG]: fullContent(), [OTHER_SLUG]: fullContent() } });
    assert.equal((await listProfilePeriods(both.deps)).latestPeriod, '2026/2027');

    const stray = createFake({ contents: { '2019-2020': fullContent() } });
    assert.equal((await listProfilePeriods(stray.deps)).latestPeriod, null);
  }

  // --- Future registration is independent of membership/program readiness.
  {
    const fake = createFake({ contents: { [SLUG]: fullContent() } });
    fake.deps.store.listRegisteredPeriodLabels = async () => ['2033/2034', '2025/2026'];
    assert.deepEqual(await listProfilePeriods(fake.deps), {
      periods: ['2033/2034', '2025/2026'],
      availablePeriods: ['2025/2026'], latestPeriod: '2025/2026',
    });
    assert.deepEqual(await readProfileContent('2033-2034', fake.deps), {
      period: '2033/2034', content: null,
    });
    await assert.rejects(() => readProfileContent('2034-2035', fake.deps),
      (error: unknown) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/));
    // Legacy content-only registration remains readable without a Komisariat Period.
    fake.deps.store.listRegisteredPeriodLabels = async () => ['2025/2026'];
    assert.equal((await readProfileContent(SLUG, fake.deps)).period, '2025/2026');
  }

  // --- Periode di luar daftar publik: 404 sebelum menyentuh penyimpanan.
  {
    const fake = createFake({ assets: stagedSet() });
    await assert.rejects(
      () => readProfileContent('2019-2020', fake.deps),
      (error: unknown) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/),
    );
    await assert.rejects(
      () => saveProfileContent('2019-2020', fullContent(), fake.deps),
      (error: unknown) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/),
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.stored.size, 0);
  }

  // --- Konten rusak di database menjadi kesalahan server, bukan 400 publik.
  {
    const corrupt = createFake({ contents: { [SLUG]: { vision: 'tanpa bentuk kontrak' } } });
    await assert.rejects(
      () => readProfileContent(SLUG, corrupt.deps),
      (error: unknown) =>
        expectApiError(error, 'INTERNAL_ERROR', 500, /tersimpan dalam bentuk yang tidak valid/),
    );
  }

  // --- Tidak ada penggantian dari periode lain: periode tanpa konten = null.
  {
    const fake = createFake({ contents: { [OTHER_SLUG]: fullContent() } });
    const read = await readProfileContent(SLUG, fake.deps);
    assert.deepEqual(read, { period: '2025/2026', content: null });
  }

  console.log('All profile-save assertions passed successfully!');
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
