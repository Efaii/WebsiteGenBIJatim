import { Prisma } from '@prisma/client';
import { ApiError } from '../lib/api-error';
import { prisma } from '../lib/prisma';
import {
  PROFILE_LIMITS,
  ProfileContent,
  profilePeriodLabel,
  validateProfileContent,
} from '../domain/profile-content';
import { orderPeriodLabels, periodToSlug } from '../domain/public-periods';
import { listRegisteredPeriodLabels } from './public-periods.service';
import {
  ProfileMediaFiles,
  createProfileMediaFiles,
  newProfileMediaFilename,
} from './profile-media.files';

/**
 * Konten dan media halaman Profil per periode.
 *
 * Modul ini adalah otak fitur: pemetaan periode, validasi, kepemilikan berkas,
 * dan urutan penyimpanan. Semua akses data lewat `ProfileStore` dan semua
 * akses berkas lewat `ProfileMediaFiles`, sehingga aturannya dapat diuji tanpa
 * database maupun berkas nyata.
 */

export type ProfileMediaStatus = 'STAGED' | 'LIVE';

export type ProfileAssetRecord = {
  path: string;
  periodSlug: string;
  status: ProfileMediaStatus;
  alt: string;
};

export type NewProfileAsset = {
  periodSlug: string;
  path: string;
  status: ProfileMediaStatus;
  alt: string;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  bytes: number | null;
};

export type ProfileStore = {
  listAssets(periodSlug: string): Promise<ProfileAssetRecord[]>;
  createAsset(asset: NewProfileAsset): Promise<void>;
  readContent(periodSlug: string): Promise<unknown | null>;
  /** Simpan konten dan tandai berkas yang dirujuk sebagai LIVE, dalam satu transaksi. */
  saveContent(periodSlug: string, content: ProfileContent, referencedPaths: string[]): Promise<void>;
  deleteAssets(paths: string[]): Promise<void>;
  listPeriodSlugsWithContent(): Promise<string[]>;
  listRegisteredPeriodLabels(): Promise<string[]>;
};

export type ProfileServiceDeps = {
  store: ProfileStore;
  files: ProfileMediaFiles;
};

