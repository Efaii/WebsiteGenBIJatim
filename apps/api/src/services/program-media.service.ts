import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../lib/api-error';
import { ensureStorageRoots, privateStoragePath, publicStoragePath } from '../lib/storage';
import {
  PROGRAM_MEDIA_LIMITS,
  PROGRAM_MEDIA_PUBLIC_PREFIX,
  PROGRAM_MEDIA_STAGING_PREFIX,
  assertGalleryCapacity,
  isDeletableProgramMediaKey,
  orderProgramMediaRows,
  planGalleryCover,
  planGalleryOrder,
  planLegacyPhotoMirror,
  projectProgramGallery,
  type ProgramGalleryProjection,
  type ProgramMediaRow,
} from '../domain/program-media';

/*
 * Layanan media galeri Program Kerja (T10 / issue #124).
 *
 * Empat jaminan yang menjadi alasan berkas ini ada, dan masing-masing punya
 * satu tempat penegakan yang jelas:
 *
 * 1. BATAS ENAM GAMBAR ditegakkan di dalam transaksi mutasi terhadap himpunan
 *    AKHIR yang akan tersimpan, bukan terhadap payload klien. Dua unggahan
 *    bersamaan yang masing-masing melihat lima gambar tidak dapat menghasilkan
 *    tujuh: hitungannya dibaca lewat `tx` yang sama dengan penulisan.
 * 2. BERKAS SELALU DIKONVERSI KE WEBP dengan dimensi dibatasi, dan
 *    tanda tangan berkasnya diperiksa — `mimetype` yang dikirim klien tidak
 *    pernah dipercaya sendirian.
 * 3. STAGING. Selama program belum terbit pada cakupan itu, berkas ditulis ke
 *    PRIVATE storage (tidak dilayani `express.static`) sehingga draft tidak bocor
 *    lewat path tebakan. Promosi memindahkan berkas ke public storage.
 * 4. PEMBERSIHAN SADAR-RUJUKAN. Sebuah berkas hanya dihapus bila TIDAK ADA lagi
 *    baris mana pun yang merujuknya, dan hanya bila path-nya berada di dalam
 *    storage yang dikelola API untuk galeri ini. Berkas warisan di
 *    `apps/web/public/uploads/proker` dan unggahan bersama modul lain tidak
 *    pernah dapat disentuh jalur ini.
 */

/** Bentuk berkas unggahan yang dibutuhkan layanan ini (kompatibel Multer). */
export type ProgramMediaUpload = {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
};

/* -------------------------------------------------------------------------- */
/* Pemeriksaan berkas                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Tanda tangan berkas sesungguhnya.
 *
 * `mimetype` dan ekstensi nama berkas berasal dari klien dan karena itu hanya
 * dipakai sebagai SINYAL TAMBAHAN: berkas yang isinya bukan gambar yang
 * dideklarasikan ditolak walaupun namanya `.jpg` dan `accept` di browser
 * mengatakan `image/*`. Pemeriksaan ini murni, sehingga dapat diuji tanpa
 * `sharp` maupun disk.
 */
export const detectImageMimeType = (buffer: Buffer): string | null => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)
    return 'image/jpeg';
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  )
    return 'image/png';
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  )
    return 'image/webp';
  return null;
};

/**
 * Validasi tipe + ukuran berkas yang BENAR-BENAR diterima.
 *
 * Batasnya sama dengan batas gambar Berita/Konten beranda di repo ini
 * (`PROGRAM_MEDIA_LIMITS`, 5 MB, JPEG/PNG/WebP); tiket ini tidak menaikkannya.
 * Pesan galat menyebut angka nyatanya supaya UI dan server tidak pernah
 * berbeda pendapat tentang batas yang berlaku.
 */
