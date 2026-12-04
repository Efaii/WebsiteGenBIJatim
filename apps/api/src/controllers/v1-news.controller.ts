/*
 * Berita: penulisan, revisi, transisi status, dan aset sampul/galeri.
 *
 * Aturan yang dijaga di sini:
 *  - Identitas penerbit dihitung `resolveNewsAuthor`, bukan diterima mentah
 *    dari klien; teks ditolak bila mengandung HTML.
 *  - Hak tulis mengikuti `assertNewsWriteOwnership`: sekretaris hanya boleh
 *    mengubah berita yang DIA tulis, dan baris lama tanpa pemilik tercatat
 *    dikembalikan ke Admin Global (`LEGACY_UNOWNED`) — tidak pernah ditebak.
 *  - Berita TIDAK dibatasi lifecycle Periode (ADR 0016); menambahkan gerbang
 *    penutupan periode di sini akan mematikan akun secara diam-diam.
 */import { Request, Response } from "express";
import { NewsCategory, PublicationStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import {
  assertNewsRoleTransition,
  assertNewsTransition,
  assertNewsWriteOwnership,
  newsSlug,
  normalizeNewsText,
  resolveNewsAuthor,
  resolveNewsWriteRights,
} from "../domain/news-lifecycle";
import { newsWriteSchema } from "@repo/types";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import sharp from "sharp";
import {
  privateStoragePath,
  publicStoragePath,
  ensureStorageRoots,
} from "../lib/storage";
import { sanitizeRichText } from "../lib/rich-text";
import { parseNewsPagination } from "../domain/pagination";

const publicNewsDir = () => publicStoragePath("news");
const privateNewsDir = () => privateStoragePath("news");
const privateStagedNewsPath = (filename: string) =>
  privateStoragePath(path.join("staged", "news", filename));
const privateStagedNewsDir = () =>
  privateStoragePath(path.join("staged", "news"));

const assertImageSignature = (file: Express.Multer.File) => {
  const isJpeg =
    file.mimetype === "image/jpeg" &&
    file.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const isPng =
    file.mimetype === "image/png" &&
    file.buffer
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isWebp =
    file.mimetype === "image/webp" &&
    file.buffer.subarray(0, 4).toString() === "RIFF" &&
    file.buffer.subarray(8, 12).toString() === "WEBP";
  if (!isJpeg && !isPng && !isWebp)
    throw new ApiError(
      "UNSUPPORTED_MEDIA_TYPE",
      "Cover signature does not match its declared type.",
      415,
    );
};

/*
 * Cover kanonik selalu dikonversi ke WebP saat distaging supaya berkas publik
 * seragam dan ringan (berkas asli tidak disimpan; promosi ke publik menyalin
 * berkas WebP yang sama).
 */
const stageNewsCoverBuffer = async (file: Express.Multer.File) => {
  assertImageSignature(file);
  const webpBuffer = await sharp(file.buffer)
    .rotate()
    .resize({
      width: 1920,
      height: 1920,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer();
  await ensureStorageRoots();
  await fs.mkdir(privateStagedNewsDir(), { recursive: true });
  const storageKey = `staged/news/${crypto.randomUUID()}.webp`;
  await fs.writeFile(
    privateStagedNewsPath(path.basename(storageKey)),
    webpBuffer,
  );
  const originalFilename = `${path.basename(file.originalname, path.extname(file.originalname))}.webp`;
  return {
    storageKey,
    originalFilename,
    mimeType: "image/webp",
    byteSize: webpBuffer.length,
  };
};

/*
 * Galeri berita: sampai 6 gambar pendukung ber-role GALLERY per berita
 * (dinaikkan dari 4 sesuai permintaan editor). Draft menstaging (promosi saat
 * terbit); berita terbit menulis langsung ke publik.
 */
const NEWS_GALLERY_LIMIT = 6;

const savePublicNewsAssetBuffer = async (file: Express.Multer.File) => {
  assertImageSignature(file);
  const webpBuffer = await sharp(file.buffer)
    .rotate()
    .resize({
      width: 1920,
      height: 1920,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer();
  await ensureStorageRoots();
  await fs.mkdir(publicNewsDir(), { recursive: true });
  const filename = `${crypto.randomUUID()}.webp`;
  await fs.writeFile(path.join(publicNewsDir(), filename), webpBuffer);
  const originalFilename = `${path.basename(file.originalname, path.extname(file.originalname))}.webp`;
  return {
    storageKey: `/uploads/news/${filename}`,
    originalFilename,
    mimeType: "image/webp",
    byteSize: webpBuffer.length,
  };
};

const removeNewsAssetFile = async (storageKey: string) => {
  try {
    if (storageKey.startsWith("/uploads/news/")) {
      await fs.rm(
        publicStoragePath(path.join("news", path.basename(storageKey))),
        { force: true },
      );
    } else if (storageKey.startsWith("staged/news/")) {
      await fs.rm(privateStagedNewsPath(path.basename(storageKey)), {
        force: true,
      });
    }
  } catch {
    // Berkas mungkin sudah tidak ada; tidak menghalangi operasi database.
  }
};

const activeGalleryAssets = (newsId: string) =>
  prisma.newsCoverAsset.findMany({
    where: { newsId, role: "GALLERY", status: { in: ["STAGED", "PUBLIC"] } },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });

const categories = Object.values(NewsCategory);
type PublicNewsCoverAsset = {
  status: string;
  storageKey: string;
  role: string;
  sortOrder: number;
  createdAt: Date;
};
type PublicNews = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  category: NewsCategory | null;
  publishedAt: Date | null;
  author: string;
  publisher: string | null;
  featuredOrder: number | null;
  coverAssets?: PublicNewsCoverAsset[];
};

/*
 * Urutan gambar publik: aset berperan COVER selalu lebih dulu (satuannya
 * thumbnail pilihan editor), sisanya mengikuti sortOrder lalu createdAt.
 * Berita lama yang seluruh asetnya GALLERY tetap tampil dengan urutan stabil.
 */
const orderNewsAssets = <T extends PublicNewsCoverAsset>(assets: T[]): T[] =>
  [...assets].sort(
    (left, right) =>
      Number(right.role === "COVER") - Number(left.role === "COVER") ||
      left.sortOrder - right.sortOrder ||
      left.createdAt.getTime() - right.createdAt.getTime(),
  );

const publicNewsImages = (news: PublicNews): string[] =>
  orderNewsAssets(news.coverAssets ?? []).map((asset) => asset.storageKey);

const publicProjection = (news: PublicNews) => {
  const images = publicNewsImages(news);
  return {
    id: news.id,
    title: news.title,
    slug: news.slug,
    excerpt: news.excerpt,
    content: sanitizeRichText(news.content),
    category: news.category,
    coverImage: images[0] ?? null,
    images,
    publishedAt: news.publishedAt,
    author: news.author,
    publisher: news.publisher,
    featuredOrder: news.featuredOrder,
  };
};
const includePublic = { coverAssets: { where: { status: "PUBLIC" } } } as const;
const includeCms = {
  coverAssets: true,
  revisions: { orderBy: { updatedAt: "desc" as const } },
  slugAliases: true,
  /*
   * Komisariat asal dibutuhkan antrean persetujuan untuk memfilter per
   * komisariat. Berita kanal GenBI Jatim tidak punya komisariat (null).
   */
  commissariat: { select: { name: true, slug: true } },
} as const;

const audit = (
  accountId: string,
  action: string,
  entityId: string,
  oldStatus?: string,
  newStatus?: string,
) =>
  prisma.auditEvent.create({
    data: {
      cmsAccountId: accountId,
      action,
      entity: "NEWS",
      entityId,
      oldStatus,
      newStatus,
    },
  });

/*
 * Scope Berita: admin global lintas komisariat; sekretaris terikat komisariat
 * pada assignment aktifnya. Penerbit (publisher) dan komisariat asal diisi
 * dari scope ini sehingga tidak bisa dipalsukan lewat body (ADR 0016).
 */
const newsScope = (req: CmsRequest) => {
  const account = req.cmsSession!.cmsAccount;
  if (account.role === "ADMIN_GLOBAL") return null;
  const assignment = account.assignments[0];
  const commissariatId = assignment?.commissariatId;
  if (!commissariatId)
    throw new ApiError(
      "FORBIDDEN",
      "The active CMS assignment has no commissariat scope.",
      403,
    );
  return { ...assignment, commissariatId };
};

const assertNewsScope = (
  req: CmsRequest,
  news: { commissariatId: string | null },
) => {
  const scope = newsScope(req);
  if (!scope) return;
  if (!news.commissariatId || news.commissariatId !== scope.commissariatId)
    throw new ApiError(
      "FORBIDDEN",
      "The requested News is outside the active CMS scope.",
      403,
    );
};

/*
 * Kepemilikan penulis (issue #127, spec bagian 12).
 *
 * Daftar Berita tetap boleh dibaca se-Komisariat — sekretaris perlu melihat
 * rekan satu Komisariatnya. Yang dibatasi adalah TULIS: mengubah atau
 * mengajukan draft milik akun lain ditolak walaupun Komisariatnya sama.
 * Admin Global dipertahankan sebagai pengelola penuh (termasuk terbit langsung).
 *
 * Baris legacy `authorAccountId = null` tidak ditebak pemiliknya: hak tulisnya
 * hanya untuk Admin Global, dan UI menerima penandanya lewat `writeRights`.
 */
const newsOwnership = (
  req: CmsRequest,
  news: { authorAccountId: string | null },
) => ({
  role: req.cmsSession!.cmsAccount.role,
  accountId: req.cmsSession!.cmsAccountId,
  authorAccountId: news.authorAccountId,
});

/** Penjaga jalur tulis: dipakai simpan draft, unggah/media, dan pengajuan. */
const assertNewsWriteAccess = (
  req: CmsRequest,
  news: { commissariatId: string | null; authorAccountId: string | null },
) => {
  assertNewsScope(req, news);
  return assertNewsWriteOwnership(newsOwnership(req, news));
};

/** Hak tulis untuk proyeksi CMS — supaya UI tidak menampilkan aksi yang gagal. */
const newsWriteRights = (
  req: CmsRequest,
  news: { authorAccountId: string | null },
) => resolveNewsWriteRights(newsOwnership(req, news));

export const listPublishedNews = async (req: Request, res: Response) => {
  const { page, pageSize, skip } = parseNewsPagination(
    req.query.page,
    req.query.pageSize,
  );
  /*
   * `featured=1` mengembalikan pilihan beranda yang dikurasi admin global
   * (urut `featuredOrder`); tanpa itu, daftar biasa: terbaru lebih dulu.
   */
  const featuredOnly =
    req.query.featured === "1" || req.query.featured === "true";
  const where = {
    publicationStatus: "PUBLISHED" as const,
    deletedAt: null,
    ...(featuredOnly ? { featuredOrder: { not: null } } : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.news.findMany({
      where,
      include: includePublic,
      orderBy: featuredOnly
        ? [{ featuredOrder: "asc" as const }, { id: "asc" as const }]
        : [{ publishedAt: "desc" as const }, { id: "desc" as const }],
      skip,
      take: pageSize,
    }),
    prisma.news.count({ where }),
  ]);
  return sendSuccess(res, items.map(publicProjection), {
    pagination: {
      page,
      pageSize,
      total,
      hasNextPage: skip < total && pageSize < total - skip,
    },
  });
};

export const getPublishedNews = async (req: Request, res: Response) => {
  const article = await prisma.news.findFirst({
    where: {
      OR: [
        { slug: req.params.slug },
        { slugAliases: { some: { slug: req.params.slug } } },
      ],
      publicationStatus: "PUBLISHED",
      deletedAt: null,
    },
    include: includePublic,
  });
  if (!article) throw new ApiError("NOT_FOUND", "News not found.", 404);
  return sendSuccess(res, publicProjection(article));
};

export const listCmsNews = async (req: CmsRequest, res: Response) => {
  const status =
    typeof req.query.status === "string" &&
    Object.values(PublicationStatus).includes(
      req.query.status as PublicationStatus,
    )
      ? (req.query.status as PublicationStatus)
      : undefined;
  const category =
    typeof req.query.category === "string" &&
    categories.includes(req.query.category as NewsCategory)
      ? (req.query.category as NewsCategory)
      : undefined;
  const scope = newsScope(req);
  const items = await prisma.news.findMany({
    where: {
      deletedAt: null,
      ...(scope ? { commissariatId: scope.commissariatId } : {}),
      ...(status ? { publicationStatus: status } : {}),
      ...(category ? { category } : {}),
    },
    include: includeCms,
    orderBy: { updatedAt: "desc" },
  });
  /*
   * Daftar tetap se-Komisariat (sekretaris perlu melihat Berita rekan
   * sekomisariatnya), tetapi setiap baris membawa hak tulis akun pemanggil
   * supaya UI tidak menampilkan aksi yang pasti ditolak server. `writeRights`
   * hanya metadata keputusan; ia tidak membocorkan identitas penulis akun lain
   * (hanya boolean + alasan).
   */
  return sendSuccess(
    res,
    items.map((item) => ({
      ...item,
      writeRights: newsWriteRights(req, item),
    })),
  );
};

const parseNewsFields = (body: unknown) => {
  const parsed = newsWriteSchema.partial().safeParse(body);
  if (!parsed.success)
    throw new ApiError("VALIDATION_ERROR", "Invalid News fields.", 400, {
      body: ["Unknown or invalid News fields"],
    });
  const fields = parsed.data;
  return fields.content === undefined
    ? fields
    : { ...fields, content: sanitizeRichText(fields.content) };
};

export const createDraftNews = async (req: CmsRequest, res: Response) => {
  const parsed = parseNewsFields(req.body);
  const title = normalizeNewsText(parsed.title ?? "Untitled", "title", 160);
  const slug = newsSlug(title);
  const session = req.cmsSession!;
  const accountId = session.cmsAccountId;
  const scope = newsScope(req);
  const author = resolveNewsAuthor(
    parsed.author,
    session.cmsAccount.role,
    session.cmsAccount.user.name,
  );
  let publisher: string | null = null;
  let commissariatId: string | null = null;
  if (scope) {
    const commissariat = await prisma.commissariat.findUnique({
      where: { id: scope.commissariatId },
      select: { name: true },
    });
    if (!commissariat)
      throw new ApiError(
        "FORBIDDEN",
        "The active CMS assignment points to a missing commissariat.",
        403,
      );
    publisher = commissariat.name;
    commissariatId = scope.commissariatId;
  }
  let cover = undefined as
    | {
        storageKey: string;
        originalFilename: string;
        mimeType: string;
        byteSize: number;
      }
    | undefined;
  if (req.file) {
    cover = await stageNewsCoverBuffer(req.file);
  }
  const created = await prisma.news.create({
    data: {
      title,
      slug: `${slug}-${Date.now()}`,
      excerpt: parsed.excerpt ?? "",
      content: parsed.content ?? "",
      category: parsed.category ?? null,
      image: "",
      author,
      publisher,
      commissariatId,
      authorAccountId: accountId,
      publicationStatus: "DRAFT",
    },
  });
  if (cover)
    await prisma.newsCoverAsset.create({
      data: {
        ...cover,
        newsId: created.id,
        role: "COVER",
        visibility: "STAGED",
        status: "STAGED",
      },
    });
  await prisma.auditEvent.create({
    data: {
      cmsAccountId: accountId,
      action: "CREATE",
      entity: "NEWS",
      entityId: created.id,
      newStatus: "DRAFT",
    },
  });
  return sendSuccess(res, created);
};

export const updateDraftNews = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  /*
   * Sebelumnya cukup `assertNewsScope`: siapa pun di Komisariat yang sama bisa
   * menyunting draft akun lain. Sekarang kepemilikan penulis ditegakkan di sini
   * (Admin Global tetap pengecualian).
   */
  assertNewsWriteAccess(req, news);
  if (
    news.publicationStatus !== "DRAFT" &&
    news.publicationStatus !== "REJECTED"
  )
    throw new ApiError(
      "CONFLICT",
      "Only editable News drafts can be updated.",
      409,
    );
  const fields = parseNewsFields(req.body);
  const updated = await prisma.news.update({
    where: { id: news.id },
    data: {
      ...(fields.title
        ? { title: normalizeNewsText(fields.title, "title", 160) }
        : {}),
      ...(fields.excerpt !== undefined
        ? { excerpt: fields.excerpt.trim() }
        : {}),
      ...(fields.content !== undefined ? { content: fields.content } : {}),
      ...(fields.category !== undefined ? { category: fields.category } : {}),
      ...(fields.author !== undefined
        ? { author: normalizeNewsText(fields.author, "author", 120) }
        : {}),
      ...(news.publicationStatus === "REJECTED"
        ? { publicationStatus: "DRAFT" }
        : {}),
    },
  });
  if (req.file) {
    await prisma.newsCoverAsset.updateMany({
      where: { newsId: news.id, status: "STAGED" },
      data: { status: "SUPERSEDED", supersededAt: new Date() },
    });
    const staged = await stageNewsCoverBuffer(req.file);
    await prisma.newsCoverAsset.create({
      data: {
        ...staged,
        newsId: news.id,
        role: "COVER",
        visibility: "STAGED",
        status: "STAGED",
      },
    });
    await audit(req.cmsSession!.cmsAccountId, "COVER_REPLACEMENT", news.id);
  }
  await audit(
    req.cmsSession!.cmsAccountId,
    "EDIT",
    news.id,
    news.publicationStatus,
    updated.publicationStatus,
  );
  return sendSuccess(res, updated);
};

export const createNewsRevision = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({
    where: { id: req.params.id },
    include: {
      revisions: {
        where: {
          cancelledAt: null,
          publicationStatus: { in: ["DRAFT", "SUBMITTED", "APPROVED"] },
        },
      },
    },
  });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  if (news.publicationStatus !== "PUBLISHED")
    throw new ApiError(
      "CONFLICT",
      "Revisions can only be created from published News.",
      409,
    );
  if (news.revisions.length)
    throw new ApiError("CONFLICT", "News already has an active revision.", 409);
  const fields = parseNewsFields(req.body);
  const revision = await prisma.newsRevision.create({
    data: {
      newsId: news.id,
      title: fields.title
        ? normalizeNewsText(fields.title, "title", 160)
        : news.title,
      slug: news.slug,
      excerpt: fields.excerpt ?? news.excerpt,
      content:
        fields.content === undefined ? sanitizeRichText(news.content) : fields.content,
      category: fields.category === undefined ? news.category : fields.category,
      publicationStatus: "DRAFT",
    },
  });
  if (req.file) await stageRevisionCover(revision.id, req.file);
  await audit(
    req.cmsSession!.cmsAccountId,
    "EDIT",
    news.id,
    "PUBLISHED",
    "DRAFT",
  );
  return sendSuccess(res, revision);
};

const stageRevisionCover = async (
  revisionId: string,
  file: Express.Multer.File,
) => {
  const staged = await stageNewsCoverBuffer(file);
  return prisma.newsCoverAsset.create({
    data: {
      revisionId,
      ...staged,
      role: "COVER",
      visibility: "STAGED",
      status: "STAGED",
    },
  });
};

const promoteStagedCover = async (cover: {
  storageKey: string;
  originalFilename: string;
}) => {
  await ensureStorageRoots();
  await fs.mkdir(publicNewsDir(), { recursive: true });
  const publicFilename = `${crypto.randomUUID()}${path.extname(cover.originalFilename).toLowerCase()}`;
  const publicPath = path.join(publicNewsDir(), publicFilename);
  await fs.copyFile(
    privateStagedNewsPath(path.basename(cover.storageKey)),
    publicPath,
  );
  return { publicFilename, publicPath };
};

export const updateNewsRevision = async (req: CmsRequest, res: Response) => {
  const revision = await prisma.newsRevision.findUnique({
    where: { id: req.params.revisionId },
  });
  if (!revision || revision.cancelledAt)
    throw new ApiError("NOT_FOUND", "Revision not found.", 404);
  if (
    revision.publicationStatus !== "DRAFT" &&
    revision.publicationStatus !== "REJECTED"
  )
    throw new ApiError("CONFLICT", "Only draft revisions can be updated.", 409);
  const fields = parseNewsFields(req.body);
  const updated = await prisma.newsRevision.update({
    where: { id: revision.id },
    data: {
      ...(fields.title
        ? { title: normalizeNewsText(fields.title, "title", 160) }
        : {}),
      ...(fields.excerpt !== undefined ? { excerpt: fields.excerpt } : {}),
      ...(fields.content !== undefined ? { content: fields.content } : {}),
      ...(fields.category !== undefined ? { category: fields.category } : {}),
      publicationStatus: "DRAFT",
    },
  });
  if (req.file) {
    await prisma.newsCoverAsset.updateMany({
      where: { revisionId: revision.id, status: "STAGED" },
      data: { status: "SUPERSEDED", supersededAt: new Date() },
    });
    await stageRevisionCover(revision.id, req.file);
    await audit(
      req.cmsSession!.cmsAccountId,
      "COVER_REPLACEMENT",
      revision.newsId,
    );
  }
  await audit(
    req.cmsSession!.cmsAccountId,
    "EDIT",
    revision.newsId,
    revision.publicationStatus,
    "DRAFT",
  );
  return sendSuccess(res, updated);
};

export const cancelNewsRevision = async (req: CmsRequest, res: Response) => {
  const revision = await prisma.newsRevision.findUnique({
    where: { id: req.params.revisionId },
  });
  if (!revision) throw new ApiError("NOT_FOUND", "Revision not found.", 404);
  if (!["DRAFT", "SUBMITTED", "APPROVED"].includes(revision.publicationStatus))
    throw new ApiError("CONFLICT", "Revision cannot be cancelled.", 409);
  const updated = await prisma.newsRevision.update({
    where: { id: revision.id },
    data: { cancelledAt: new Date(), publicationStatus: "ARCHIVED" },
  });
  await audit(
    req.cmsSession!.cmsAccountId,
    "CANCEL_REVISION",
    revision.newsId,
    revision.publicationStatus,
    "ARCHIVED",
  );
  return sendSuccess(res, updated);
};

export const transitionNewsRevision = async (
  req: CmsRequest,
  res: Response,
) => {
  const revision = await prisma.newsRevision.findUnique({
    where: { id: req.params.revisionId },
  });
  if (!revision || revision.cancelledAt)
    throw new ApiError("NOT_FOUND", "Revision not found.", 404);
  const to = req.body.status;
  if (!Object.values(PublicationStatus).includes(to))
    throw new ApiError("VALIDATION_ERROR", "Invalid News status.", 400, {
      status: ["Unsupported status"],
    });
  assertNewsTransition(
    revision.publicationStatus,
    to,
    req.body.rejectionReason,
  );
  if (
    to === "PUBLISHED" &&
    (!revision.excerpt || !revision.content || !revision.category)
  )
    throw new ApiError(
      "VALIDATION_ERROR",
      "Revision is incomplete for publishing.",
      400,
    );
  if (to !== "PUBLISHED") {
    const updated = await prisma.newsRevision.update({
      where: { id: revision.id },
      data: {
        publicationStatus: to,
        rejectionReason:
          to === "REJECTED"
            ? req.body.rejectionReason
            : revision.rejectionReason,
      },
    });
    await audit(
      req.cmsSession!.cmsAccountId,
      to,
      revision.newsId,
      revision.publicationStatus,
      to,
    );
    return sendSuccess(res, updated);
  }
  const cover = await prisma.newsCoverAsset.findFirst({
    where: { revisionId: revision.id, status: "STAGED" },
  });
  const promoted = cover ? await promoteStagedCover(cover) : null;
  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.news.update({
        where: { id: revision.newsId },
        data: {
          title: revision.title,
          slug: revision.slug,
          excerpt: revision.excerpt,
          content: sanitizeRichText(revision.content),
          category: revision.category,
          publicationStatus: "PUBLISHED",
          publishedAt: now,
        },
      });
      if (cover) {
        await tx.newsCoverAsset.updateMany({
          where: { newsId: revision.newsId, status: "PUBLIC" },
          data: { status: "SUPERSEDED", supersededAt: now },
        });
        await tx.newsCoverAsset.update({
          where: { id: cover.id },
          data: {
            newsId: revision.newsId,
            storageKey: `/uploads/news/${promoted!.publicFilename}`,
            status: "PUBLIC",
            visibility: "PUBLIC",
          },
        });
      }
      return tx.newsRevision.update({
        where: { id: revision.id },
        data: { publicationStatus: "PUBLISHED", publishedAt: now },
      });
    });
  } catch (error) {
    if (promoted) await fs.rm(promoted.publicPath, { force: true });
    throw error;
  }
  await audit(
    req.cmsSession!.cmsAccountId,
    "PUBLISHED",
    revision.newsId,
    revision.publicationStatus,
    "PUBLISHED",
  );
  return sendSuccess(res, updated);
};

