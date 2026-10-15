"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const profile_content_1 = require("../domain/profile-content");
const profile_content_service_1 = require("../services/profile-content.service");
/*
 * Simpan/baca konten Profil: status media, urutan penghapusan, isolasi
 * periode, dan tidak adanya penyimpanan sebagian. Database dan berkas diganti
 * fake, sehingga aturannya dapat diuji tanpa MySQL.
 */
const SLUG = '2025-2026';
const OTHER_SLUG = '2026-2027';
const PREFIX = (0, profile_content_1.profileMediaPrefix)(SLUG);
const OTHER_PREFIX = (0, profile_content_1.profileMediaPrefix)(OTHER_SLUG);
const managed = (name, alt = '') => ({ src: `${PREFIX}${name}.webp`, alt });
const contentFor = (sources) => ({
    hero: { ...profile_content_1.PROFILE_DEFAULTS.hero },
    labels: { ...profile_content_1.PROFILE_DEFAULTS.labels },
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
        title: profile_content_1.PROFILE_DEFAULTS.storyTitle,
        paragraphs: ['Perjalanan kami.'],
        photos: sources.slice(9, 19).map((src) => ({ src, alt: '' })),
    },
});
/** Konten valid dengan 19 berkas: 1 utama, 4 highlight, 4 divisi, 10 cerita. */
const fullContent = () => {
    const numbers = Array.from({ length: 19 }, (_, index) => index);
    return contentFor(numbers.map((index) => `${PREFIX}foto-${index}.webp`));
};
const createFake = (options = {}) => {
    const log = [];
    const assets = (options.assets ?? []).map((asset) => ({ ...asset }));
    const stored = new Map(Object.entries(options.contents ?? {}));
    const failSave = { value: false };
    const store = {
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
            if (failSave.value)
                throw new Error('database sedang tidak tersedia');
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
                if (index >= 0)
                    assets.splice(index, 1);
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
        async write(_buffer, periodSlug, filename) {
            return `/uploads/profil/${periodSlug}/${filename}`;
        },
        async remove(path) {
            log.push(`unlink:${path}`);
        },
    };
    return { deps: { store, files }, log, assets, stored, failSave };
};
const asset = (path, status = 'STAGED', periodSlug = SLUG) => ({ path, periodSlug, status, alt: '' });
/** Rencana 19 sumber untuk satu periode, semuanya berstatus STAGED. */
const stagedSet = (periodSlug = SLUG, prefix = PREFIX) => Array.from({ length: 19 }, (_, index) => asset(`${prefix}foto-${index}.webp`, 'STAGED', periodSlug));
const expectApiError = (error, code, status, pattern) => {
    const apiError = error;
    strict_1.default.equal(apiError.code, code);
    strict_1.default.equal(apiError.status, status);
    strict_1.default.match(apiError.message, pattern);
    return true;
};
const main = async () => {
    // --- Penyimpanan pertama: unggahan yang di-stage dipromosikan, tanpa hapus.
    {
        const fake = createFake({ assets: stagedSet() });
        const before = await (0, profile_content_service_1.readProfileContent)(SLUG, fake.deps);
        strict_1.default.deepEqual(before, { period: '2025/2026', content: null });
        const plan = (0, profile_content_service_1.planProfileSave)(SLUG, fullContent(), fake.assets);
        strict_1.default.equal(plan.promotedPaths.length, 19);
        strict_1.default.deepEqual(plan.orphanStagedPaths, []);
        strict_1.default.deepEqual(plan.orphanLivePaths, []);
        const saved = await (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps);
        strict_1.default.equal(saved.period, '2025/2026');
        strict_1.default.equal(saved.content.hero.periodLabel, 'Periode {period}');
        strict_1.default.equal(saved.content.labels.structureDescription, 'Susunan pengurus Koordinator Komisariat GenBI Jawa Timur periode {period}.');
        strict_1.default.equal(saved.content.missions.length, 2);
        strict_1.default.deepEqual(fake.log, [`save:${SLUG}`]);
        strict_1.default.ok(fake.assets.every((item) => item.status === 'LIVE'));
        // GET dan respons Simpan tetap bertoken; renderer publik mengganti labelnya.
        const raw = fake.stored.get(SLUG);
        strict_1.default.equal(raw.hero.periodLabel, 'Periode {period}');
        const read = await (0, profile_content_service_1.readProfileContent)(SLUG, fake.deps);
        strict_1.default.equal(read.period, '2025/2026');
        strict_1.default.equal(read.content?.hero.periodLabel, 'Periode {period}');
        strict_1.default.equal(read.content?.story.photos.length, 10);
    }
    // --- Penggantian mempertahankan foto lama yang masih dapat dirujuk draft lain.
    {
        const livePath = `${PREFIX}foto-0.webp`;
        const staged = stagedSet().slice(1).concat(asset(`${PREFIX}baru.webp`, 'STAGED'));
        const fake = createFake({ assets: [asset(livePath, 'LIVE'), ...staged] });
        const content = fullContent();
        content.mainImage = { src: `${PREFIX}baru.webp`, alt: 'Foto utama' };
        await (0, profile_content_service_1.saveProfileContent)(SLUG, content, fake.deps);
        strict_1.default.deepEqual(fake.log, [`save:${SLUG}`]);
        strict_1.default.equal(fake.assets.some((item) => item.path === livePath), true);
    }
    // --- Penyimpanan gagal: tidak ada berkas live yang dihapus.
    {
        const livePath = `${PREFIX}foto-0.webp`;
        const fake = createFake({ assets: [asset(livePath, 'LIVE'), ...stagedSet().slice(1)] });
        fake.failSave.value = true;
        await strict_1.default.rejects(() => (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps), /database sedang tidak tersedia/);
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.stored.has(SLUG), false);
        strict_1.default.equal(fake.assets.some((item) => item.path === livePath), true);
    }
    // --- Berkas asing: path valid tetapi bukan unggahan periode ini.
    {
        const fake = createFake({ assets: stagedSet().slice(0, 18) });
        await strict_1.default.rejects(() => (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /belum diunggah untuk periode ini/));
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.stored.has(SLUG), false);
    }
    // --- Berkas milik periode lain tidak bisa dipakai silang.
    {
        const foreign = stagedSet(OTHER_SLUG, OTHER_PREFIX);
        const fake = createFake({ assets: foreign });
        await strict_1.default.rejects(() => (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /belum diunggah/));
        // Baris milik periode lain dengan path periode ini tetap ditolak planner.
        strict_1.default.throws(() => (0, profile_content_service_1.planProfileSave)(SLUG, fullContent(), [asset(`${PREFIX}foto-0.webp`, 'STAGED', OTHER_SLUG)]), (error) => expectApiError(error, 'VALIDATION_ERROR', 400, /milik periode 2026-2027, bukan 2025-2026/));
        strict_1.default.deepEqual(fake.log, []);
    }
    // --- Unggahan editor lain dipertahankan; dua draft dapat disimpan bergantian.
    {
        const fake = createFake({
            assets: stagedSet().concat(asset(`${PREFIX}tidak-dipakai.webp`, 'STAGED')),
        });
        await (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps);
        strict_1.default.deepEqual(fake.log, [`save:${SLUG}`]);
        strict_1.default.equal(fake.assets.some((item) => item.path === `${PREFIX}tidak-dipakai.webp`), true);
        // Editor B dapat tetap menyimpan fotonya setelah editor A menyimpan.
        const secondDraft = fullContent();
        secondDraft.mainImage = { src: `${PREFIX}tidak-dipakai.webp`, alt: 'Draft B' };
        await (0, profile_content_service_1.saveProfileContent)(SLUG, secondDraft, fake.deps);
        strict_1.default.equal(fake.assets.find(item => item.path === `${PREFIX}tidak-dipakai.webp`)?.status, 'LIVE');
        // Draft lain yang masih menggunakan foto versi awal juga tetap sah.
        await (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps);
        strict_1.default.equal(fake.log.some(entry => entry.startsWith('unlink:')), false);
    }
    // --- Berkas live yang masih dipakai tetap tinggal.
    {
        const livePath = `${PREFIX}foto-0.webp`;
        const fake = createFake({
            assets: [asset(livePath, 'LIVE'), ...stagedSet().slice(1)],
        });
        await (0, profile_content_service_1.saveProfileContent)(SLUG, fullContent(), fake.deps);
        strict_1.default.deepEqual(fake.log, [`save:${SLUG}`]);
        strict_1.default.equal(fake.assets.find((item) => item.path === livePath)?.status, 'LIVE');
    }
    // --- Isolasi periode: menyimpan satu periode tidak menyentuh periode lain.
    {
        const otherContent = contentFor(Array.from({ length: 19 }, (_, index) => `${OTHER_PREFIX}foto-${index}.webp`));
        const fake = createFake({
            assets: stagedSet().concat(stagedSet(OTHER_SLUG, OTHER_PREFIX)),
            contents: { [SLUG]: fullContent() },
        });
        const before = fake.stored.get(SLUG);
        await (0, profile_content_service_1.saveProfileContent)(OTHER_SLUG, otherContent, fake.deps);
        strict_1.default.deepEqual(fake.log, [`save:${OTHER_SLUG}`]);
        strict_1.default.equal(fake.stored.get(SLUG), before);
        strict_1.default.equal(fake.assets.filter((item) => item.periodSlug === SLUG).every((item) => item.status === 'LIVE'), false);
        strict_1.default.equal(fake.assets.filter((item) => item.periodSlug === OTHER_SLUG).every((item) => item.status === 'LIVE'), true);
        const read = await (0, profile_content_service_1.readProfileContent)(OTHER_SLUG, fake.deps);
        strict_1.default.equal(read.period, '2026/2027');
        strict_1.default.equal(read.content?.hero.periodLabel, 'Periode {period}');
    }
    // --- Periode terbaru: yang punya konten, bukan sekadar terdaftar.
    {
        const empty = createFake();
        strict_1.default.deepEqual(await (0, profile_content_service_1.listProfilePeriods)(empty.deps), {
            periods: ['2026/2027', '2025/2026'],
            availablePeriods: [],
            latestPeriod: null,
        });
        const first = createFake({ contents: { [SLUG]: fullContent() } });
        strict_1.default.deepEqual(await (0, profile_content_service_1.listProfilePeriods)(first.deps), {
            periods: ['2026/2027', '2025/2026'],
            availablePeriods: ['2025/2026'],
            latestPeriod: '2025/2026',
        });
        const both = createFake({ contents: { [SLUG]: fullContent(), [OTHER_SLUG]: fullContent() } });
        strict_1.default.equal((await (0, profile_content_service_1.listProfilePeriods)(both.deps)).latestPeriod, '2026/2027');
        const stray = createFake({ contents: { '2019-2020': fullContent() } });
        strict_1.default.equal((await (0, profile_content_service_1.listProfilePeriods)(stray.deps)).latestPeriod, null);
    }
    // --- Future registration is independent of membership/program readiness.
    {
        const fake = createFake({ contents: { [SLUG]: fullContent() } });
        fake.deps.store.listRegisteredPeriodLabels = async () => ['2033/2034', '2025/2026'];
        strict_1.default.deepEqual(await (0, profile_content_service_1.listProfilePeriods)(fake.deps), {
            periods: ['2033/2034', '2025/2026'],
            availablePeriods: ['2025/2026'], latestPeriod: '2025/2026',
        });
        strict_1.default.deepEqual(await (0, profile_content_service_1.readProfileContent)('2033-2034', fake.deps), {
            period: '2033/2034', content: null,
        });
        await strict_1.default.rejects(() => (0, profile_content_service_1.readProfileContent)('2034-2035', fake.deps), (error) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/));
        // Legacy content-only registration remains readable without a Komisariat Period.
        fake.deps.store.listRegisteredPeriodLabels = async () => ['2025/2026'];
        strict_1.default.equal((await (0, profile_content_service_1.readProfileContent)(SLUG, fake.deps)).period, '2025/2026');
    }
    // --- Periode di luar daftar publik: 404 sebelum menyentuh penyimpanan.
    {
        const fake = createFake({ assets: stagedSet() });
        await strict_1.default.rejects(() => (0, profile_content_service_1.readProfileContent)('2019-2020', fake.deps), (error) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/));
        await strict_1.default.rejects(() => (0, profile_content_service_1.saveProfileContent)('2019-2020', fullContent(), fake.deps), (error) => expectApiError(error, 'NOT_FOUND', 404, /Periode profil tidak dikenal/));
        strict_1.default.deepEqual(fake.log, []);
        strict_1.default.equal(fake.stored.size, 0);
    }
    // --- Konten rusak di database menjadi kesalahan server, bukan 400 publik.
    {
        const corrupt = createFake({ contents: { [SLUG]: { vision: 'tanpa bentuk kontrak' } } });
        await strict_1.default.rejects(() => (0, profile_content_service_1.readProfileContent)(SLUG, corrupt.deps), (error) => expectApiError(error, 'INTERNAL_ERROR', 500, /tersimpan dalam bentuk yang tidak valid/));
    }
    // --- Tidak ada penggantian dari periode lain: periode tanpa konten = null.
    {
        const fake = createFake({ contents: { [OTHER_SLUG]: fullContent() } });
        const read = await (0, profile_content_service_1.readProfileContent)(SLUG, fake.deps);
        strict_1.default.deepEqual(read, { period: '2025/2026', content: null });
    }
    console.log('All profile-save assertions passed successfully!');
};
main().catch((error) => {
    console.error(error);
    process.exit(1);
});
