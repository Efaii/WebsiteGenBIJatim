"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createProfileMediaFiles = exports.newProfileMediaFilename = exports.managedProfileRelativeDir = void 0;
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = __importDefault(require("fs/promises"));
const sharp_1 = __importDefault(require("sharp"));
const profile_content_1 = require("../domain/profile-content");
const storage_1 = require("../lib/storage");
/** Hanya berkas di bawah prefiks ini yang boleh dihapus. */
const MANAGED_PREFIX = `/uploads/${profile_content_1.PROFILE_MEDIA_DIR}/`;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/i;
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/;
const managedProfileRelativeDir = (periodSlug) => `${profile_content_1.PROFILE_MEDIA_DIR}/${periodSlug}`;
exports.managedProfileRelativeDir = managedProfileRelativeDir;
const newProfileMediaFilename = () => `${crypto_1.default.randomUUID()}.webp`;
exports.newProfileMediaFilename = newProfileMediaFilename;
const createProfileMediaFiles = () => ({
    async convert(buffer) {
        const converted = await (0, sharp_1.default)(buffer)
            .rotate()
            .resize({
            width: profile_content_1.PROFILE_LIMITS.mediaMaxSide,
            height: profile_content_1.PROFILE_LIMITS.mediaMaxSide,
            fit: 'inside',
            withoutEnlargement: true,
        })
            .webp({ quality: 80 })
            .toBuffer({ resolveWithObject: true });
        return { data: converted.data, width: converted.info.width, height: converted.info.height };
    },
    async write(buffer, periodSlug, filename) {
        if (!SAFE_SLUG.test(periodSlug))
            throw new Error('Slug periode tidak sah untuk penyimpanan media.');
        if (!SAFE_FILENAME.test(filename))
            throw new Error('Nama berkas media profil tidak sah.');
        await (0, storage_1.ensureStorageRoots)();
        const relativeDir = (0, exports.managedProfileRelativeDir)(periodSlug);
        await promises_1.default.mkdir((0, storage_1.publicStoragePath)(relativeDir), { recursive: true });
        await promises_1.default.writeFile((0, storage_1.publicStoragePath)(`${relativeDir}/${filename}`), buffer);
        return `/uploads/${relativeDir}/${filename}`;
    },
    async remove(managedPath) {
        // Berkas di luar direktori media Profil tidak pernah disentuh, sekalipun
        // path-nya muncul dari data lama.
        if (!managedPath.startsWith(MANAGED_PREFIX))
            return;
        try {
            await promises_1.default.unlink((0, storage_1.publicStoragePath)(managedPath.slice('/uploads/'.length)));
        }
        catch {
            // Penghapusan bersifat pembersihan; berkas yang sudah hilang bukan error.
        }
    },
});
exports.createProfileMediaFiles = createProfileMediaFiles;