export const updateNewsSlug = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  const nextSlug = newsSlug(normalizeNewsText(req.body.slug, "slug", 180));
  if (!nextSlug || nextSlug === news.slug) return sendSuccess(res, news);
  const existing = await prisma.news.findFirst({
    where: {
      OR: [{ slug: nextSlug }, { slugAliases: { some: { slug: nextSlug } } }],
    },
  });
  if (existing)
    throw new ApiError("CONFLICT", "Slug has already been used.", 409);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.newsSlugAlias.create({
      data: { slug: news.slug, newsId: news.id },
    });
    return tx.news.update({ where: { id: news.id }, data: { slug: nextSlug } });
  });
  await audit(req.cmsSession!.cmsAccountId, "SLUG_CHANGE", news.id);
  return sendSuccess(res, updated);
};

/*
 * Slot beranda (ADR 0012/0013): `featuredOrder` 1-3 hanya untuk berita terbit;
 * satu slot hanya diisi satu berita — slot yang sama dilepas otomatis dari
 * berita lain.
 */
export const setNewsFeaturedOrder = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news || news.deletedAt)
    throw new ApiError("NOT_FOUND", "News not found.", 404);
  const raw = req.body?.featuredOrder;
  const order = raw === null || raw === undefined ? null : Number(raw);
  if (order !== null && (!Number.isInteger(order) || order < 1 || order > 3))
    throw new ApiError(
      "VALIDATION_ERROR",
      "featuredOrder harus 1-3 atau null.",
      400,
    );
  if (order !== null && news.publicationStatus !== "PUBLISHED")
    throw new ApiError(
      "VALIDATION_ERROR",
      "Hanya berita terbit yang dapat menempati slot beranda.",
      400,
    );
  const updated = await prisma.$transaction(async (tx) => {
    if (order !== null) {
      await tx.news.updateMany({
        where: { featuredOrder: order, id: { not: news.id } },
        data: { featuredOrder: null },
      });
    }
    return tx.news.update({
      where: { id: news.id },
      data: { featuredOrder: order },
    });
  });
  await audit(req.cmsSession!.cmsAccountId, "FEATURED_ORDER", news.id);
  return sendSuccess(res, updated);
};

