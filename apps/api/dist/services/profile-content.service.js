"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stageProfileMedia = exports.saveProfileContent = exports.planProfileSave = exports.readProfileContent = exports.listProfilePeriods = exports.defaultProfileDeps = exports.prismaProfileStore = void 0;
const api_error_1 = require("../lib/api-error");
const prisma_1 = require("../lib/prisma");
const profile_content_1 = require("../domain/profile-content");
const public_periods_1 = require("../domain/public-periods");
const public_periods_service_1 = require("./public-periods.service");
const profile_media_files_1 = require("./profile-media.files");
const prismaProfileStore = () => ({
    listRegisteredPeriodLabels: public_periods_service_1.listRegisteredPeriodLabels,
    async listAssets(periodSlug) {
        const rows = await prisma_1.prisma.profileMediaAsset.findMany({ where: { periodSlug } });
        return rows.map((row) => ({
            path: row.path,
            periodSlug: row.periodSlug,
            status: row.status,
            alt: row.alt,
        }));
    },
    async createAsset(asset) {
        await prisma_1.prisma.profileMediaAsset.create({ data: asset });
    },
    async readContent(periodSlug) {
        const row = await prisma_1.prisma.profileContent.findUnique({ where: { periodSlug } });
        return row ? row.content : null;
    },
    async saveContent(periodSlug, content, referencedPaths) {
        const value = content;
        await prisma_1.prisma.$transaction(async (tx) => {
            await tx.profileContent.upsert({
                where: { periodSlug },
                update: { content: value },
                create: { periodSlug, content: value },
            });
            if (referencedPaths.length > 0) {
                await tx.profileMediaAsset.updateMany({
                    where: { periodSlug, path: { in: referencedPaths } },
                    data: { status: 'LIVE' },
                });
            }
        });
    },
    async deleteAssets(paths) {
        if (paths.length === 0)
            return;
        await prisma_1.prisma.profileMediaAsset.deleteMany({ where: { path: { in: paths } } });
    },
    async listPeriodSlugsWithContent() {
        const rows = await prisma_1.prisma.profileContent.findMany({ select: { periodSlug: true } });
        return rows.map((row) => row.periodSlug);
    },
});
exports.prismaProfileStore = prismaProfileStore;
const defaultProfileDeps = () => ({
    store: (0, exports.prismaProfileStore)(),
    files: (0, profile_media_files_1.createProfileMediaFiles)(),
});
exports.defaultProfileDeps = defaultProfileDeps;
/** A syntactically valid future slug is not authorization to invent a period. */
const requirePeriodLabel = async (slug, store) => {
    const label = (0, profile_content_1.profilePeriodLabel)(slug);
    if (!label || !(await store.listRegisteredPeriodLabels()).includes(label)) {
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode profil tidak dikenal.', 404);
    }
    return label;
};
const validateStoredContent = (raw, periodSlug, label) => {
    try {
        return (0, profile_content_1.validateProfileContent)(raw, periodSlug).content;
    }
    catch (error) {
        console.error('[profile] konten tersimpan tidak valid', { periodSlug, error });
        throw new api_error_1.ApiError('INTERNAL_ERROR', `Konten profil periode ${label} tersimpan dalam bentuk yang tidak valid.`, 500);
    }
};
/** Daftar periode publik beserta periode terbaru yang sudah punya konten. */
const listProfilePeriods = async (deps = (0, exports.defaultProfileDeps)()) => {
    const slugsWithContent = new Set(await deps.store.listPeriodSlugsWithContent());
    const periods = (0, public_periods_1.orderPeriodLabels)(await deps.store.listRegisteredPeriodLabels());
    const availablePeriods = periods
        .filter((period) => slugsWithContent.has((0, public_periods_1.periodToSlug)(period)));
    return { periods, availablePeriods, latestPeriod: availablePeriods[0] ?? null };
};
exports.listProfilePeriods = listProfilePeriods;
/**
 * Konten satu periode. `content: null` berarti periode itu memang belum
 * dipublikasikan; tidak ada pengambilan dari periode lain.
 */
const readProfileContent = async (slug, deps = (0, exports.defaultProfileDeps)()) => {
    const label = await requirePeriodLabel(slug, deps.store);
    const raw = await deps.store.readContent(slug);
    if (raw === null || raw === undefined)
        return { period: label, content: null };
    const content = validateStoredContent(raw, slug, label);
    return { period: label, content };
};
exports.readProfileContent = readProfileContent;
/**
 * Terjemahkan kiriman editor menjadi rencana penyimpanan.
 *
 * Murni: tidak menyentuh database maupun berkas. Setiap `src` yang dirujuk
 * harus terdaftar sebagai media periode ini (unggahan yang di-stage atau berkas
 * yang sudah live), sehingga periode lain tidak pernah bisa dipakai sebagai
 * sumber dan tidak ada berkas asing yang lolos ke halaman publik.
 */
