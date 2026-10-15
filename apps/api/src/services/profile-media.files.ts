import crypto from 'crypto';
import fs from 'fs/promises';
import sharp from 'sharp';
import { PROFILE_LIMITS, PROFILE_MEDIA_DIR } from '../domain/profile-content';
import { ensureStorageRoots, publicStoragePath } from '../lib/storage';

/**
 * Berkas fisik media Profil di penyimpanan publik API.
 *
 * Semua media Profil disimpan sebagai WebP di
 * `<publicStorageRoot>/profil/<slug-periode>/`, jadi satu periode tidak pernah
 * berbagi direktori dengan periode lain dan path yang tersimpan selalu dapat
 * dipetakan kembali ke berkas yang kita kelola sendiri.
 */
export type ProfileMediaFiles = {
  convert(buffer: Buffer): Promise<{ data: Buffer; width: number; height: number }>;
  write(buffer: Buffer, periodSlug: string, filename: string): Promise<string>;
  remove(managedPath: string): Promise<void>;
};

/** Hanya berkas di bawah prefiks ini yang boleh dihapus. */
const MANAGED_PREFIX = `/uploads/${PROFILE_MEDIA_DIR}/`;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/i;
const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.webp$/;

export const managedProfileRelativeDir = (periodSlug: string) => `${PROFILE_MEDIA_DIR}/${periodSlug}`;

export const newProfileMediaFilename = () => `${crypto.randomUUID()}.webp`;

export const createProfileMediaFiles = (): ProfileMediaFiles => ({
  async convert(buffer) {
    const converted = await sharp(buffer)
      .rotate()
      .resize({
        width: PROFILE_LIMITS.mediaMaxSide,
        height: PROFILE_LIMITS.mediaMaxSide,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { data: converted.data, width: converted.info.width, height: converted.info.height };
  },

  async write(buffer, periodSlug, filename) {
    if (!SAFE_SLUG.test(periodSlug)) throw new Error('Slug periode tidak sah untuk penyimpanan media.');
    if (!SAFE_FILENAME.test(filename)) throw new Error('Nama berkas media profil tidak sah.');
    await ensureStorageRoots();
    const relativeDir = managedProfileRelativeDir(periodSlug);
    await fs.mkdir(publicStoragePath(relativeDir), { recursive: true });
    await fs.writeFile(publicStoragePath(`${relativeDir}/${filename}`), buffer);
    return `/uploads/${relativeDir}/${filename}`;
  },

  async remove(managedPath) {
    // Berkas di luar direktori media Profil tidak pernah disentuh, sekalipun
    // path-nya muncul dari data lama.
    if (!managedPath.startsWith(MANAGED_PREFIX)) return;
    try {
      await fs.unlink(publicStoragePath(managedPath.slice('/uploads/'.length)));
    } catch {
      // Penghapusan bersifat pembersihan; berkas yang sudah hilang bukan error.
    }
  },
});
