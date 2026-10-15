"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveLocalSource = exports.applyProfileSeedDefaults = exports.remapProfileContentSources = exports.seedProfileFilename = exports.DEFAULT_PROFILE_FIXTURE = void 0;
/**
 * Seed konten halaman Profil per periode (migrasi konten 2025/2026).
 *
 * Fixture `data/profile-2025-2026.json` berisi `{ period, content }` dengan
 * `period` berupa label (`2025/2026`) atau slug (`2025-2026`) dan `content`
 * mengikuti bentuk `ProfileContent`. Teks yang tidak ada di fixture memakai
 * nilai bawaan halaman publik; foto lokal repo disalin ke penyimpanan media
 * yang dikelola API (`public/uploads/profil/<slug>/`) sebagai WebP, lalu `src`
 * di dalam konten ditulis ulang ke path terkelola itu.
 *
 * Sifatnya aditif dan idempoten: periode yang sudah punya konten dilewati
 * (tidak pernah ditimpa), dan aset yang sudah ada dipakai ulang. Perintah ini
 * tidak pernah menghapus berkas.
 *
 * Pemakaian (dari apps/api):
 *   npm run seed:profile
 *   npm run seed:profile -- --dry-run
 *   npm run seed:profile -- --fixture=./data/profile-2025-2026.json
 */
require("dotenv/config");
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const profile_content_1 = require("../domain/profile-content");
const prisma_1 = require("../lib/prisma");
const profile_media_files_1 = require("../services/profile-media.files");
const profile_content_service_1 = require("../services/profile-content.service");
const API_ROOT = path_1.default.resolve(__dirname, "../..");
const REPO_ROOT = path_1.default.resolve(API_ROOT, "../..");
/** Akar aset web (`/assets/...`, `/uploads/proker/...`). */
const WEB_PUBLIC_ROOT = process.env.PROFILE_WEB_PUBLIC_ROOT?.trim() || path_1.default.join(REPO_ROOT, "apps", "web", "public");
/** Akar media publik API (`/uploads/...` yang sudah dikelola). */
const API_PUBLIC_ROOT = process.env.PUBLIC_STORAGE_ROOT?.trim() || path_1.default.join(API_ROOT, "public", "uploads");
exports.DEFAULT_PROFILE_FIXTURE = path_1.default.join(API_ROOT, "data", "profile-2025-2026.json");
/**
 * Nama berkas deterministik dari (periode, sumber), supaya menjalankan ulang
 * seed memakai berkas yang sama dan satu berkas sumber yang dipakai dua slot
 * tetap menjadi satu aset.
 */
const seedProfileFilename = (periodSlug, source) => `${crypto_1.default.createHash("sha256").update(`${periodSlug}\n${source}`).digest("hex").slice(0, 32)}.webp`;
exports.seedProfileFilename = seedProfileFilename;
const remapImage = (image, mapping) => ({
    ...image,
    src: mapping.get(image.src) ?? image.src,
});
/** Tulis ulang seluruh `src` konten memakai peta sumber → media terkelola. */
const remapProfileContentSources = (content, mapping) => ({
    ...content,
    mainImage: remapImage(content.mainImage, mapping),
    highlightPhotos: content.highlightPhotos.map((image) => remapImage(image, mapping)),
    divisions: content.divisions.map((division) => ({
        ...division,
        images: division.images.map((image) => remapImage(image, mapping)),
    })),
    story: { ...content.story, photos: content.story.photos.map((image) => remapImage(image, mapping)) },
});
exports.remapProfileContentSources = remapProfileContentSources;
/**
 * Lengkapi fixture dengan nilai bawaan halaman publik.
 *
 * Fixture hanya perlu memuat konten yang berbeda; judul hero dan label bagian
 * memakai string yang saat ini tampil di halaman publik supaya tampilan tidak
 * berubah karena migrasi.
 */
