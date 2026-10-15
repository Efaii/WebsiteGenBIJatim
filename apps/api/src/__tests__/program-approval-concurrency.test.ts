import assert from "node:assert/strict";
import { PublicationStatus } from "@prisma/client";
import {
  buildProgramPublishClaim,
  buildProgramStatusClaim,
  PROGRAM_PUBLISHABLE_STATUSES,
} from "../controllers/program.controller";

/*
 * Uji kontrak transisi Program Kerja tanpa DB nyata (mengikuti pola
 * membership-import-lifecycle): `buildProgramStatusClaim` menghasilkan bentuk
 * `updateMany` yang memuat status yang diharapkan. Simulasi di bawah meniru
 * semantik conditional update MySQL.
 */
type ProgramRow = {
  id: string;
  publicationStatus: PublicationStatus;
  rejectionReason: string | null;
};

type Claim = ReturnType<typeof buildProgramStatusClaim>;

const matchesWhere = (row: ProgramRow, where: Claim["where"]) =>
  row.id === where.id && row.publicationStatus === where.publicationStatus;

const applyClaim = (row: ProgramRow, claim: Claim) => {
  if (!matchesWhere(row, claim.where)) return { count: 0 };
  row.publicationStatus = claim.data.publicationStatus;
  row.rejectionReason = claim.data.rejectionReason ?? null;
  return { count: 1 };
};

const submitted: ProgramRow = {
  id: "proker-1",
  publicationStatus: PublicationStatus.SUBMITTED,
  rejectionReason: null,
};

// Klaim persetujuan pertama menang.
const approveClaim = buildProgramStatusClaim({
  programId: "proker-1",
  expectedStatus: PublicationStatus.SUBMITTED,
  nextStatus: PublicationStatus.APPROVED,
});
assert.deepEqual(approveClaim.where, {
  id: "proker-1",
  publicationStatus: PublicationStatus.SUBMITTED,
});
assert.equal(approveClaim.data.publicationStatus, PublicationStatus.APPROVED);
assert.equal(approveClaim.data.rejectionReason, null);

assert.deepEqual(applyClaim(submitted, approveClaim), { count: 1 });
assert.equal(submitted.publicationStatus, PublicationStatus.APPROVED);

/*
 * Klik ganda dua admin: klaim kedua memakai status harapan SUBMITTED yang
 * sudah tidak berlaku → count 0 (konflik), bukan penerbitan ganda.
 */
const approveAgain = buildProgramStatusClaim({
  programId: "proker-1",
  expectedStatus: PublicationStatus.SUBMITTED,
  nextStatus: PublicationStatus.APPROVED,
});
assert.deepEqual(applyClaim(submitted, approveAgain), { count: 0 });
assert.equal(submitted.publicationStatus, PublicationStatus.APPROVED);

/*
 * Persetujuan lalu penerbitan tetap konsisten: tidak ada status tersangkut.
 * Klaim PUBLISHED yang dibangun dari status APPROVED-lah yang menang.
 */
const publishClaim = buildProgramStatusClaim({
  programId: "proker-1",
  expectedStatus: PublicationStatus.APPROVED,
  nextStatus: PublicationStatus.PUBLISHED,
});
assert.deepEqual(applyClaim(submitted, publishClaim), { count: 1 });
assert.equal(submitted.publicationStatus, PublicationStatus.PUBLISHED);

// Klaim penerbitan yang stale (masih berharap APPROVED) juga kalah.
assert.deepEqual(applyClaim(submitted, publishClaim), { count: 0 });

/*
 * Penolakan menyimpan alasan; transisi non-penolakan selalu membersihkan
 * rejectionReason supaya catatan lama tidak tertinggal.
 */
