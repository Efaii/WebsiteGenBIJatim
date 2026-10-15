"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.newsSlug = exports.normalizeNewsText = exports.resolveNewsAuthor = exports.assertNewsRoleTransition = exports.assertNewsTransition = exports.assertNewsWriteOwnership = exports.resolveNewsWriteRights = void 0;
const client_1 = require("@prisma/client");
const api_error_1 = require("../lib/api-error");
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
const resolveNewsWriteRights = (input) => {
    if (input.role === client_1.CmsRole.ADMIN_GLOBAL)
        return { canEdit: true, reason: null };
    if (input.authorAccountId === null)
        return { canEdit: false, reason: "LEGACY_UNOWNED" };
    return input.authorAccountId === input.accountId
        ? { canEdit: true, reason: "OWNER" }
        : { canEdit: false, reason: "FOREIGN_AUTHOR" };
};
exports.resolveNewsWriteRights = resolveNewsWriteRights;
/**
 * Penjaga jalur tulis Berita: dipanggil sebelum perubahan draft/pengajuan.
 * Pesannya menyebut sebabnya supaya UI tidak menampilkan kegagalan senyap.
 */
const assertNewsWriteOwnership = (input) => {
    const rights = (0, exports.resolveNewsWriteRights)(input);
    if (rights.canEdit)
        return rights;
    if (rights.reason === "LEGACY_UNOWNED")
        throw new api_error_1.ApiError("FORBIDDEN", "Berita lama ini belum punya pemilik akun yang tercatat, jadi hanya Admin Global yang dapat mengubahnya. Laporkan ke Admin Global untuk menetapkan pemiliknya.", 403);
    throw new api_error_1.ApiError("FORBIDDEN", "Berita ini milik akun lain pada Komisariat yang sama. Anda hanya dapat mengubah dan mengajukan Berita yang Anda tulis sendiri.", 403);
};
exports.assertNewsWriteOwnership = assertNewsWriteOwnership;
const transitions = {
    DRAFT: ["SUBMITTED"],
    SUBMITTED: ["APPROVED", "REJECTED"],
    APPROVED: ["PUBLISHED"],
    PUBLISHED: ["DRAFT", "ARCHIVED"],
    REJECTED: ["DRAFT"],
    ARCHIVED: [],
};
const assertNewsTransition = (from, to, reason) => {
    if (!transitions[from].includes(to))
        throw new api_error_1.ApiError("CONFLICT", `Cannot transition News from ${from} to ${to}.`, 409);
    if (to === "REJECTED" && !reason?.trim())
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Rejection reason is required.", 400, { rejectionReason: ["Required"] });
};
exports.assertNewsTransition = assertNewsTransition;
/**
 * Transisi yang boleh dijalankan per peran (ADR 0016): admin global
 * menjalankan seluruh lifecycle; sekretaris hanya mengajukan
 * (DRAFT -> SUBMITTED). Persetujuan dan penerbitan tetap milik admin global.
 */
const assertNewsRoleTransition = (role, from, to, reason) => {
    (0, exports.assertNewsTransition)(from, to, reason);
    if (role !== client_1.CmsRole.ADMIN_GLOBAL && to !== "SUBMITTED")
        throw new api_error_1.ApiError("FORBIDDEN", "Only the publisher can move News to this status.", 403);
};
exports.assertNewsRoleTransition = assertNewsRoleTransition;
/**
 * Nama penerbit Berita (field `author`): isian penginput bila ada; selain itu
 * nama orang pada akun untuk sekretaris, atau kanal "GenBI Jatim" untuk admin
 * global. Isian dinormalisasi seperti teks Berita lain (tanpa HTML).
 */
const resolveNewsAuthor = (provided, role, accountName) => {
    if (provided !== undefined)
        return (0, exports.normalizeNewsText)(provided, "author", 120);
    if (role === client_1.CmsRole.ADMIN_GLOBAL)
        return "GenBI Jatim";
    const name = typeof accountName === "string" ? accountName.trim() : "";
    return name.length > 0 ? name : "GenBI Jatim";
};
exports.resolveNewsAuthor = resolveNewsAuthor;
const normalizeNewsText = (value, field, max) => {
    if (typeof value !== "string")
        throw new api_error_1.ApiError("VALIDATION_ERROR", `${field} must be text.`, 400);
    if (/<[^>]+>/.test(value))
        throw new api_error_1.ApiError("VALIDATION_ERROR", `${field} must be plain text.`, 400, { [field]: ["HTML_NOT_ALLOWED"] });
    const normalized = value.replace(/\s+/g, " ").trim();
    if (!normalized || normalized.length > max)
        throw new api_error_1.ApiError("VALIDATION_ERROR", `${field} is invalid.`, 400, {
            [field]: [`Must be 1-${max} characters`],
        });
    return normalized;
};
exports.normalizeNewsText = normalizeNewsText;
const newsSlug = (title) => title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 180);
exports.newsSlug = newsSlug;
