"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const client_1 = require("@prisma/client");
const membership_import_claim_1 = require("../services/membership-import-claim");
strict_1.default.deepEqual(Object.values(client_1.ImportPreviewStatus), ['PREVIEW_READY', 'COMMITTED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'STALE', 'EXPIRED', 'FAILED']);
strict_1.default.equal(30 * 60 * 1000, 1800000);
strict_1.default.equal(90 * 24 * 60 * 60 * 1000, 7776000000);
const now = new Date('2026-10-11T00:00:00.000Z');
const claim = (0, membership_import_claim_1.buildMembershipPreviewCommitClaim)({
    previewId: 'preview-1',
    expectedStatus: client_1.ImportPreviewStatus.PREVIEW_READY,
    now,
    confirmLargeImport: true,
    backupEvidenceId: 'approved-backup-evidence',
});
strict_1.default.deepEqual(claim.where, {
    id: 'preview-1',
    status: client_1.ImportPreviewStatus.PREVIEW_READY,
    expiresAt: { gt: now },
});
strict_1.default.equal(claim.data.status, client_1.ImportPreviewStatus.COMMITTED);
strict_1.default.deepEqual(claim.data.finalReport, {
    committed: true,
    backupEvidenceId: 'approved-backup-evidence',
    largeImportConfirmed: true,
});
// Simulate the database's conditional-update contract without opening a DB:
// after one claim changes status, a second stale claim affects zero rows.
let status = client_1.ImportPreviewStatus.PREVIEW_READY;
const applyConditionalClaim = (args) => {
    if (status !== args.where.status)
        return { count: 0 };
    status = args.data.status;
    return { count: 1 };
};
strict_1.default.deepEqual(applyConditionalClaim(claim), { count: 1 });
strict_1.default.deepEqual(applyConditionalClaim(claim), { count: 0 });
strict_1.default.equal(status, client_1.ImportPreviewStatus.COMMITTED);