const planProfileSave = (periodSlug, rawContent, assets) => {
    const { content, referencedPaths } = (0, profile_content_1.validateProfileContent)(rawContent, periodSlug);
    const owned = new Map(assets.map((asset) => [asset.path, asset]));
    for (const path of referencedPaths) {
        const asset = owned.get(path);
        if (!asset) {
            throw new api_error_1.ApiError('VALIDATION_ERROR', `Berkas media ${path} belum diunggah untuk periode ini.`, 400);
        }
        if (asset.periodSlug !== periodSlug) {
            throw new api_error_1.ApiError('VALIDATION_ERROR', `Berkas media ${path} milik periode ${asset.periodSlug}, bukan ${periodSlug}.`, 400);
        }
    }
    const referenced = new Set(referencedPaths);
    return {
        content,
        referencedPaths,
        promotedPaths: referencedPaths.filter((path) => owned.get(path)?.status === 'STAGED'),
        orphanStagedPaths: assets
            .filter((asset) => asset.status === 'STAGED' && !referenced.has(asset.path))
            .map((asset) => asset.path),
        orphanLivePaths: assets
            .filter((asset) => asset.status === 'LIVE' && !referenced.has(asset.path))
            .map((asset) => asset.path),
    };
};
exports.planProfileSave = planProfileSave;
/**
 * Simpan seluruh konten satu periode; tidak ada penyimpanan sebagian.
 *
 * Validasi diikuti commit konten dan status media secara atomik. Aset tidak
 * dihapus saat Simpan: editor lain dapat masih merujuk unggahan staging maupun
 * foto versi sebelumnya. Pembersihan memerlukan lifecycle terpisah yang sadar
 * referensi dan konkurensi, bukan snapshot daftar aset sebelum transaksi.
 */
const saveProfileContent = async (slug, rawContent, deps = (0, exports.defaultProfileDeps)()) => {
    const label = await requirePeriodLabel(slug, deps.store);
    const assets = await deps.store.listAssets(slug);
    const plan = (0, exports.planProfileSave)(slug, rawContent, assets);
    await deps.store.saveContent(slug, plan.content, plan.referencedPaths);
    return { period: label, content: plan.content };
};
exports.saveProfileContent = saveProfileContent;
const normalizeAlt = (value) => {
    if (value === undefined || value === null)
        return '';
    if (typeof value !== 'string') {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'alt harus berupa teks.', 400);
    }
    const alt = value.trim();
    if (alt.length > profile_content_1.PROFILE_LIMITS.alt) {
        throw new api_error_1.ApiError('VALIDATION_ERROR', `alt maksimal ${profile_content_1.PROFILE_LIMITS.alt} karakter.`, 400);
    }
    return alt;
};
/**
 * Simpan unggahan sebagai media periode yang belum dipakai (`STAGED`).
 *
 * Konten publik tidak berubah sama sekali di langkah ini: berkas baru baru
 * menjadi bagian halaman setelah `PUT /:slug` berhasil. Berkas yang sudah ada
 * tidak pernah ditimpa atau dihapus di sini.
 */
const stageProfileMedia = async (slug, file, alt, deps = (0, exports.defaultProfileDeps)()) => {
    await requirePeriodLabel(slug, deps.store);
    if (!file || !file.buffer || file.buffer.length === 0) {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Berkas media wajib diunggah pada field "file".', 400);
    }
    if (!file.mimetype.startsWith('image/')) {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Media profil hanya menerima berkas gambar.', 400);
    }
    if (file.size > profile_content_1.PROFILE_LIMITS.mediaBytes) {
        const maxMb = Math.floor(profile_content_1.PROFILE_LIMITS.mediaBytes / (1024 * 1024));
        throw new api_error_1.ApiError('VALIDATION_ERROR', `Ukuran berkas maksimal ${maxMb} MB.`, 400);
    }
    const safeAlt = normalizeAlt(alt);
    let converted;
    try {
        converted = await deps.files.convert(file.buffer);
    }
    catch {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Berkas gambar tidak dapat dibaca.', 400);
    }
    const filename = (0, profile_media_files_1.newProfileMediaFilename)();
    const managedPath = await deps.files.write(converted.data, slug, filename);
    try {
        await deps.store.createAsset({
            periodSlug: slug,
            path: managedPath,
            status: 'STAGED',
            alt: safeAlt,
            mimeType: 'image/webp',
            width: converted.width,
            height: converted.height,
            bytes: converted.data.length,
        });
    }
    catch (error) {
        // Tanpa baris pemilik, berkas ini tidak akan pernah bisa dipakai; jangan
        // tinggalkan sampah di penyimpanan publik.
        await deps.files.remove(managedPath);
        throw error;
    }
    return { src: managedPath, alt: safeAlt };
};
exports.stageProfileMedia = stageProfileMedia;
