"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const program_controller_1 = require("../controllers/program.controller");
const matchesWhere = (row, where) => row.id === where.id && row.publicationStatus === where.publicationStatus;
const applyClaim = (row, claim) => {
    if (!matchesWhere(row, claim.where))
        return { count: 0 };
    row.publicationStatus = claim.data.publicationStatus;
    row.rejectionReason = claim.data.rejectionReason ?? null;
    return { count: 1 };
};
const submitted = {
    id: "proker-1",
    publicationStatus: client_1.PublicationStatus.SUBMITTED,
    rejectionReason: null,
};
// Klaim persetujuan pertama menang.
const approveClaim = (0, program_controller_1.buildProgramStatusClaim)({
    programId: "proker-1",
    expectedStatus: client_1.PublicationStatus.SUBMITTED,
    nextStatus: client_1.PublicationStatus.APPROVED,
});
strict_1.default.deepEqual(approveClaim.where, {
    id: "proker-1",
    publicationStatus: client_1.PublicationStatus.SUBMITTED,
});
strict_1.default.equal(approveClaim.data.publicationStatus, client_1.PublicationStatus.APPROVED);
strict_1.default.equal(approveClaim.data.rejectionReason, null);
strict_1.default.deepEqual(applyClaim(submitted, approveClaim), { count: 1 });
strict_1.default.equal(submitted.publicationStatus, client_1.PublicationStatus.APPROVED);
/*
 * Klik ganda dua admin: klaim kedua memakai status harapan SUBMITTED yang
 * sudah tidak berlaku → count 0 (konflik), bukan penerbitan ganda.
 */
const approveAgain = (0, program_controller_1.buildProgramStatusClaim)({
    programId: "proker-1",
    expectedStatus: client_1.PublicationStatus.SUBMITTED,
    nextStatus: client_1.PublicationStatus.APPROVED,
});
strict_1.default.deepEqual(applyClaim(submitted, approveAgain), { count: 0 });
strict_1.default.equal(submitted.publicationStatus, client_1.PublicationStatus.APPROVED);
/*
 * Persetujuan lalu penerbitan tetap konsisten: tidak ada status tersangkut.
 * Klaim PUBLISHED yang dibangun dari status APPROVED-lah yang menang.
 */
const publishClaim = (0, program_controller_1.buildProgramStatusClaim)({
    programId: "proker-1",
    expectedStatus: client_1.PublicationStatus.APPROVED,
    nextStatus: client_1.PublicationStatus.PUBLISHED,
});
strict_1.default.deepEqual(applyClaim(submitted, publishClaim), { count: 1 });
strict_1.default.equal(submitted.publicationStatus, client_1.PublicationStatus.PUBLISHED);
// Klaim penerbitan yang stale (masih berharap APPROVED) juga kalah.
strict_1.default.deepEqual(applyClaim(submitted, publishClaim), { count: 0 });
/*
 * Penolakan menyimpan alasan; transisi non-penolakan selalu membersihkan
 * rejectionReason supaya catatan lama tidak tertinggal.
 */
const rejectedRow = {
    id: "proker-2",
    publicationStatus: client_1.PublicationStatus.SUBMITTED,
    rejectionReason: null,
};
const rejectClaim = (0, program_controller_1.buildProgramStatusClaim)({
    programId: "proker-2",
    expectedStatus: client_1.PublicationStatus.SUBMITTED,
    nextStatus: client_1.PublicationStatus.REJECTED,
    rejectionReason: "Tujuan belum jelas",
});
strict_1.default.equal(rejectClaim.data.rejectionReason, "Tujuan belum jelas");
strict_1.default.deepEqual(applyClaim(rejectedRow, rejectClaim), { count: 1 });
strict_1.default.equal(rejectedRow.publicationStatus, client_1.PublicationStatus.REJECTED);
strict_1.default.equal(rejectedRow.rejectionReason, "Tujuan belum jelas");
const resubmitClaim = (0, program_controller_1.buildProgramStatusClaim)({
    programId: "proker-2",
    expectedStatus: client_1.PublicationStatus.REJECTED,
    nextStatus: client_1.PublicationStatus.DRAFT,
});
strict_1.default.equal(resubmitClaim.data.rejectionReason, null);
strict_1.default.deepEqual(applyClaim(rejectedRow, resubmitClaim), { count: 1 });
strict_1.default.equal(rejectedRow.publicationStatus, client_1.PublicationStatus.DRAFT);
strict_1.default.equal(rejectedRow.rejectionReason, null);
// Klaim pada record yang tidak ada tidak pernah cocok.
const missingRow = {
    id: "proker-lain",
    publicationStatus: client_1.PublicationStatus.SUBMITTED,
    rejectionReason: null,
};
strict_1.default.deepEqual(applyClaim(missingRow, approveClaim), { count: 0 });
/*
 * Keputusan "Setujui & terbitkan" satu langkah: klaim publikasi menerima
 * SUBMITTED maupun APPROVED, jadi pengajuan baru langsung menjadi PUBLISHED
 * tanpa celah tersangkut di APPROVED.
 */
strict_1.default.deepEqual([...program_controller_1.PROGRAM_PUBLISHABLE_STATUSES], [
    client_1.PublicationStatus.SUBMITTED,
    client_1.PublicationStatus.APPROVED,
]);
const matchesPublishWhere = (row, where) => row.id === where.id && where.publicationStatus.in.includes(row.publicationStatus);
const applyPublish = (row, claim) => {
    if (!matchesPublishWhere(row, claim.where))
        return { count: 0 };
    row.publicationStatus = claim.data.publicationStatus;
    return { count: 1 };
};
const oneStepPublishClaim = (0, program_controller_1.buildProgramPublishClaim)({ programId: "proker-3" });
strict_1.default.equal(oneStepPublishClaim.data.publicationStatus, client_1.PublicationStatus.PUBLISHED);
strict_1.default.equal(oneStepPublishClaim.data.rejectionReason, null);
// Pengajuan SUBMITTED langsung terbit lewat satu klaim.
const fresh = { id: "proker-3", publicationStatus: client_1.PublicationStatus.SUBMITTED };
strict_1.default.deepEqual(applyPublish(fresh, oneStepPublishClaim), { count: 1 });
strict_1.default.equal(fresh.publicationStatus, client_1.PublicationStatus.PUBLISHED);
// Klaim kedua (admin lain / klik ganda) kalah: tidak ada penerbitan ganda.
strict_1.default.deepEqual(applyPublish(fresh, oneStepPublishClaim), { count: 0 });
// Pengajuan lama yang sudah APPROVED tetap bisa diterbitkan.
const legacyApproved = { id: "proker-3", publicationStatus: client_1.PublicationStatus.APPROVED };
strict_1.default.deepEqual(applyPublish(legacyApproved, oneStepPublishClaim), { count: 1 });
strict_1.default.equal(legacyApproved.publicationStatus, client_1.PublicationStatus.PUBLISHED);
// Status yang tidak boleh diterbitkan tidak pernah cocok.
for (const status of [client_1.PublicationStatus.DRAFT, client_1.PublicationStatus.REJECTED, client_1.PublicationStatus.ARCHIVED]) {
    const row = { id: "proker-3", publicationStatus: status };
    strict_1.default.deepEqual(applyPublish(row, oneStepPublishClaim), { count: 0 }, `status ${status} tidak boleh terbit`);
    strict_1.default.equal(row.publicationStatus, status);
}
console.log("program-approval-concurrency: ok");
