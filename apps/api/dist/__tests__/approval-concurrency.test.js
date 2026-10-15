"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const v1_news_controller_1 = require("../controllers/v1-news.controller");
const news_lifecycle_1 = require("../domain/news-lifecycle");
/*
 * Uji kontrak permukaan tanpa DB nyata (mengikuti pola
 * membership-import-lifecycle): `buildNewsStatusClaim` menghasilkan bentuk
 * `updateMany` yang memuat status yang diharapkan. Simulasi di bawah meniru
 * semantik conditional update MySQL — klaim yang statusnya sudah berubah
 * menghasilkan count 0, bukan menimpa baris.
 *
 * `transitionNews` sengaja diimpor supaya kontrak yang diuji terbukti milik
 * controller produksi (bukan helper lepas), bukan untuk memanggilnya.
 */
void v1_news_controller_1.transitionNews;
const matchesWhere = (row, where) => row.id === where.id &&
    row.publicationStatus === where.publicationStatus &&
    row.deletedAt === where.deletedAt;
const applyClaim = (row, claim) => {
    if (!matchesWhere(row, claim.where))
        return { count: 0 };
    row.publicationStatus = claim.data.publicationStatus;
    if (claim.data.rejectionReason !== undefined)
        row.rejectionReason = claim.data.rejectionReason ?? null;
    if (claim.data.publishedAt !== undefined)
        row.publishedAt = claim.data.publishedAt ?? null;
    return { count: 1 };
};
const row = (status) => ({
    id: "news-1",
    publicationStatus: status,
    deletedAt: null,
    rejectionReason: null,
    publishedAt: null,
});
const approveClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "SUBMITTED",
    nextStatus: "APPROVED",
});
const publishClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "APPROVED",
    nextStatus: "PUBLISHED",
    publishedAt: new Date("2026-10-11T00:00:00.000Z"),
});
// Klaim hanya menang atas baris dengan status yang diharapkan dan belum dihapus.
strict_1.default.deepEqual(approveClaim.where, {
    id: "news-1",
    publicationStatus: "SUBMITTED",
    deletedAt: null,
});
strict_1.default.equal(approveClaim.data.publicationStatus, "APPROVED");
// Dua admin menekan "Setujui" hampir bersamaan: hanya satu yang mengubah baris.
const raceRow = row("SUBMITTED");
strict_1.default.equal(applyClaim(raceRow, approveClaim).count, 1);
strict_1.default.equal(raceRow.publicationStatus, "APPROVED");
strict_1.default.equal(applyClaim(raceRow, approveClaim).count, 0);
strict_1.default.equal(raceRow.publicationStatus, "APPROVED", "klik kedua tidak boleh mengubah status lagi");
// Klik ganda pada penerbitan: yang kedua juga count 0, bukan terbit dua kali.
strict_1.default.equal(applyClaim(raceRow, publishClaim).count, 1);
strict_1.default.equal(raceRow.publicationStatus, "PUBLISHED");
strict_1.default.equal(applyClaim(raceRow, publishClaim).count, 0);
strict_1.default.equal(raceRow.publicationStatus, "PUBLISHED");
// Terbit tidak boleh melompat dari SUBMITTED (APPROVED wajib lebih dulu).
const notApproved = row("SUBMITTED");
strict_1.default.equal(applyClaim(notApproved, publishClaim).count, 0);
strict_1.default.equal(notApproved.publicationStatus, "SUBMITTED");
/*
 * Dua tahap APPROVED lalu PUBLISHED tidak meninggalkan status antara yang
 * tersangkut: setelah APPROVED, percobaan terbit yang gagal karena status
 * sudah berubah tidak mengubah apa pun, dan percobaan yang sah tetap bisa
 * melangkah APPROVED -> PUBLISHED.
 */
const twoStep = row("SUBMITTED");
strict_1.default.equal(applyClaim(twoStep, approveClaim).count, 1);
strict_1.default.equal(twoStep.publicationStatus, "APPROVED");
// Reviewer lain sudah menerbitkan lebih dulu.
const publishByOther = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "APPROVED",
    nextStatus: "PUBLISHED",
    publishedAt: new Date("2026-10-12T00:00:00.000Z"),
});
strict_1.default.equal(applyClaim(twoStep, publishByOther).count, 1);
strict_1.default.equal(twoStep.publicationStatus, "PUBLISHED");
// Percobaan stale (masih mengira APPROVED) tidak menggandakan penerbitan.
strict_1.default.equal(applyClaim(twoStep, publishClaim).count, 0);
strict_1.default.equal(twoStep.publicationStatus, "PUBLISHED");
strict_1.default.equal(twoStep.publishedAt?.toISOString(), "2026-10-12T00:00:00.000Z", "penerbitan ganda tidak boleh menimpa publishedAt");
// Setelah gagal terbit di tengah proses, APPROVED tetap keadaan yang bisa
// dilanjutkan: retry sah berakhir PUBLISHED, bukan status tersangkut.
const resumable = row("SUBMITTED");
strict_1.default.equal(applyClaim(resumable, approveClaim).count, 1);
strict_1.default.equal(applyClaim(resumable, publishClaim).count, 1);
strict_1.default.equal(resumable.publicationStatus, "PUBLISHED");
// Penolakan wajib membawa catatan dan hanya berlaku dari SUBMITTED.
const rejectClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "SUBMITTED",
    nextStatus: "REJECTED",
    rejectionReason: "Perlu koreksi data",
});
strict_1.default.equal(rejectClaim.data.rejectionReason, "Perlu koreksi data");
const rejected = row("SUBMITTED");
strict_1.default.equal(applyClaim(rejected, rejectClaim).count, 1);
strict_1.default.equal(rejected.publicationStatus, "REJECTED");
strict_1.default.equal(rejected.rejectionReason, "Perlu koreksi data");
strict_1.default.equal(applyClaim(rejected, approveClaim).count, 0);
// Transisi non-penolakan tidak menyentuh catatan penolakan yang sudah ada.
const archivedClaim = (0, v1_news_controller_1.buildNewsStatusClaim)({
    newsId: "news-1",
    expectedStatus: "PUBLISHED",
    nextStatus: "ARCHIVED",
});
strict_1.default.equal("rejectionReason" in archivedClaim.data, false);
strict_1.default.equal("publishedAt" in archivedClaim.data, false);
// Aturan peran dan lifecycle yang ada tidak berubah.
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsRoleTransition)("ADMIN_GLOBAL", "APPROVED", "PUBLISHED"));
strict_1.default.doesNotThrow(() => (0, news_lifecycle_1.assertNewsRoleTransition)("ADMIN_GLOBAL", "SUBMITTED", "APPROVED"));
strict_1.default.throws(() => (0, news_lifecycle_1.assertNewsRoleTransition)("SEKRETARIS_UMUM", "APPROVED", "PUBLISHED"));
console.log("approval-concurrency: ok");