/*
 * Pratinjau terautentikasi Berita (#127).
 *
 * Berbeda dari endpoint publik `/:slug` yang hanya menyajikan `PUBLISHED`, di
 * sini pemanggil ber-sesi boleh membaca bentuk publik Berita yang belum terbit.
 * Sesi dan scope Komisariat tetap menjadi gerbangnya:
 *
 * - Admin Global: semua Berita (termasuk kanal GenBI Jatim tanpa Komisariat);
 * - sekretaris: hanya Berita Komisariatnya, termasuk draft rekan sekomisariat
 *   (daftar memang se-Komisariat) — tetapi `writeRights` menandai bahwa draft
 *   orang lain tidak dapat dia ubah/ajukan, jadi pratinjau tidak memberi
 *   kesan kepemilikan palsu.
 *
 * Tanggapannya `private, no-store` (dipasang `requireCmsSession`), tidak masuk
 * sitemap, dan tidak pernah menandai Berita belum terbit sebagai terbit.
 */
export const previewNews = async (req: CmsRequest, res: Response) => {
  /*
   * Pratinjau TIDAK memakai `includePublic` (yang hanya mengambil aset
   * berstatus PUBLIC). Draft menyimpan covernya sebagai STAGED, jadi memakai
   * filter publik akan menampilkan pratinjau tanpa gambar sama sekali dan
   * menyesatkan operator. Aset SUPERSEDED tetap dibuang karena sudah digantikan.
   */
  const news = await prisma.news.findUnique({
    where: { id: req.params.id },
    include: {
      coverAssets: { where: { status: { not: "SUPERSEDED" } } },
      commissariat: { select: { name: true, slug: true } },
    },
  });
  if (!news || news.deletedAt)
    throw new ApiError("NOT_FOUND", "News not found.", 404);
  assertNewsScope(req, news);
  /*
   * Aset berstatus STAGED belum punya URL publik — berkasnya masih di area
   * privat dan baru disalin ke publik saat terbit. Pratinjau tetap menampilkan
   * slotnya (supaya operator melihat gambar yang akan muncul), tetapi sebagai
   * entri `null` yang dirender komponen galeri bersama sebagai "gambar privat",
   * bukan sebagai URL tebakan.
   */
  const assets = orderNewsAssets(news.coverAssets);
  const images = assets.map((asset) =>
    asset.status === "STAGED" ? null : asset.storageKey,
  );
  return sendSuccess(res, {
    ...publicProjection({ ...news, coverAssets: assets }),
    coverImage: images[0] ?? null,
    images,
    isPreview: true,
    publicationStatus: news.publicationStatus,
    rejectionReason: news.rejectionReason,
    updatedAt: news.updatedAt,
    commissariat: news.commissariat ?? null,
    writeRights: newsWriteRights(req, news),
  });
};