export const assertProgramMediaUpload = (file: ProgramMediaUpload): string => {
  const limitMb = Math.round(PROGRAM_MEDIA_LIMITS.maxBytes / (1024 * 1024));
  if (!file.buffer || file.buffer.length === 0)
    throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'Berkas gambar kosong atau tidak terbaca.', 415);
  if (file.size > PROGRAM_MEDIA_LIMITS.maxBytes || file.buffer.length > PROGRAM_MEDIA_LIMITS.maxBytes)
    throw new ApiError(
      'UNSUPPORTED_MEDIA_TYPE',
      `Ukuran gambar melebihi ${limitMb} MB.`,
      415,
      { file: [`Ukuran gambar maksimal ${limitMb} MB.`] },
    );
  const detected = detectImageMimeType(file.buffer);
  if (!detected)
    throw new ApiError(
      'UNSUPPORTED_MEDIA_TYPE',
      'Isi berkas bukan gambar JPEG, PNG, atau WebP yang sah.',
      415,
      { file: ['Format gambar harus JPEG, PNG, atau WebP.'] },
    );
  return detected;
};

/** Nama berkas asli yang aman disimpan/ditampilkan (tanpa path, dipotong). */
export const safeOriginalFilename = (value: string, fallback = 'gambar'): string => {
  const base = path.basename(typeof value === 'string' ? value : '').replace(/[\u0000-\u001f]/g, '');
  const trimmed = base.trim();
  const safe = trimmed.length > 0 && trimmed !== '.' && trimmed !== '..' ? trimmed : fallback;
  return safe.slice(0, PROGRAM_MEDIA_LIMITS.maxFilenameLength);
};

/** Konversi ke WebP dengan sisi panjang dibatasi; berkas asli tidak disimpan. */
export const convertProgramMedia = async (buffer: Buffer) => {
  const converted = await sharp(buffer)
    .rotate()
    .resize({
      width: PROGRAM_MEDIA_LIMITS.maxSide,
      height: PROGRAM_MEDIA_LIMITS.maxSide,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: PROGRAM_MEDIA_LIMITS.webpQuality })
    .toBuffer({ resolveWithObject: true });
  return {
    data: converted.data,
    width: converted.info.width,
    height: converted.info.height,
    byteSize: converted.data.length,
  };
};

/* -------------------------------------------------------------------------- */
/* Lokasi penyimpanan                                                         */
/* -------------------------------------------------------------------------- */

/** Direktori privat per program untuk berkas yang masih ditahan. */
export const stagedProgramMediaDir = (programKerjaId: string) =>
  `${PROGRAM_MEDIA_STAGING_PREFIX}${programKerjaId}`;

/** Kunci privat satu berkas staging; tidak pernah dapat diakses via HTTP. */
export const stagedProgramMediaKey = (programKerjaId: string, filename: string) =>
  `${stagedProgramMediaDir(programKerjaId)}/${filename}`;

/** Path publik satu berkas galeri setelah dipromosikan. */
export const publicProgramMediaKey = (programKerjaId: string, filename: string) =>
  `${PROGRAM_MEDIA_PUBLIC_PREFIX}${programKerjaId}/${filename}`;

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const assertSafeProgramSegment = (programKerjaId: string) => {
  if (!SAFE_SEGMENT.test(programKerjaId))
    throw new Error('Id Program Kerja tidak sah untuk penyimpanan media.');
};

/** Tulis buffer ke salah satu storage; mengembalikan kunci yang dipakai. */
export const writeProgramMediaFile = async (input: {
  buffer: Buffer;
  programKerjaId: string;
  staged: boolean;
}): Promise<string> => {
  assertSafeProgramSegment(input.programKerjaId);
  await ensureStorageRoots();
  const filename = `${crypto.randomUUID()}.webp`;
  if (input.staged) {
    const relativeDir = stagedProgramMediaDir(input.programKerjaId);
    await fs.mkdir(privateStoragePath(relativeDir), { recursive: true });
    await fs.writeFile(privateStoragePath(`${relativeDir}/${filename}`), input.buffer);
    return stagedProgramMediaKey(input.programKerjaId, filename);
  }
  const relativeDir = `${PROGRAM_MEDIA_PUBLIC_PREFIX.replace('/uploads/', '')}${input.programKerjaId}`;
  await fs.mkdir(publicStoragePath(relativeDir), { recursive: true });
  await fs.writeFile(publicStoragePath(`${relativeDir}/${filename}`), input.buffer);
  return publicProgramMediaKey(input.programKerjaId, filename);
};

