import { CmsRole, PublicationStatus } from "@prisma/client";
import { ApiError } from "../lib/api-error";

/*
 * Berita TIDAK dibatasi Periode (spec bagian 12, ADR 0016 tetap). Modul ini
 * sengaja tidak pernah memanggil `period-lifecycle.service`: akun ACTIVE yang
 * periode penugasannya sudah ditutup tetap boleh menulis Berita, dan penutupan
 * Periode tidak boleh diam-diam mematikan akun. Yang menjadi gerbang hanyalah
 * status akun ACTIVE, validitas sesi (middleware sesi), dan scope Komisariat.
 */

/** Pemilik keputusan tulis Berita. */
export type NewsOwnership = {
  role: CmsRole;
  /** Akun CMS yang terautentikasi (bukan identitas orang di balik akun jabatan). */
  accountId: string;
  /** Akun penulis yang tersimpan di baris Berita; `null` untuk baris legacy. */
  authorAccountId: string | null;
};

/** Hasil pemeriksaan hak tulis + alasan yang bisa ditampilkan ke operator. */
export type NewsWriteRights = {
  canEdit: boolean;
  /**
   * `null` berarti hak tulis tidak dibatasi kepemilikan penulis (Admin Global).
   * Selain itu: `OWNER` (akun ini penulisnya), `FOREIGN_AUTHOR` (draft akun lain
   * pada Komisariat yang sama), atau `LEGACY_UNOWNED` (baris lama tanpa
   * `authorAccountId`).
   */
  reason: "OWNER" | "FOREIGN_AUTHOR" | "LEGACY_UNOWNED" | null;
};

/**
 * Aturan kepemilikan penulis Berita.
 *
 * Admin Global tetap memegang pengelolaan penuh (termasuk penerbitan langsung).
 * Sekretaris hanya boleh mengubah/mengajukan draft yang DIA tulis: satu
 * Komisariat saja tidak memberi hak tulis atas draft akun lain. Baris legacy
 * dengan `authorAccountId` null tidak ditebak pemiliknya — hak tulisnya
 * dikembalikan ke Admin Global supaya draft lama tidak terbuka untuk semua
 * akun sekretaris, dan juga tidak menghilang dari daftar.
 */
export const resolveNewsWriteRights = (input: NewsOwnership): NewsWriteRights => {
  if (input.role === CmsRole.ADMIN_GLOBAL) return { canEdit: true, reason: null };
  if (input.authorAccountId === null) return { canEdit: false, reason: "LEGACY_UNOWNED" };
  return input.authorAccountId === input.accountId
    ? { canEdit: true, reason: "OWNER" }
    : { canEdit: false, reason: "FOREIGN_AUTHOR" };
};

/**
 * Penjaga jalur tulis Berita: dipanggil sebelum perubahan draft/pengajuan.
 * Pesannya menyebut sebabnya supaya UI tidak menampilkan kegagalan senyap.
 */
export const assertNewsWriteOwnership = (input: NewsOwnership) => {
  const rights = resolveNewsWriteRights(input);
  if (rights.canEdit) return rights;
  if (rights.reason === "LEGACY_UNOWNED")
    throw new ApiError(
      "FORBIDDEN",
      "Berita lama ini belum punya pemilik akun yang tercatat, jadi hanya Admin Global yang dapat mengubahnya. Laporkan ke Admin Global untuk menetapkan pemiliknya.",
      403,
    );
  throw new ApiError(
    "FORBIDDEN",
    "Berita ini milik akun lain pada Komisariat yang sama. Anda hanya dapat mengubah dan mengajukan Berita yang Anda tulis sendiri.",
    403,
  );
};

const transitions: Record<PublicationStatus, PublicationStatus[]> = {
  DRAFT: ["SUBMITTED"],
  SUBMITTED: ["APPROVED", "REJECTED"],
  APPROVED: ["PUBLISHED"],
  PUBLISHED: ["DRAFT", "ARCHIVED"],
  REJECTED: ["DRAFT"],
  ARCHIVED: [],
};

export const assertNewsTransition = (
  from: PublicationStatus,
  to: PublicationStatus,
  reason?: string | null,
) => {
  if (!transitions[from].includes(to))
    throw new ApiError(
      "CONFLICT",
      `Cannot transition News from ${from} to ${to}.`,
      409,
    );
  if (to === "REJECTED" && !reason?.trim())
    throw new ApiError(
      "VALIDATION_ERROR",
      "Rejection reason is required.",
      400,
      { rejectionReason: ["Required"] },
    );
};

/**
 * Transisi yang boleh dijalankan per peran (ADR 0016): admin global
 * menjalankan seluruh lifecycle; sekretaris hanya mengajukan
 * (DRAFT -> SUBMITTED). Persetujuan dan penerbitan tetap milik admin global.
 */
export const assertNewsRoleTransition = (
  role: CmsRole,
  from: PublicationStatus,
  to: PublicationStatus,
  reason?: string | null,
) => {
  assertNewsTransition(from, to, reason);
  if (role !== CmsRole.ADMIN_GLOBAL && to !== "SUBMITTED")
    throw new ApiError(
      "FORBIDDEN",
      "Only the publisher can move News to this status.",
      403,
    );
};

/**
 * Nama penerbit Berita (field `author`): isian penginput bila ada; selain itu
 * nama orang pada akun untuk sekretaris, atau kanal "GenBI Jatim" untuk admin
 * global. Isian dinormalisasi seperti teks Berita lain (tanpa HTML).
 */
export const resolveNewsAuthor = (
  provided: string | undefined,
  role: CmsRole,
  accountName?: string | null,
) => {
  if (provided !== undefined) return normalizeNewsText(provided, "author", 120);
  if (role === CmsRole.ADMIN_GLOBAL) return "GenBI Jatim";
  const name = typeof accountName === "string" ? accountName.trim() : "";
  return name.length > 0 ? name : "GenBI Jatim";
};

export const normalizeNewsText = (
  value: unknown,
  field: string,
  max: number,
) => {
  if (typeof value !== "string")
    throw new ApiError("VALIDATION_ERROR", `${field} must be text.`, 400);
  if (/<[^>]+>/.test(value))
    throw new ApiError(
      "VALIDATION_ERROR",
      `${field} must be plain text.`,
      400,
      { [field]: ["HTML_NOT_ALLOWED"] },
    );
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > max)
    throw new ApiError("VALIDATION_ERROR", `${field} is invalid.`, 400, {
      [field]: [`Must be 1-${max} characters`],
    });
  return normalized;
};

export const newsSlug = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 180);