/*
 * Klaim transisi Berita tanpa membuka DB: bentuk `updateMany` yang dipakai
 * controller. `where` memuat status yang diharapkan sehingga DUA admin yang
 * menekan tombol bersamaan tidak bisa sama-sama menang — klik kedua membaca
 * status yang sudah berubah dan menghasilkan count 0, bukan penerbitan ganda.
 * Diekspor agar kontraknya bisa diuji tanpa database (approval-concurrency).
 */
export const buildNewsStatusClaim = (input: {
  newsId: string;
  expectedStatus: PublicationStatus;
  nextStatus: PublicationStatus;
  rejectionReason?: string | null;
  publishedAt?: Date | null;
}) => ({
  where: {
    id: input.newsId,
    publicationStatus: input.expectedStatus,
    deletedAt: null,
  },
  data: {
    publicationStatus: input.nextStatus,
    ...(input.nextStatus === "REJECTED"
      ? { rejectionReason: input.rejectionReason ?? null }
      : {}),
    ...(input.publishedAt !== undefined
      ? { publishedAt: input.publishedAt }
      : {}),
  },
});

/*
 * Konflik dua reviewer: status sudah bukan lagi yang dibaca controller.
 * Selalu dibaca ulang supaya pesannya menyebut keadaan terbaru — bukan
 * mengklaim sukses padahal tidak ada baris yang berubah.
 */