const rejectedRow: ProgramRow = {
  id: "proker-2",
  publicationStatus: PublicationStatus.SUBMITTED,
  rejectionReason: null,
};
const rejectClaim = buildProgramStatusClaim({
  programId: "proker-2",
  expectedStatus: PublicationStatus.SUBMITTED,
  nextStatus: PublicationStatus.REJECTED,
  rejectionReason: "Tujuan belum jelas",
});
assert.equal(rejectClaim.data.rejectionReason, "Tujuan belum jelas");
assert.deepEqual(applyClaim(rejectedRow, rejectClaim), { count: 1 });
assert.equal(rejectedRow.publicationStatus, PublicationStatus.REJECTED);
assert.equal(rejectedRow.rejectionReason, "Tujuan belum jelas");

const resubmitClaim = buildProgramStatusClaim({
  programId: "proker-2",
  expectedStatus: PublicationStatus.REJECTED,
  nextStatus: PublicationStatus.DRAFT,
});
assert.equal(resubmitClaim.data.rejectionReason, null);
assert.deepEqual(applyClaim(rejectedRow, resubmitClaim), { count: 1 });
assert.equal(rejectedRow.publicationStatus, PublicationStatus.DRAFT);
assert.equal(rejectedRow.rejectionReason, null);

// Klaim pada record yang tidak ada tidak pernah cocok.
const missingRow: ProgramRow = {
  id: "proker-lain",
  publicationStatus: PublicationStatus.SUBMITTED,
  rejectionReason: null,
};
assert.deepEqual(applyClaim(missingRow, approveClaim), { count: 0 });

/*
 * Keputusan "Setujui & terbitkan" satu langkah: klaim publikasi menerima
 * SUBMITTED maupun APPROVED, jadi pengajuan baru langsung menjadi PUBLISHED
 * tanpa celah tersangkut di APPROVED.
 */
assert.deepEqual([...PROGRAM_PUBLISHABLE_STATUSES], [
  PublicationStatus.SUBMITTED,
  PublicationStatus.APPROVED,
]);

type PublishRow = { id: string; publicationStatus: PublicationStatus };
const matchesPublishWhere = (row: PublishRow, where: { id: string; publicationStatus: { in: PublicationStatus[] } }) =>
  row.id === where.id && where.publicationStatus.in.includes(row.publicationStatus);
const applyPublish = (row: PublishRow, claim: ReturnType<typeof buildProgramPublishClaim>) => {
  if (!matchesPublishWhere(row, claim.where)) return { count: 0 };
  row.publicationStatus = claim.data.publicationStatus;
  return { count: 1 };
};

const oneStepPublishClaim = buildProgramPublishClaim({ programId: "proker-3" });
assert.equal(oneStepPublishClaim.data.publicationStatus, PublicationStatus.PUBLISHED);
assert.equal(oneStepPublishClaim.data.rejectionReason, null);

// Pengajuan SUBMITTED langsung terbit lewat satu klaim.
const fresh: PublishRow = { id: "proker-3", publicationStatus: PublicationStatus.SUBMITTED };
assert.deepEqual(applyPublish(fresh, oneStepPublishClaim), { count: 1 });
assert.equal(fresh.publicationStatus, PublicationStatus.PUBLISHED);

// Klaim kedua (admin lain / klik ganda) kalah: tidak ada penerbitan ganda.
assert.deepEqual(applyPublish(fresh, oneStepPublishClaim), { count: 0 });

// Pengajuan lama yang sudah APPROVED tetap bisa diterbitkan.
const legacyApproved: PublishRow = { id: "proker-3", publicationStatus: PublicationStatus.APPROVED };
assert.deepEqual(applyPublish(legacyApproved, oneStepPublishClaim), { count: 1 });
assert.equal(legacyApproved.publicationStatus, PublicationStatus.PUBLISHED);

// Status yang tidak boleh diterbitkan tidak pernah cocok.
for (const status of [PublicationStatus.DRAFT, PublicationStatus.REJECTED, PublicationStatus.ARCHIVED]) {
  const row: PublishRow = { id: "proker-3", publicationStatus: status };
  assert.deepEqual(applyPublish(row, oneStepPublishClaim), { count: 0 }, `status ${status} tidak boleh terbit`);
  assert.equal(row.publicationStatus, status);
}

console.log("program-approval-concurrency: ok");