export const prismaProfileStore = (): ProfileStore => ({
  listRegisteredPeriodLabels,
  async listAssets(periodSlug) {
    const rows = await prisma.profileMediaAsset.findMany({ where: { periodSlug } });
    return rows.map((row) => ({
      path: row.path,
      periodSlug: row.periodSlug,
      status: row.status as ProfileMediaStatus,
      alt: row.alt,
    }));
  },

  async createAsset(asset) {
    await prisma.profileMediaAsset.create({ data: asset });
  },

  async readContent(periodSlug) {
    const row = await prisma.profileContent.findUnique({ where: { periodSlug } });
    return row ? row.content : null;
  },

  async saveContent(periodSlug, content, referencedPaths) {
    const value = content as unknown as Prisma.InputJsonValue;
    await prisma.$transaction(async (tx) => {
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
    if (paths.length === 0) return;
    await prisma.profileMediaAsset.deleteMany({ where: { path: { in: paths } } });
  },

  async listPeriodSlugsWithContent() {
    const rows = await prisma.profileContent.findMany({ select: { periodSlug: true } });
    return rows.map((row) => row.periodSlug);
  },
});

export const defaultProfileDeps = (): ProfileServiceDeps => ({
  store: prismaProfileStore(),
  files: createProfileMediaFiles(),
});

export type ProfileMediaUpload = {
  buffer: Buffer;
  size: number;
  mimetype: string;
};

/** A syntactically valid future slug is not authorization to invent a period. */
const requirePeriodLabel = async (slug: string, store: ProfileStore): Promise<string> => {
  const label = profilePeriodLabel(slug);
  if (!label || !(await store.listRegisteredPeriodLabels()).includes(label)) {
    throw new ApiError('NOT_FOUND', 'Periode profil tidak dikenal.', 404);
  }
  return label;
};

const validateStoredContent = (raw: unknown, periodSlug: string, label: string): ProfileContent => {
  try {
    return validateProfileContent(raw, periodSlug).content;
  } catch (error) {
    console.error('[profile] konten tersimpan tidak valid', { periodSlug, error });
    throw new ApiError(
      'INTERNAL_ERROR',
      `Konten profil periode ${label} tersimpan dalam bentuk yang tidak valid.`,
      500,
    );
  }
};

/** Daftar periode publik beserta periode terbaru yang sudah punya konten. */
export const listProfilePeriods = async (deps: ProfileServiceDeps = defaultProfileDeps()) => {
  const slugsWithContent = new Set(await deps.store.listPeriodSlugsWithContent());
  const periods = orderPeriodLabels(await deps.store.listRegisteredPeriodLabels());
  const availablePeriods = periods
    .filter((period) => slugsWithContent.has(periodToSlug(period)));
  return { periods, availablePeriods, latestPeriod: availablePeriods[0] ?? null };
};

/**
 * Konten satu periode. `content: null` berarti periode itu memang belum
 * dipublikasikan; tidak ada pengambilan dari periode lain.
 */
export const readProfileContent = async (
  slug: string,
  deps: ProfileServiceDeps = defaultProfileDeps(),
) => {
  const label = await requirePeriodLabel(slug, deps.store);
  const raw = await deps.store.readContent(slug);
  if (raw === null || raw === undefined) return { period: label, content: null };
  const content = validateStoredContent(raw, slug, label);
  return { period: label, content };
};

export type ProfileSavePlan = {
  content: ProfileContent;
  referencedPaths: string[];
  promotedPaths: string[];
  orphanStagedPaths: string[];
  orphanLivePaths: string[];
};

/**
 * Terjemahkan kiriman editor menjadi rencana penyimpanan.
 *
 * Murni: tidak menyentuh database maupun berkas. Setiap `src` yang dirujuk
 * harus terdaftar sebagai media periode ini (unggahan yang di-stage atau berkas
 * yang sudah live), sehingga periode lain tidak pernah bisa dipakai sebagai
 * sumber dan tidak ada berkas asing yang lolos ke halaman publik.
 */
export const planProfileSave = (
  periodSlug: string,
  rawContent: unknown,
  assets: ProfileAssetRecord[],
): ProfileSavePlan => {
  const { content, referencedPaths } = validateProfileContent(rawContent, periodSlug);
  const owned = new Map(assets.map((asset) => [asset.path, asset]));

  for (const path of referencedPaths) {
    const asset = owned.get(path);
    if (!asset) {
      throw new ApiError(
        'VALIDATION_ERROR',
        `Berkas media ${path} belum diunggah untuk periode ini.`,
        400,
      );
    }
    if (asset.periodSlug !== periodSlug) {
      throw new ApiError(
        'VALIDATION_ERROR',
        `Berkas media ${path} milik periode ${asset.periodSlug}, bukan ${periodSlug}.`,
        400,
      );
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

/**
 * Simpan seluruh konten satu periode; tidak ada penyimpanan sebagian.
 *
 * Validasi diikuti commit konten dan status media secara atomik. Aset tidak
 * dihapus saat Simpan: editor lain dapat masih merujuk unggahan staging maupun
 * foto versi sebelumnya. Pembersihan memerlukan lifecycle terpisah yang sadar
 * referensi dan konkurensi, bukan snapshot daftar aset sebelum transaksi.
 */
export const saveProfileContent = async (
  slug: string,
  rawContent: unknown,
  deps: ProfileServiceDeps = defaultProfileDeps(),
) => {
  const label = await requirePeriodLabel(slug, deps.store);
  const assets = await deps.store.listAssets(slug);
  const plan = planProfileSave(slug, rawContent, assets);

  await deps.store.saveContent(slug, plan.content, plan.referencedPaths);

  return { period: label, content: plan.content };
};

const normalizeAlt = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new ApiError('VALIDATION_ERROR', 'alt harus berupa teks.', 400);
  }
  const alt = value.trim();
  if (alt.length > PROFILE_LIMITS.alt) {
    throw new ApiError('VALIDATION_ERROR', `alt maksimal ${PROFILE_LIMITS.alt} karakter.`, 400);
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
export const stageProfileMedia = async (
  slug: string,
  file: ProfileMediaUpload | undefined,
  alt: unknown,
  deps: ProfileServiceDeps = defaultProfileDeps(),
) => {
  await requirePeriodLabel(slug, deps.store);

  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new ApiError('VALIDATION_ERROR', 'Berkas media wajib diunggah pada field "file".', 400);
  }
  if (!file.mimetype.startsWith('image/')) {
    throw new ApiError('VALIDATION_ERROR', 'Media profil hanya menerima berkas gambar.', 400);
  }
  if (file.size > PROFILE_LIMITS.mediaBytes) {
    const maxMb = Math.floor(PROFILE_LIMITS.mediaBytes / (1024 * 1024));
    throw new ApiError('VALIDATION_ERROR', `Ukuran berkas maksimal ${maxMb} MB.`, 400);
  }

  const safeAlt = normalizeAlt(alt);

  let converted: { data: Buffer; width: number; height: number };
  try {
    converted = await deps.files.convert(file.buffer);
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'Berkas gambar tidak dapat dibaca.', 400);
  }

  const filename = newProfileMediaFilename();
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
  } catch (error) {
    // Tanpa baris pemilik, berkas ini tidak akan pernah bisa dipakai; jangan
    // tinggalkan sampah di penyimpanan publik.
    await deps.files.remove(managedPath);
    throw error;
  }

  return { src: managedPath, alt: safeAlt };
};