const newsTransitionConflict = async (newsId: string, to: PublicationStatus) => {
  const current = await prisma.news.findUnique({
    where: { id: newsId },
    select: { publicationStatus: true },
  });
  const state = current
    ? `status terbaru ${current.publicationStatus}`
    : "record sudah tidak tersedia";
  return new ApiError(
    "CONFLICT",
    `Transisi ke ${to} dibatalkan: Berita sudah diproses reviewer lain (${state}). Muat ulang antrean persetujuan.`,
    409,
  );
};

export const transitionNews = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  const to = req.body.status;
  if (!Object.values(PublicationStatus).includes(to))
    throw new ApiError("VALIDATION_ERROR", "Invalid News status.", 400, {
      status: ["Unsupported status"],
    });
  assertNewsScope(req, news);
  assertNewsRoleTransition(
    req.cmsSession!.cmsAccount.role,
    news.publicationStatus,
    to,
    req.body.rejectionReason,
  );
  /*
   * Sekretaris hanya boleh mengajukan draft yang dia tulis sendiri. Penjaga
   * peran di atas sudah menolak target non-pengajuan, jadi pesan kepemilikan di
   * sini khusus untuk pengajuan draft akun lain pada Komisariat yang sama.
   */
  assertNewsWriteAccess(req, news);
  const stagedAssets = await prisma.newsCoverAsset.findMany({
    where: { newsId: news.id, status: "STAGED" },
    orderBy: { createdAt: "asc" },
  });
  const activeCover = stagedAssets.find((asset) => asset.role === "COVER");
  /*
   * Terbit ulang setelah "tarik ke draft" boleh memakai cover publik yang
   * sudah ada (tidak wajib mengunggah cover baru); draft yang belum pernah
   * punya cover tetap ditolak.
   */
  const publicCoverCount =
    activeCover === undefined
      ? await prisma.newsCoverAsset.count({
          where: { newsId: news.id, role: "COVER", status: "PUBLIC" },
        })
      : 0;
  if (
    to === "PUBLISHED" &&
    (!news.excerpt ||
      !news.content ||
      !news.category ||
      (!activeCover && publicCoverCount === 0))
  )
    throw new ApiError(
      "VALIDATION_ERROR",
      "News is incomplete for publishing.",
      400,
    );
  if (to === "PUBLISHED") {
    await ensureStorageRoots();
    await fs.mkdir(publicNewsDir(), { recursive: true });
    const promoted: Array<{
      id: string;
      publicPath: string;
      publicKey: string;
    }> = [];
    let conflict: ApiError | null = null;
    try {
      for (const asset of stagedAssets) {
        const publicFilename = `${crypto.randomUUID()}${path.extname(asset.originalFilename).toLowerCase()}`;
        const publicPath = path.join(publicNewsDir(), publicFilename);
        await fs.copyFile(
          privateStagedNewsPath(path.basename(asset.storageKey)),
          publicPath,
        );
        promoted.push({
          id: asset.id,
          publicPath,
          publicKey: `/uploads/news/${publicFilename}`,
        });
      }
      const updated = await prisma.$transaction(async (tx) => {
        /*
         * Klaim status dulu dengan conditional update: hanya pemegang status
         * APPROVED yang boleh menerbitkan. Kalah balapan = count 0 dan seluruh
         * transaksi dibatalkan, jadi tidak ada aset yang dipromosikan atau
         * status tersangkut.
         */
        const claim = await tx.news.updateMany(
          buildNewsStatusClaim({
            newsId: news.id,
            expectedStatus: "APPROVED",
            nextStatus: "PUBLISHED",
            publishedAt: new Date(),
          }),
        );
        if (claim.count !== 1) {
          conflict = await newsTransitionConflict(news.id, to);
          throw conflict;
        }
        for (const item of promoted) {
          await tx.newsCoverAsset.updateMany({
            where: {
              id: item.id,
              newsId: news.id,
              status: "STAGED",
            },
            data: {
              storageKey: item.publicKey,
              visibility: "PUBLIC",
              status: "PUBLIC",
            },
          });
        }
        /*
         * APPROVED -> PUBLISHED konsisten: konten disanitasi bersamaan dengan
         * status supaya tidak ada baris yang tertinggal setengah terbit.
         */
        await tx.news.update({
          where: { id: news.id },
          data: { content: sanitizeRichText(news.content) },
        });
        await tx.auditEvent.create({
          data: {
            cmsAccountId: req.cmsSession!.cmsAccount.id,
            action: to,
            entity: "NEWS",
            entityId: news.id,
            oldStatus: news.publicationStatus,
            newStatus: to,
          },
        });
        return tx.news.findUniqueOrThrow({ where: { id: news.id } });
      });
      return sendSuccess(res, updated);
    } catch (error) {
      /*
       * Urutan penting: kalah klaim status berarti tidak ada status yang
       * berubah, jadi berkas promosi dibersihkan lalu konflik yang dilempar
       * membawa penyebab aslinya (bukan error filesystem).
       */
      await Promise.all(
        promoted.map((item) => fs.rm(item.publicPath, { force: true })),
      );
      if (conflict) throw conflict;
      throw error;
    }
  }
  const claim = await prisma.news.updateMany(
    buildNewsStatusClaim({
      newsId: news.id,
      expectedStatus: news.publicationStatus,
      nextStatus: to,
      rejectionReason:
        to === "REJECTED" ? req.body.rejectionReason : news.rejectionReason,
      publishedAt:
        to === "DRAFT"
          ? null
          : to === "PUBLISHED"
            ? new Date()
            : news.publishedAt,
    }),
  );
  if (claim.count !== 1) throw await newsTransitionConflict(news.id, to);
  await prisma.auditEvent.create({
    data: {
      cmsAccountId: req.cmsSession!.cmsAccount.id,
      action: to,
      entity: "NEWS",
      entityId: news.id,
      oldStatus: news.publicationStatus,
      newStatus: to,
    },
  });
  return sendSuccess(
    res,
    await prisma.news.findUniqueOrThrow({ where: { id: news.id } }),
  );
};