/** Lokasi fisik absolut sebuah kunci; `null` bila kuncinya bukan milik kita. */
export const resolveProgramMediaFile = (storageKey: string): string | null => {
  if (storageKey.startsWith(PROGRAM_MEDIA_PUBLIC_PREFIX))
    return publicStoragePath(storageKey.slice('/uploads/'.length));
  if (storageKey.startsWith(PROGRAM_MEDIA_STAGING_PREFIX) && !storageKey.includes('..'))
    return privateStoragePath(storageKey);
  return null;
};

/**
 * Hapus SATU berkas bila — dan hanya bila — tidak ada rujukan tersisa.
 *
 * `isReferenced` sengaja disuntikkan pemanggil: keputusan "masih dipakai" hanya
 * dapat dijawab dengan membaca tabel, dan pemanggil itulah yang tahu transaksi
 * mana yang sedang berjalan. Tanpa jawaban `true` yang eksplisit, berkas TIDAK
 * dihapus — gagal ke arah mempertahankan berkas, bukan kehilangan berkas.
 */
export const removeProgramMediaFileIfUnreferenced = async (input: {
  storageKey: string;
  isReferenced: () => Promise<boolean>;
}): Promise<boolean> => {
  if (!isDeletableProgramMediaKey(input.storageKey)) return false;
  if (await input.isReferenced()) return false;
  const absolute = resolveProgramMediaFile(input.storageKey);
  if (!absolute) return false;
  try {
    await fs.unlink(absolute);
  } catch {
    // Berkas yang sudah hilang bukan kegagalan: barisnya tetap dibersihkan.
  }
  return true;
};

/* -------------------------------------------------------------------------- */
/* Baca galeri satu cakupan                                                   */
/* -------------------------------------------------------------------------- */

export type ProgramMediaScope = { revisionId: string | null };

/** Filter Prisma untuk cakupan: `null` berarti galeri program itu sendiri. */
export const programMediaScopeWhere = (
  programKerjaId: string,
  revisionId: string | null,
): Prisma.ProgramMediaAssetWhereInput => ({ programKerjaId, revisionId });

/**
 * Baris galeri satu cakupan, terurut.
 *
 * `revisionId: null` ditulis eksplisit sebagai `null`, bukan dibiarkan kosong,
 * supaya filter tidak pernah tanpa sengaja mengambil galeri revisi.
 */
