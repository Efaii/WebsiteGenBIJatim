import assert from 'node:assert/strict';
import { ApiError } from '../lib/api-error';
import { PROFILE_LIMITS, profileMediaPrefix } from '../domain/profile-content';
import {
  ProfileAssetRecord,
  ProfileServiceDeps,
  ProfileStore,
  stageProfileMedia,
} from '../services/profile-content.service';

/*
 * Unggah media Profil: berkas masuk sebagai `STAGED`, halaman publik tidak
 * berubah, dan setiap berkas hanya boleh dipakai oleh periode pemiliknya.
 */
const SLUG = '2025-2026';
const OTHER_SLUG = '2026-2027';
const PREFIX = profileMediaPrefix(SLUG);
const OTHER_PREFIX = profileMediaPrefix(OTHER_SLUG);

const upload = (overrides: Partial<{ buffer: Buffer; size: number; mimetype: string }> = {}) => ({
  buffer: Buffer.from('gambar-asli'),
  size: 11,
  mimetype: 'image/png',
  ...overrides,
});

type Fake = {
  deps: ProfileServiceDeps;
  log: string[];
  assets: ProfileAssetRecord[];
  stored: Map<string, unknown>;
  failCreate: { value: boolean };
  failConvert: { value: boolean };
  removed: string[];
};