/*
 * Jalur penerbitan Berita dalam SATU keputusan.
 *
 * `expectedStatuses` menentukan status yang boleh diklaim. Dipakai oleh
 * `publishNews` dengan SUBMITTED + APPROVED, sehingga keputusan
 * "Setujui & terbitkan" tidak pernah menyisakan pengajuan tersangkut di
 * APPROVED bila langkah berikutnya gagal. `where` memuat status yang
 * diharapkan sehingga klik ganda / dua admin bersamaan menghasilkan count 0.
 */
const runNewsPublish = async (
  req: CmsRequest,
  res: Response,
  expectedStatuses: PublicationStatus[],
) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news || news.deletedAt) throw new ApiError("NOT_FOUND", "News not found.", 404);
  assertNewsScope(req, news);
  if (req.cmsSession!.cmsAccount.role !== "ADMIN_GLOBAL")
    throw new ApiError(
      "FORBIDDEN",
      "Only the publisher can move News to this status.",
      403,
    );
  if (!expectedStatuses.includes(news.publicationStatus))
    throw await newsTransitionConflict(news.id, "PUBLISHED");

  const stagedAssets = await prisma.newsCoverAsset.findMany({
    where: { newsId: news.id, status: "STAGED" },
    orderBy: { createdAt: "asc" },
  });
  const activeCover = stagedAssets.find((asset) => asset.role === "COVER");
  const publicCoverCount =
    activeCover === undefined
      ? await prisma.newsCoverAsset.count({
          where: { newsId: news.id, role: "COVER", status: "PUBLIC" },
        })
      : 0;
  if (
    !news.excerpt ||
    !news.content ||
    !news.category ||
    (!activeCover && publicCoverCount === 0)
  )
    throw new ApiError(
      "VALIDATION_ERROR",
      "News is incomplete for publishing.",
      400,
    );

  await ensureStorageRoots();
  await fs.mkdir(publicNewsDir(), { recursive: true });
  const promoted: Array<{ id: string; publicPath: string; publicKey: string }> = [];
  let conflict: ApiError | null = null;
  try {
    for (const asset of stagedAssets) {
      const publicFilename = `${crypto.randomUUID()}${path.extname(asset.originalFilename).toLowerCase()}`;
      const publicPath = path.join(publicNewsDir(), publicFilename);
      await fs.copyFile(
        privateStagedNewsPath(path.basename(asset.storageKey)),
        publicPath,
      );
      promoted.push({
        id: asset.id,
        publicPath,
        publicKey: `/uploads/news/${publicFilename}`,
      });
    }
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.news.updateMany({
        where: {
          id: news.id,
          publicationStatus: { in: expectedStatuses },
          deletedAt: null,
        },
        data: { publicationStatus: "PUBLISHED", publishedAt: new Date() },
      });
      if (claim.count !== 1) {
        conflict = await newsTransitionConflict(news.id, "PUBLISHED");
        throw conflict;
      }
      for (const item of promoted) {
        await tx.newsCoverAsset.updateMany({
          where: { id: item.id, newsId: news.id, status: "STAGED" },
          data: {
            storageKey: item.publicKey,
            visibility: "PUBLIC",
            status: "PUBLIC",
          },
        });
      }
      await tx.news.update({
        where: { id: news.id },
        data: { content: sanitizeRichText(news.content) },
      });
      await tx.auditEvent.create({
        data: {
          cmsAccountId: req.cmsSession!.cmsAccount.id,
          action: "PUBLISHED",
          entity: "NEWS",
          entityId: news.id,
          oldStatus: news.publicationStatus,
          newStatus: "PUBLISHED",
        },
      });
      return tx.news.findUniqueOrThrow({ where: { id: news.id } });
    });
    return sendSuccess(res, updated);
  } catch (error) {
    await Promise.all(promoted.map((item) => fs.rm(item.publicPath, { force: true })));
    if (conflict) throw conflict;
    throw error;
  }
};

