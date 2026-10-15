import assert from "node:assert/strict";
import { PublicationStatus } from "@prisma/client";
import {
  buildNewsStatusClaim,
  transitionNews,
} from "../controllers/v1-news.controller";
import { assertNewsRoleTransition } from "../domain/news-lifecycle";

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
void transitionNews;

type NewsRow = {
  id: string;
  publicationStatus: PublicationStatus;
  deletedAt: Date | null;
  rejectionReason: string | null;
  publishedAt: Date | null;
};

type Claim = ReturnType<typeof buildNewsStatusClaim>;

const matchesWhere = (row: NewsRow, where: Claim["where"]) =>
  row.id === where.id &&
  row.publicationStatus === where.publicationStatus &&
  row.deletedAt === where.deletedAt;

const applyClaim = (row: NewsRow, claim: Claim) => {
  if (!matchesWhere(row, claim.where)) return { count: 0 };
  row.publicationStatus = claim.data.publicationStatus;
  if (claim.data.rejectionReason !== undefined)
    row.rejectionReason = claim.data.rejectionReason ?? null;
  if (claim.data.publishedAt !== undefined)
    row.publishedAt = claim.data.publishedAt ?? null;
  return { count: 1 };
};

const row = (status: PublicationStatus): NewsRow => ({
  id: "news-1",
  publicationStatus: status,
  deletedAt: null,
  rejectionReason: null,
  publishedAt: null,
});

const approveClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "SUBMITTED",
  nextStatus: "APPROVED",
});

const publishClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "APPROVED",
  nextStatus: "PUBLISHED",
  publishedAt: new Date("2026-10-11T00:00:00.000Z"),
});

// Klaim hanya menang atas baris dengan status yang diharapkan dan belum dihapus.
assert.deepEqual(approveClaim.where, {
  id: "news-1",
  publicationStatus: "SUBMITTED",
  deletedAt: null,
});
assert.equal(approveClaim.data.publicationStatus, "APPROVED");

// Dua admin menekan "Setujui" hampir bersamaan: hanya satu yang mengubah baris.
const raceRow = row("SUBMITTED");
assert.equal(applyClaim(raceRow, approveClaim).count, 1);
assert.equal(raceRow.publicationStatus, "APPROVED");
assert.equal(applyClaim(raceRow, approveClaim).count, 0);
assert.equal(
  raceRow.publicationStatus,
  "APPROVED",
  "klik kedua tidak boleh mengubah status lagi",
);

// Klik ganda pada penerbitan: yang kedua juga count 0, bukan terbit dua kali.
assert.equal(applyClaim(raceRow, publishClaim).count, 1);
assert.equal(raceRow.publicationStatus, "PUBLISHED");
assert.equal(applyClaim(raceRow, publishClaim).count, 0);
assert.equal(raceRow.publicationStatus, "PUBLISHED");

// Terbit tidak boleh melompat dari SUBMITTED (APPROVED wajib lebih dulu).
const notApproved = row("SUBMITTED");
assert.equal(applyClaim(notApproved, publishClaim).count, 0);
assert.equal(notApproved.publicationStatus, "SUBMITTED");

/*
 * Dua tahap APPROVED lalu PUBLISHED tidak meninggalkan status antara yang
 * tersangkut: setelah APPROVED, percobaan terbit yang gagal karena status
 * sudah berubah tidak mengubah apa pun, dan percobaan yang sah tetap bisa
 * melangkah APPROVED -> PUBLISHED.
 */
const twoStep = row("SUBMITTED");
assert.equal(applyClaim(twoStep, approveClaim).count, 1);
assert.equal(twoStep.publicationStatus, "APPROVED");
// Reviewer lain sudah menerbitkan lebih dulu.
const publishByOther = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "APPROVED",
  nextStatus: "PUBLISHED",
  publishedAt: new Date("2026-10-12T00:00:00.000Z"),
});
assert.equal(applyClaim(twoStep, publishByOther).count, 1);
assert.equal(twoStep.publicationStatus, "PUBLISHED");
// Percobaan stale (masih mengira APPROVED) tidak menggandakan penerbitan.
assert.equal(applyClaim(twoStep, publishClaim).count, 0);
assert.equal(twoStep.publicationStatus, "PUBLISHED");
assert.equal(
  twoStep.publishedAt?.toISOString(),
  "2026-10-12T00:00:00.000Z",
  "penerbitan ganda tidak boleh menimpa publishedAt",
);

// Setelah gagal terbit di tengah proses, APPROVED tetap keadaan yang bisa
// dilanjutkan: retry sah berakhir PUBLISHED, bukan status tersangkut.
const resumable = row("SUBMITTED");
assert.equal(applyClaim(resumable, approveClaim).count, 1);
assert.equal(applyClaim(resumable, publishClaim).count, 1);
assert.equal(resumable.publicationStatus, "PUBLISHED");

// Penolakan wajib membawa catatan dan hanya berlaku dari SUBMITTED.
const rejectClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "SUBMITTED",
  nextStatus: "REJECTED",
  rejectionReason: "Perlu koreksi data",
});
assert.equal(rejectClaim.data.rejectionReason, "Perlu koreksi data");
const rejected = row("SUBMITTED");
assert.equal(applyClaim(rejected, rejectClaim).count, 1);
assert.equal(rejected.publicationStatus, "REJECTED");
assert.equal(rejected.rejectionReason, "Perlu koreksi data");
assert.equal(applyClaim(rejected, approveClaim).count, 0);

// Transisi non-penolakan tidak menyentuh catatan penolakan yang sudah ada.
const archivedClaim = buildNewsStatusClaim({
  newsId: "news-1",
  expectedStatus: "PUBLISHED",
  nextStatus: "ARCHIVED",
});
assert.equal("rejectionReason" in archivedClaim.data, false);
assert.equal("publishedAt" in archivedClaim.data, false);

// Aturan peran dan lifecycle yang ada tidak berubah.
assert.doesNotThrow(() =>
  assertNewsRoleTransition("ADMIN_GLOBAL", "APPROVED", "PUBLISHED"),
);
assert.doesNotThrow(() =>
  assertNewsRoleTransition("ADMIN_GLOBAL", "SUBMITTED", "APPROVED"),
);
assert.throws(() =>
  assertNewsRoleTransition("SEKRETARIS_UMUM", "APPROVED", "PUBLISHED"),
);

console.log("approval-concurrency: ok");