const createFake = (contents: Record<string, unknown> = {}): Fake => {
  const log: string[] = [];
  const removed: string[] = [];
  const assets: ProfileAssetRecord[] = [];
  const stored = new Map<string, unknown>(Object.entries(contents));
  const failCreate = { value: false };
  const failConvert = { value: false };

  const store: ProfileStore = {
    async listAssets(periodSlug) {
      return assets.filter((asset) => asset.periodSlug === periodSlug);
    },
    async createAsset(asset) {
      if (failCreate.value) throw new Error('baris media gagal disimpan');
      log.push(`create:${asset.path}`);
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
    async saveContent(periodSlug) {
      log.push(`save:${periodSlug}`);
    },
    async deleteAssets(paths) {
      log.push(`deleteRows:${paths.join('|')}`);
    },
    async listPeriodSlugsWithContent() {
      return [...stored.keys()];
    },
    async listRegisteredPeriodLabels() {
      return ['2025/2026', '2026/2027'];
    },
  };

  const files = {
    async convert(buffer: Buffer) {
      if (failConvert.value) throw new Error('bukan gambar');
      assert.ok(buffer.length > 0);
      return { data: Buffer.from('webp'), width: 1600, height: 900 };
    },
    async write(_buffer: Buffer, periodSlug: string, filename: string) {
      const path = `/uploads/profil/${periodSlug}/${filename}`;
      log.push(`write:${path}`);
      return path;
    },
    async remove(path: string) {
      removed.push(path);
      log.push(`unlink:${path}`);
    },
  };

  return { deps: { store, files }, log, assets, stored, failCreate, failConvert, removed };
};

const expectApiError = (error: unknown, code: string, status: number, pattern: RegExp) => {
  const apiError = error as ApiError;
  assert.equal(apiError.code, code);
  assert.equal(apiError.status, status);
  assert.match(apiError.message, pattern);
  return true;
};

const main = async () => {
  // --- Unggahan berhasil: STAGED, public content tidak tersentuh.
  {
    const fake = createFake({ [SLUG]: { vision: 'konten lama' } });
    const result = await stageProfileMedia(SLUG, upload(), '  Foto utama  ', fake.deps);

    assert.equal(result.alt, 'Foto utama');
    assert.match(result.src, new RegExp(`^/uploads/profil/${SLUG}/[0-9a-f-]{36}\\.webp$`));
    assert.equal(fake.assets.length, 1);
    assert.equal(fake.assets[0].status, 'STAGED');
    assert.equal(fake.assets[0].path, result.src);
    assert.equal(fake.assets[0].periodSlug, SLUG);
    assert.equal(fake.assets[0].alt, 'Foto utama');
    assert.deepEqual(fake.log, [`write:${result.src}`, `create:${result.src}`]);

    // Tidak ada penyimpanan konten dan tidak ada penghapusan berkas.
    assert.equal(fake.log.some((entry) => entry.startsWith('save:')), false);
    assert.equal(fake.log.some((entry) => entry.startsWith('deleteRows:')), false);
    assert.equal(fake.removed.length, 0);
    assert.deepEqual(fake.stored.get(SLUG), { vision: 'konten lama' });
  }

  // --- Alt opsional dan selalu teks.
  {
    const fake = createFake();
    const result = await stageProfileMedia(SLUG, upload(), undefined, fake.deps);
    assert.equal(result.alt, '');
    const noAlt = await stageProfileMedia(SLUG, upload(), null, fake.deps);
    const withAlt = await stageProfileMedia(SLUG, upload(), 'x', fake.deps);
    assert.equal(noAlt.alt, '');
    assert.equal(withAlt.alt, 'x');
    assert.notEqual(noAlt.src, withAlt.src);

    const long = createFake();
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload(), 'x'.repeat(PROFILE_LIMITS.alt + 1), long.deps),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /alt maksimal 300 karakter/),
    );
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload(), 42, long.deps),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /alt harus berupa teks/),
    );
    // Ditolak sebelum berkas apa pun ditulis.
    assert.deepEqual(long.log, []);
    assert.equal(long.assets.length, 0);
  }

  // --- Berkas wajib ada, berupa gambar, dan tidak melebihi batas.
  {
    const fake = createFake();
    await assert.rejects(
      () => stageProfileMedia(SLUG, undefined, '', fake.deps),
      (error: unknown) =>
        expectApiError(error, 'VALIDATION_ERROR', 400, /wajib diunggah pada field "file"/),
    );
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload({ buffer: Buffer.alloc(0), size: 0 }), '', fake.deps),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /wajib diunggah/),
    );
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload({ mimetype: 'application/pdf' }), '', fake.deps),
      (error: unknown) =>
        expectApiError(error, 'VALIDATION_ERROR', 400, /hanya menerima berkas gambar/),
    );
    await assert.rejects(
      () =>
        stageProfileMedia(
          SLUG,
          upload({ size: PROFILE_LIMITS.mediaBytes + 1 }),
          '',
          fake.deps,
        ),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /maksimal 8 MB/),
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.assets.length, 0);
  }

  // --- Gambar rusak: ditolak sebelum berkas ditulis.
  {
    const fake = createFake();
    fake.failConvert.value = true;
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload(), '', fake.deps),
      (error: unknown) => expectApiError(error, 'VALIDATION_ERROR', 400, /tidak dapat dibaca/),
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.removed.length, 0);
  }

  // --- Gagal mencatat baris media: berkas yang sudah ditulis dibersihkan.
  {
    const fake = createFake();
    fake.failCreate.value = true;
    await assert.rejects(
      () => stageProfileMedia(SLUG, upload(), 'Foto', fake.deps),
      /baris media gagal disimpan/,
    );
    assert.equal(fake.removed.length, 1);
    assert.match(fake.removed[0], new RegExp(`^/uploads/profil/${SLUG}/[0-9a-f-]{36}\\.webp$`));
    assert.equal(fake.assets.length, 0);
  }

  // --- Periode asing: 404 dan tidak ada berkas yang ditulis.
  {
    const fake = createFake();
    await assert.rejects(
      () => stageProfileMedia('2019-2020', upload(), '', fake.deps),
      (error: unknown) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/),
    );
    assert.deepEqual(fake.log, []);
    assert.equal(fake.removed.length, 0);
  }

  // --- Isolasi periode: tiap unggahan masuk ke direktori periodenya sendiri.
  {
    const fake = createFake();
    const first = await stageProfileMedia(SLUG, upload(), 'Satu', fake.deps);
    const second = await stageProfileMedia(OTHER_SLUG, upload(), 'Dua', fake.deps);

    assert.ok(first.src.startsWith(PREFIX));
    assert.ok(second.src.startsWith(OTHER_PREFIX));
    assert.notEqual(first.src, second.src);
    assert.deepEqual(
      fake.assets.map((asset) => asset.periodSlug).sort(),
      [SLUG, OTHER_SLUG].sort(),
    );
    // Unggahan periode kedua tidak menyentuh media periode pertama.
    assert.deepEqual(fake.removed, []);
  }

  console.log('All profile-media assertions passed successfully!');
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