export const loadProgramMediaRows = async (
  db: Prisma.TransactionClient,
  programKerjaId: string,
  revisionId: string | null,
): Promise<ProgramMediaRow[]> => {
  const rows = await db.programMediaAsset.findMany({
    where: programMediaScopeWhere(programKerjaId, revisionId),
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return orderProgramMediaRows(rows as unknown as ProgramMediaRow[]);
};

/**
 * Proyeksi galeri untuk CMS/pratinjau.
 *
 * Berkas staging TIDAK punya `src` publik; pemanggil CMS memberi `resolveSrc`
 * yang menghasilkan URL endpoint privat terautentikasi, sehingga pratinjau
 * dapat menampilkan berkas yang belum terbit tanpa membocorkannya ke publik
 * (proyeksi publik memakai `resolveSrc` bawaan yang menolak berkas staging).
 */
export const projectProgramMedia = (input: {
  programKerjaId: string;
  revisionId: string | null;
  hasManagedGallery: boolean;
  legacyPhotos: Array<string | null | undefined>;
  photos: Array<{ filePath: string; id?: string | null; createdAt?: Date | string | null }>;
  mediaAssets: ProgramMediaRow[];
  title?: string | null;
  resolveSrc?: (member: { storageKey: string; id: string | null; staged: boolean }) => string | null;
}): ProgramGalleryProjection =>
  projectProgramGallery({
    programKerjaId: input.programKerjaId,
    revisionId: input.revisionId,
    hasManagedGallery: input.hasManagedGallery,
    legacyPhotos: input.legacyPhotos,
    photos: input.photos,
    mediaAssets: input.mediaAssets,
    title: input.title,
    ...(input.resolveSrc ? { resolveSrc: input.resolveSrc } : {}),
  });

/* -------------------------------------------------------------------------- */
/* Mutasi galeri                                                              */
/* -------------------------------------------------------------------------- */

/** Kolom teks yang boleh disunting pada satu anggota galeri. */
export type GalleryAltUpdates = Record<string, string>;

/**
 * Terapkan urutan, alt, dan cover yang diminta, lalu tulis cermin warisan.
 *
 * Semua penulisan memakai `tx` yang sama dengan pemeriksaan Periode dan
 * kepemilikan, sehingga penutupan Periode di tengah unggahan tetap membatalkan
 * seluruh perubahan — bukan sebagian.
 *
 * `complete` menandai perubahan galeri LENGKAP, yaitu saat invariant "ada
 * gambar ⇒ tepat satu cover" wajib dipenuhi sebelum menyimpan.
 */
export const applyGalleryWrite = async (input: {
  tx: Prisma.TransactionClient;
  programKerjaId: string;
  revisionId: string | null;
  rows: ProgramMediaRow[];
  requestedOrder?: readonly string[];
  requestedCover?: string | null;
  altUpdates?: GalleryAltUpdates;
  complete: boolean;
  /** Kolom foto warisan program, untuk cermin non-destruktif. */
  legacyPaths: Array<string | null | undefined>;
}): Promise<{ rows: ProgramMediaRow[]; coverAssetId: string | null }> => {
  const { tx } = input;
  const rows = orderProgramMediaRows(input.rows);
  const refs = rows.map((row) => ({
    id: row.id,
    storageKey: row.storageKey,
    revisionId: row.revisionId,
  }));

  const orderPlan = planGalleryOrder(refs, input.requestedOrder);
  if (!orderPlan.ok) throw new ApiError('VALIDATION_ERROR', 'Urutan galeri tidak valid.', 400, orderPlan.fields);

  const coverKey = `${input.programKerjaId}:${input.revisionId ?? 'LIVE'}`;
  const currentCover =
    rows.find((row) => row.coverKey === coverKey)?.id ??
    rows.find((row) => row.coverKey)?.id ??
    null;

  const coverPlan = planGalleryCover({
    members: rows.map((row) => ({
      id: row.id,
      /*
       * Anggota yang berkasnya gagal/tidak ada tidak pernah menjadi cover
       * tersimpan: cover yang menunjuk berkas belum siap akan tampil rusak di
       * kartu daftar publik.
       */
      ready: row.status === 'PUBLIC' || row.status === 'STAGED',
    })),
    currentCoverId: currentCover,
    requested: input.requestedCover,
    complete: input.complete,
  });
  if (!coverPlan.ok)
    throw new ApiError('VALIDATION_ERROR', 'Cover galeri belum ditentukan dengan benar.', 400, coverPlan.fields);

  /*
   * Cover lama dilepas LEBIH DULU. `coverKey` unik, jadi menulis cover baru
   * sementara yang lama masih memegang kunci akan ditolak database — dan
   * kegagalan itu justru benar: dua permintaan bersamaan tidak dapat
   * menghasilkan dua cover.
   */
  const nextCoverKey = coverPlan.coverAssetId ? coverKey : null;
  if (currentCover && currentCover !== coverPlan.coverAssetId) {
    await tx.programMediaAsset.updateMany({
      where: { id: currentCover, coverKey },
      data: { coverKey: null },
    });
  }

  for (const entry of orderPlan.data) {
    const row = rows.find((candidate) => candidate.id === entry.id);
    if (!row) continue;
    const alt = input.altUpdates?.[entry.id];
    const nextAlt = typeof alt === 'string' ? alt.trim().slice(0, PROGRAM_MEDIA_LIMITS.maxAltLength) : undefined;
    const nextCoverKey = entry.id === coverPlan.coverAssetId ? coverKey : null;
    const sortOrder = entry.sortOrder;
    if (
      row.sortOrder === sortOrder &&
      row.coverKey === nextCoverKey &&
      (nextAlt === undefined || nextAlt === (row.alt ?? '').trim())
    )
      continue;
    await tx.programMediaAsset.update({
      where: { id: entry.id },
      data: {
        sortOrder,
        coverKey: nextCoverKey,
        ...(nextAlt === undefined ? {} : { alt: nextAlt }),
      },
    });
  }

  /*
   * Cermin `foto1..foto6`. Diperbarui hanya untuk galeri PROGRAM (bukan galeri
   * revisi yang ditahan): kolom itu milik baris terbit, dan revisi yang belum
   * disetujui tidak boleh mengubahnya.
   */
  if (input.revisionId === null) {
    const ordered = orderPlan.data
      .map((entry) => rows.find((row) => row.id === entry.id))
      .filter((row): row is ProgramMediaRow => Boolean(row))
      .map((row) => ({ storageKey: row.storageKey }));
    await tx.programKerja.update({
      where: { id: input.programKerjaId },
      data: {
        hasManagedGallery: true,
        ...planLegacyPhotoMirror(ordered, input.legacyPaths),
      },
    });
  }

  const updated = await loadProgramMediaRows(tx, input.programKerjaId, input.revisionId);
  return {
    rows: updated,
    coverAssetId: updated.find((row) => row.coverKey === coverKey)?.id ?? null,
  };
};

/**
 * Kunci baris Program Kerja untuk mutasi galeri.
 *
 * BATAS ENAM TIDAK DAPAT DITEGAKKAN oleh `COUNT` biasa: di bawah REPEATABLE READ,
 * dua transaksi yang bersamaan sama-sama membaca lima baris dan sama-sama
 * menyisipkan yang keenam — hasilnya tujuh gambar. `COUNT` juga tidak mengunci
 * rentang yang belum ada, jadi tidak ada baris yang bisa "ditahan" untuk
 * mencegahnya.
 *
 * Karena itu mutasi galeri mengambil kunci baris PROGRAM lebih dulu. Sesudah
 * ini, transaksi kedua menunggu sampai yang pertama commit, lalu menghitung
 * ulang dan melihat jumlah yang sudah benar. Urutannya penting: kunci diambil
 * SEBELUM hitungan, bukan sesudahnya.
 *
 * Kunci ini juga yang membuat "paling banyak satu cover" aman dari sisi
 * aplikasi; indeks unik `coverKey` tetap menjadi jaring pengaman terakhirnya.
 */
export const lockProgramForMediaMutation = async (
  tx: Prisma.TransactionClient,
  programKerjaId: string,
): Promise<void> => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM program_kerja WHERE id = ${programKerjaId} FOR UPDATE
  `;
  if (rows.length === 0)
    throw new ApiError('NOT_FOUND', 'Program Kerja not found.', 404);
};

/**
 * Lempar VALIDATION_ERROR bila galeri sudah penuh.
 *
 * Pemanggil WAJIB sudah memegang kunci program; lihat
 * `lockProgramForMediaMutation` untuk alasan `COUNT` saja tidak cukup.
 */
export const assertGalleryHasRoom = async (
  tx: Prisma.TransactionClient,
  programKerjaId: string,
  revisionId: string | null,
  adding = 1,
): Promise<void> => {
  const count = await tx.programMediaAsset.count({
    where: programMediaScopeWhere(programKerjaId, revisionId),
  });
  const fields = assertGalleryCapacity(count, adding);
  if (fields)
    throw new ApiError('VALIDATION_ERROR', 'Galeri Program Kerja sudah penuh.', 400, fields);
};

/* -------------------------------------------------------------------------- */
/* Pembersihan sadar-rujukan                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Hapus berkas anggota galeri yang benar-benar sudah tidak dirujuk siapa pun.
 *
 * DUA pemeriksaan, keduanya wajib:
 *
 *   1. `programMediaAsset` — masih ada baris (di cakupan mana pun, termasuk
 *      revisi yang ditahan dan galeri program) yang memakai kunci itu?
 *   2. `programKerjaPhoto` / `foto1..foto6` — galeri/kolom WARISAN juga
 *      dirujuk lewat `gallery` yang diproyeksikan; menghapus berkasnya akan
 *      merusak kartu daftar lama.
 *
 * Berkas warisan (`/uploads/proker/...`) tidak pernah lolos
 * `isDeletableProgramMediaKey`, jadi arsip hasil rekonsiliasi aman sekalipun
 * rujukannya kebetulan cocok.
 */
export const cleanupUnreferencedProgramMedia = async (input: {
  tx: Prisma.TransactionClient;
  storageKey: string;
}): Promise<boolean> =>
  removeProgramMediaFileIfUnreferenced({
    storageKey: input.storageKey,
    isReferenced: async () => {
      const [assetCount, legacyColumnCount, legacyPhotoCount] = await Promise.all([
        input.tx.programMediaAsset.count({ where: { storageKey: input.storageKey } }),
        /*
         * Kolom `foto1..foto6` adalah enam kolom, bukan relasi; OR eksplisit
         * lebih jelas daripada pencarian dinamis dan tetap satu query.
         */
        input.tx.programKerja.count({
          where: {
            OR: [
              { foto1: input.storageKey },
              { foto2: input.storageKey },
              { foto3: input.storageKey },
              { foto4: input.storageKey },
              { foto5: input.storageKey },
              { foto6: input.storageKey },
            ],
          },
        }),
        input.tx.programKerjaPhoto.count({ where: { filePath: input.storageKey } }),
      ]);
      return assetCount + legacyColumnCount + legacyPhotoCount > 0;
    },
  });

/**
 * Hapus anggota galeri, lalu bersihkan berkasnya hanya bila tidak dirujuk lagi.
 *
 * Urutan ini penting: baris dihapus lebih dulu di dalam transaksi, dan
 * penghapusan berkas dilakukan SETELAH baris benar-benar hilang dari semua
 * tabel. Karena itu "berkas hilang padahal masih dirujuk" tidak mungkin terjadi
 * akibat kegagalan di tengah jalan.
 */
export const deleteGalleryMember = async (input: {
  tx: Prisma.TransactionClient;
  programKerjaId: string;
  revisionId: string | null;
  assetId: string;
  legacyPaths: Array<string | null | undefined>;
}): Promise<{ storageKey: string; remaining: ProgramMediaRow[] }> => {
  const asset = await input.tx.programMediaAsset.findFirst({
    where: { id: input.assetId, ...programMediaScopeWhere(input.programKerjaId, input.revisionId) },
  });
  if (!asset) throw new ApiError('NOT_FOUND', 'Gambar galeri tidak ditemukan pada Program Kerja ini.', 404);

  await input.tx.programMediaAsset.deleteMany({ where: { id: asset.id } });

  /*
   * Urutan dan cermin disusun ulang dari sisa anggota, sehingga tidak ada
   * `sortOrder` berlubang dan cover yang dihapus tidak meninggalkan rujukan.
   */
  const remaining = await loadProgramMediaRows(input.tx, input.programKerjaId, input.revisionId);
  const refs = remaining.map((row) => ({
    id: row.id,
    storageKey: row.storageKey,
    revisionId: row.revisionId,
  }));
  const orderPlan = planGalleryOrder(refs, undefined);
  if (orderPlan.ok) {
    for (const entry of orderPlan.data) {
      const row = remaining.find((candidate) => candidate.id === entry.id);
      if (!row || row.sortOrder === entry.sortOrder) continue;
      await input.tx.programMediaAsset.update({
        where: { id: entry.id },
        data: { sortOrder: entry.sortOrder },
      });
    }
  }
  if (input.revisionId === null) {
    await input.tx.programKerja.update({
      where: { id: input.programKerjaId },
      data: {
        hasManagedGallery: true,
        ...planLegacyPhotoMirror(remaining, input.legacyPaths),
      },
    });
  }

  await cleanupUnreferencedProgramMedia({ tx: input.tx, storageKey: asset.storageKey });
  return {
    storageKey: asset.storageKey,
    remaining: await loadProgramMediaRows(input.tx, input.programKerjaId, input.revisionId),
  };
};

/**
 * URL privat terautentikasi untuk berkas staging.
 *
 * Pratinjau/CMS memakainya supaya operator dapat melihat gambar yang belum
 * terbit. Endpoint itu sendiri memeriksa sesi, kepemilikan program, dan
 * cakupan Periode; path publik TIDAK pernah menunjuk berkas staging, jadi
 * permukaan publik tetap tidak dapat membacanya.
 */
export const stagedProgramMediaUrl = (programKerjaId: string, assetId: string): string =>
  `/api/v1/programs/${programKerjaId}/media/${assetId}/file`;
