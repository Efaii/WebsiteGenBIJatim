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
import "dotenv/config";
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import {
  PROFILE_DEFAULTS,
  PROFILE_MEDIA_DIR,
  ProfileContent,
  ProfileImage,
  collectProfileMediaRefs,
  isManagedProfilePath,
  profilePeriodFromInput,
  validateProfileContent,
  validateSeedProfileContent,
} from "../domain/profile-content";
import { prisma } from "../lib/prisma";
import { createProfileMediaFiles } from "../services/profile-media.files";
import { prismaProfileStore } from "../services/profile-content.service";

const API_ROOT = path.resolve(__dirname, "../..");
const REPO_ROOT = path.resolve(API_ROOT, "../..");

/** Akar aset web (`/assets/...`, `/uploads/proker/...`). */
const WEB_PUBLIC_ROOT =
  process.env.PROFILE_WEB_PUBLIC_ROOT?.trim() || path.join(REPO_ROOT, "apps", "web", "public");
/** Akar media publik API (`/uploads/...` yang sudah dikelola). */
const API_PUBLIC_ROOT =
  process.env.PUBLIC_STORAGE_ROOT?.trim() || path.join(API_ROOT, "public", "uploads");

export const DEFAULT_PROFILE_FIXTURE = path.join(API_ROOT, "data", "profile-2025-2026.json");

/**
 * Nama berkas deterministik dari (periode, sumber), supaya menjalankan ulang
 * seed memakai berkas yang sama dan satu berkas sumber yang dipakai dua slot
 * tetap menjadi satu aset.
 */
export const seedProfileFilename = (periodSlug: string, source: string) =>
  `${crypto.createHash("sha256").update(`${periodSlug}\n${source}`).digest("hex").slice(0, 32)}.webp`;

const remapImage = (image: ProfileImage, mapping: Map<string, string>): ProfileImage => ({
  ...image,
  src: mapping.get(image.src) ?? image.src,
});

/** Tulis ulang seluruh `src` konten memakai peta sumber → media terkelola. */
export const remapProfileContentSources = (
  content: ProfileContent,
  mapping: Map<string, string>,
): ProfileContent => ({
  ...content,
  mainImage: remapImage(content.mainImage, mapping),
  highlightPhotos: content.highlightPhotos.map((image) => remapImage(image, mapping)),
  divisions: content.divisions.map((division) => ({
    ...division,
    images: division.images.map((image) => remapImage(image, mapping)),
  })),
  story: { ...content.story, photos: content.story.photos.map((image) => remapImage(image, mapping)) },
});

/**
 * Lengkapi fixture dengan nilai bawaan halaman publik.
 *
 * Fixture hanya perlu memuat konten yang berbeda; judul hero dan label bagian
 * memakai string yang saat ini tampil di halaman publik supaya tampilan tidak
 * berubah karena migrasi.
 */
export const applyProfileSeedDefaults = (raw: unknown): unknown => {
  const source = (raw ?? {}) as Record<string, unknown>;
  const hero = { ...PROFILE_DEFAULTS.hero, ...((source.hero as object) ?? {}) };
  const labels = { ...PROFILE_DEFAULTS.labels, ...((source.labels as object) ?? {}) };
  const story = { title: PROFILE_DEFAULTS.storyTitle, ...((source.story as object) ?? {}) };
  return { ...source, hero, labels, story };
};

const withinRoot = (root: string, candidate: string) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
};