/** Keputusan review "Setujui & terbitkan": SUBMITTED/APPROVED → PUBLISHED. */
export const publishNews = async (req: CmsRequest, res: Response) =>
  runNewsPublish(req, res, ["SUBMITTED", "APPROVED"]);

export const addNewsGalleryAsset = async (req: CmsRequest, res: Response) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news || news.deletedAt)
    throw new ApiError("NOT_FOUND", "News not found.", 404);
  if (!req.file)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Berkas tidak ditemukan pada permintaan.",
      400,
    );
  const gallery = await activeGalleryAssets(news.id);
  if (gallery.length >= NEWS_GALLERY_LIMIT)
    throw new ApiError(
      "VALIDATION_ERROR",
      `Galeri maksimal ${NEWS_GALLERY_LIMIT} gambar pendukung.`,
      400,
    );
  const nextOrder = gallery.length
    ? Math.max(...gallery.map((asset) => asset.sortOrder)) + 1
    : 1;
  const isPublished = news.publicationStatus === "PUBLISHED";
  const stored = isPublished
    ? await savePublicNewsAssetBuffer(req.file)
    : await stageNewsCoverBuffer(req.file);
  const asset = await prisma.newsCoverAsset.create({
    data: {
      ...stored,
      newsId: news.id,
      role: "GALLERY",
      sortOrder: nextOrder,
      visibility: isPublished ? "PUBLIC" : "STAGED",
      status: isPublished ? "PUBLIC" : "STAGED",
    },
  });
  await audit(req.cmsSession!.cmsAccountId, "GALLERY_ADD", news.id);
  return sendSuccess(res, asset);
};

