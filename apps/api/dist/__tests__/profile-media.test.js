"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const profile_content_1 = require("../domain/profile-content");
const profile_content_service_1 = require("../services/profile-content.service");
/*
 * Unggah media Profil: berkas masuk sebagai `STAGED`, halaman publik tidak
 * berubah, dan setiap berkas hanya boleh dipakai oleh periode pemiliknya.
 */
const SLUG = '2025-2026';
const OTHER_SLUG = '2026-2027';
const PREFIX = (0, profile_content_1.profileMediaPrefix)(SLUG);
const OTHER_PREFIX = (0, profile_content_1.profileMediaPrefix)(OTHER_SLUG);
const upload = (overrides = {}) => ({
    buffer: Buffer.from('gambar-asli'),
    size: 11,
    mimetype: 'image/png',
    ...overrides,
});
const createFake = (contents = {}) => {
    const log = [];
    const removed = [];
    const assets = [];
    const stored = new Map(Object.entries(contents));
    const failCreate = { value: false };
    const failConvert = { value: false };
    const store = {
        async listAssets(periodSlug) {
            return assets.filter((asset) => asset.periodSlug === periodSlug);
        },
        async createAsset(asset) {
            if (failCreate.value)
                throw new Error('baris media gagal disimpan');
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
        async convert(buffer) {
            if (failConvert.value)
                throw new Error('bukan gambar');
            strict_1.default.ok(buffer.length > 0);
            return { data: Buffer.from('webp'), width: 1600, height: 900 };
        },
        async write(_buffer, periodSlug, filename) {
            const path = `/uploads/profil/${periodSlug}/${filename}`;
            log.push(`write:${path}`);
            return path;
        },
        async remove(path) {
            removed.push(path);
            log.push(`unlink:${path}`);
        },
    };
    return { deps: { store, files }, log, assets, stored, failCreate, failConvert, removed };
};
const expectApiError = (error, code, status, pattern) => {
    const apiError = error;
    strict_1.default.equal(apiError.code, code);
    strict_1.default.equal(apiError.status, status);
    strict_1.default.match(apiError.message, pattern);
    return true;
};
const main = async () => {
    // --- Unggahan berhasil: STAGED, public content tidak tersentuh.
    {
        const fake = createFake({ [SLUG]: { vision: 'konten lama' } });
        const result = await (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), '  Foto utama  ', fake.deps);
        strict_1.default.equal(result.alt, 'Foto utama');
        strict_1.default.match(result.src, new RegExp(`^/uploads/profil/${SLUG}/[0-9a-f-]{36}\\.webp$`));
        strict_1.default.equal(fake.assets.length, 1);
        strict_1.default.equal(fake.assets[0].status, 'STAGED');
        strict_1.default.equal(fake.assets[0].path, result.src);
        strict_1.default.equal(fake.assets[0].periodSlug, SLUG);
        strict_1.default.equal(fake.assets[0].alt, 'Foto utama');
        strict_1.default.deepEqual(fake.log, [`write:${result.src}`, `create:${result.src}`]);
        // Tidak ada penyimpanan konten dan tidak ada penghapusan berkas.
        strict_1.default.equal(fake.log.some((entry) => entry.startsWith('save:')), false);
        strict_1.default.equal(fake.log.some((entry) => entry.startsWith('deleteRows:')), false);
        strict_1.default.equal(fake.removed.length, 0);
        strict_1.default.deepEqual(fake.stored.get(SLUG), { vision: 'konten lama' });
    }
    // --- Alt opsional dan selalu teks.
    {
        const fake = createFake();
        const result = await (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), undefined, fake.deps);
        strict_1.default.equal(result.alt, '');
        const noAlt = await (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), null, fake.deps);
        const withAlt = await (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), 'x', fake.deps);
        strict_1.default.equal(noAlt.alt, '');
        strict_1.default.equal(withAlt.alt, 'x');
        strict_1.default.notEqual(noAlt.src, withAlt.src);
        const long = createFake();
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), 'x'.repeat(profile_content_1.PROFILE_LIMITS.alt + 1), long.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /alt maksimal 300 karakter/));
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), 42, long.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /alt harus berupa teks/));
        // Ditolak sebelum berkas apa pun ditulis.
        strict_1.default.deepEqual(long.log, []);
        strict_1.default.equal(long.assets.length, 0);
    }
    // --- Berkas wajib ada, berupa gambar, dan tidak melebihi batas.
    {
        const fake = createFake();
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, undefined, '', fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /wajib diunggah pada field "file"/));
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload({ buffer: Buffer.alloc(0), size: 0 }), '', fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /wajib diunggah/));
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload({ mimetype: 'application/pdf' }), '', fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /hanya menerima berkas gambar/));
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload({ size: profile_content_1.PROFILE_LIMITS.mediaBytes + 1 }), '', fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /maksimal 8 MB/));
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.assets.length, 0);
    }
    // --- Gambar rusak: ditolak sebelum berkas ditulis.
    {
        const fake = createFake();
        fake.failConvert.value = true;
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), '', fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /tidak dapat dibaca/));
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.removed.length, 0);
    }
    // --- Gagal mencatat baris media: berkas yang sudah ditulis dibersihkan.
    {
        const fake = createFake();
        fake.failCreate.value = true;
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), 'Foto', fake.deps), /baris media gagal disimpan/);
        strict_1.default.equal(fake.removed.length, 1);
        strict_1.default.match(fake.removed[0], new RegExp(`^/uploads/profil/${SLUG}/[0-9a-f-]{36}\\.webp$`));
        strict_1.default.equal(fake.assets.length, 0);
    }
    // --- Periode asing: 404 dan tidak ada berkas yang ditulis.
    {
        const fake = createFake();
        await strict_1.default.rejects(() => (0, profile_content_service_1.stageProfileMedia)('2019-2020', upload(), '', fake.deps), (error) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/));
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.removed.length, 0);
    }
    // --- Isolasi periode: tiap unggahan masuk ke direktori periodenya sendiri.
    {
        const fake = createFake();
        const first = await (0, profile_content_service_1.stageProfileMedia)(SLUG, upload(), 'Satu', fake.deps);
        const second = await (0, profile_content_service_1.stageProfileMedia)(OTHER_SLUG, upload(), 'Dua', fake.deps);
        strict_1.default.ok(first.src.startsWith(PREFIX));
        strict_1.default.ok(second.src.startsWith(OTHER_PREFIX));
        strict_1.default.notEqual(first.src, second.src);
        strict_1.default.deepEqual(fake.assets.map((asset) => asset.periodSlug).sort(), [SLUG, OTHER_SLUG].sort());
        // Unggahan periode kedua tidak menyentuh media periode pertama.
        strict_1.default.deepEqual(fake.removed, []);
    }
    console.log('All profile-media assertions passed successfully!');
};
main().catch((error) => {
    console.error(error);
    process.exit(1);
});