/** Cari aset lokal repo untuk `src` fixture: web public dulu, lalu media API. */
export const resolveLocalSource = async (src: string): Promise<string> => {
  const roots = [WEB_PUBLIC_ROOT, API_PUBLIC_ROOT];
  const candidates = [
    path.join(WEB_PUBLIC_ROOT, src.replace(/^\//, "")),
    path.join(API_PUBLIC_ROOT, src.replace(/^\/uploads\//, "").replace(/^\//, "")),
  ];
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    try {
      const root = await fs.realpath(roots[index]);
      const resolved = await fs.realpath(candidate);
      const stat = await fs.stat(resolved);
      if (withinRoot(root, resolved) && stat.isFile()) return resolved;
    } catch {
      // Coba kandidat berikutnya.
    }
  }
  throw new Error(
    `Aset lokal untuk "${src}" tidak ditemukan. Dicari di: ${candidates.join(", ")}.`,
  );
};

const readFixture = async (fixturePath: string) => {
  try {
    return JSON.parse(await fs.readFile(fixturePath, "utf8")) as {
      period?: unknown;
      content?: unknown;
    };
  } catch (error) {
    throw new Error(
      `Fixture Profil tidak dapat dibaca: ${fixturePath} (${(error as Error).message}).`,
    );
  }
};

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const fixtureArg = process.argv.find((argument) => argument.startsWith("--fixture="));
  const fixturePath = fixtureArg
    ? path.resolve(process.cwd(), fixtureArg.slice("--fixture=".length))
    : DEFAULT_PROFILE_FIXTURE;

  console.log(`📄 Fixture konten Profil: ${fixturePath}${dryRun ? " (dry-run)" : ""}`);

  const fixture = await readFixture(fixturePath);
  const period = profilePeriodFromInput(fixture.period);
  if (!period) {
    throw new Error(
      `Format periode pada fixture tidak valid: ${JSON.stringify(fixture.period)}. Gunakan YYYY/YYYY atau YYYY-YYYY.`,
    );
  }

  const prepared = applyProfileSeedDefaults(fixture.content);
  const { content } = validateSeedProfileContent(prepared, period.slug);
  const refs = collectProfileMediaRefs(content);

  const store = prismaProfileStore();
  const files = createProfileMediaFiles();

  const existing = await store.readContent(period.slug);
  if (existing !== null && existing !== undefined) {
    console.log(`⏭️  Konten ${period.label} sudah ada; tidak ada yang ditimpa.`);
    return;
  }

  const assets = await store.listAssets(period.slug);
  const known = new Map(assets.map((asset) => [asset.path, asset]));
  const mapping = new Map<string, string>();
  let copied = 0;
  let reused = 0;

  for (const ref of refs) {
    if (isManagedProfilePath(ref.path, period.slug)) {
      mapping.set(ref.path, ref.path);
      continue;
    }

    const filename = seedProfileFilename(period.slug, ref.path);
    const target = `/uploads/${PROFILE_MEDIA_DIR}/${period.slug}/${filename}`;
    mapping.set(ref.path, target);

    const sourcePath = await resolveLocalSource(ref.path);
    if (known.has(target)) {
      reused += 1;
      console.log(`  media ${ref.path} → ${target} (sudah ada, dilewati)`);
      continue;
    }

    const converted = await files.convert(await fs.readFile(sourcePath));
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
  const finalContent = validateProfileContent(
    remapProfileContentSources(content, mapping),
    period.slug,
  );

  if (dryRun) {
    console.log(
      `🔎 Dry-run: ${finalContent.referencedPaths.length} berkas media ` +
        `(${refs.length - reused - copied} baru, ${reused} sudah ada), ` +
        `${content.highlights.length} highlight, ${content.divisions.length} divisi, ` +
        `${content.story.photos.length} foto cerita. Tidak ada yang ditulis.`,
    );
    return;
  }

  await store.saveContent(period.slug, finalContent.content, finalContent.referencedPaths);
  console.log(
    `✅ Konten Profil ${period.label} dibuat: ${finalContent.referencedPaths.length} berkas media ` +
      `(${copied} disalin, ${reused} dipakai ulang), ${content.missions.length} misi, ` +
      `${content.highlights.length} highlight, ${content.divisions.length} divisi.`,
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error("❌ Seed Profil gagal:", error instanceof Error ? error.message : error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