const applyProfileSeedDefaults = (raw) => {
    const source = (raw ?? {});
    const hero = { ...profile_content_1.PROFILE_DEFAULTS.hero, ...(source.hero ?? {}) };
    const labels = { ...profile_content_1.PROFILE_DEFAULTS.labels, ...(source.labels ?? {}) };
    const story = { title: profile_content_1.PROFILE_DEFAULTS.storyTitle, ...(source.story ?? {}) };
    return { ...source, hero, labels, story };
};
exports.applyProfileSeedDefaults = applyProfileSeedDefaults;
const withinRoot = (root, candidate) => {
    const relative = path_1.default.relative(path_1.default.resolve(root), path_1.default.resolve(candidate));
    return relative.length > 0 && !relative.startsWith("..") && !path_1.default.isAbsolute(relative);
};
/** Cari aset lokal repo untuk `src` fixture: web public dulu, lalu media API. */
const resolveLocalSource = async (src) => {
    const roots = [WEB_PUBLIC_ROOT, API_PUBLIC_ROOT];
    const candidates = [
        path_1.default.join(WEB_PUBLIC_ROOT, src.replace(/^\//, "")),
        path_1.default.join(API_PUBLIC_ROOT, src.replace(/^\/uploads\//, "").replace(/^\//, "")),
    ];
    for (let index = 0; index < candidates.length; index++) {
        const candidate = candidates[index];
        try {
            const root = await promises_1.default.realpath(roots[index]);
            const resolved = await promises_1.default.realpath(candidate);
            const stat = await promises_1.default.stat(resolved);
            if (withinRoot(root, resolved) && stat.isFile())
                return resolved;
        }
        catch {
            // Coba kandidat berikutnya.
        }
    }
    throw new Error(`Aset lokal untuk "${src}" tidak ditemukan. Dicari di: ${candidates.join(", ")}.`);
};
exports.resolveLocalSource = resolveLocalSource;
const readFixture = async (fixturePath) => {
    try {
        return JSON.parse(await promises_1.default.readFile(fixturePath, "utf8"));
    }
    catch (error) {
        throw new Error(`Fixture Profil tidak dapat dibaca: ${fixturePath} (${error.message}).`);
    }
};
async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const fixtureArg = process.argv.find((argument) => argument.startsWith("--fixture="));
    const fixturePath = fixtureArg
        ? path_1.default.resolve(process.cwd(), fixtureArg.slice("--fixture=".length))
        : exports.DEFAULT_PROFILE_FIXTURE;
    console.log(`📄 Fixture konten Profil: ${fixturePath}${dryRun ? " (dry-run)" : ""}`);
    const fixture = await readFixture(fixturePath);
    const period = (0, profile_content_1.profilePeriodFromInput)(fixture.period);
    if (!period) {
        throw new Error(`Format periode pada fixture tidak valid: ${JSON.stringify(fixture.period)}. Gunakan YYYY/YYYY atau YYYY-YYYY.`);
    }
    const prepared = (0, exports.applyProfileSeedDefaults)(fixture.content);
    const { content } = (0, profile_content_1.validateSeedProfileContent)(prepared, period.slug);
    const refs = (0, profile_content_1.collectProfileMediaRefs)(content);
    const store = (0, profile_content_service_1.prismaProfileStore)();
    const files = (0, profile_media_files_1.createProfileMediaFiles)();
    const existing = await store.readContent(period.slug);
    if (existing !== null && existing !== undefined) {
        console.log(`⏭️  Konten ${period.label} sudah ada; tidak ada yang ditimpa.`);
        return;
    }
    const assets = await store.listAssets(period.slug);
    const known = new Map(assets.map((asset) => [asset.path, asset]));
    const mapping = new Map();
    let copied = 0;
    let reused = 0;
    for (const ref of refs) {
        if ((0, profile_content_1.isManagedProfilePath)(ref.path, period.slug)) {
            mapping.set(ref.path, ref.path);
            continue;
        }
        const filename = (0, exports.seedProfileFilename)(period.slug, ref.path);
        const target = `/uploads/${profile_content_1.PROFILE_MEDIA_DIR}/${period.slug}/${filename}`;
        mapping.set(ref.path, target);
        const sourcePath = await (0, exports.resolveLocalSource)(ref.path);
        if (known.has(target)) {
            reused += 1;
            console.log(`  media ${ref.path} → ${target} (sudah ada, dilewati)`);
            continue;
        }
        const converted = await files.convert(await promises_1.default.readFile(sourcePath));
        if (dryRun) {
            console.log(`  media ${ref.path} → ${target} (${converted.width}x${converted.height})`);
            continue;
        }
        await files.write(converted.data, period.slug, filename);
        await store.createAsset({
            periodSlug: period.slug,
            path: target,
            status: "STAGED",
            alt: ref.alt,
            mimeType: "image/webp",
            width: converted.width,
            height: converted.height,
            bytes: converted.data.length,
        });
        copied += 1;
        console.log(`  media ${ref.path} → ${target} (${converted.width}x${converted.height})`);
    }
    // Konten final memakai path terkelola; validasi ketat membuktikannya sebelum
    // apa pun ditulis.
    const finalContent = (0, profile_content_1.validateProfileContent)((0, exports.remapProfileContentSources)(content, mapping), period.slug);
    if (dryRun) {
        console.log(`🔎 Dry-run: ${finalContent.referencedPaths.length} berkas media ` +
            `(${refs.length - reused - copied} baru, ${reused} sudah ada), ` +
            `${content.highlights.length} highlight, ${content.divisions.length} divisi, ` +
            `${content.story.photos.length} foto cerita. Tidak ada yang ditulis.`);
        return;
    }
    await store.saveContent(period.slug, finalContent.content, finalContent.referencedPaths);
    console.log(`✅ Konten Profil ${period.label} dibuat: ${finalContent.referencedPaths.length} berkas media ` +
        `(${copied} disalin, ${reused} dipakai ulang), ${content.missions.length} misi, ` +
        `${content.highlights.length} highlight, ${content.divisions.length} divisi.`);
}
if (require.main === module) {
    main()
        .catch((error) => {
        console.error("❌ Seed Profil gagal:", error instanceof Error ? error.message : error);
        process.exit(1);
    })
        .finally(async () => {
        await prisma_1.prisma.$disconnect();
    });
}