export const orderNewsGalleryAssets = async (
  req: CmsRequest,
  res: Response,
) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  const ids = req.body?.assetIds;
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string"))
    throw new ApiError(
      "VALIDATION_ERROR",
      "assetIds harus berupa daftar id.",
      400,
    );
  const gallery = await activeGalleryAssets(news.id);
  const galleryIds = new Set(gallery.map((asset) => asset.id));
  if (ids.length !== gallery.length || ids.some((id) => !galleryIds.has(id)))
    throw new ApiError(
      "VALIDATION_ERROR",
      "assetIds harus memuat tepat semua gambar galeri berita ini.",
      400,
    );
  await prisma.$transaction(
    ids.map((id, index) =>
      prisma.newsCoverAsset.update({
        where: { id },
        data: { sortOrder: index },
      }),
    ),
  );
  await audit(req.cmsSession!.cmsAccountId, "GALLERY_ORDER", news.id);
  return sendSuccess(res, await activeGalleryAssets(news.id));
};

export const deleteNewsGalleryAsset = async (
  req: CmsRequest,
  res: Response,
) => {
  const news = await prisma.news.findUnique({ where: { id: req.params.id } });
  if (!news) throw new ApiError("NOT_FOUND", "News not found.", 404);
  const asset = await prisma.newsCoverAsset.findFirst({
    where: { id: req.params.assetId, newsId: news.id, role: "GALLERY" },
  });
  if (!asset) throw new ApiError("NOT_FOUND", "Gallery asset not found.", 404);
  await removeNewsAssetFile(asset.storageKey);
  await prisma.newsCoverAsset.delete({ where: { id: asset.id } });
  await audit(req.cmsSession!.cmsAccountId, "GALLERY_DELETE", news.id);
  return sendSuccess(res, { id: asset.id });
};
