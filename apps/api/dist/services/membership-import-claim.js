"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildMembershipPreviewCommitClaim = void 0;
const client_1 = require("@prisma/client");
/**
 * Build the conditional state transition that claims a preview for commit.
 * Execute this updateMany as the first write inside the same transaction as
 * the membership writes. InnoDB's row lock makes concurrent claims serialize;
 * a stale contender then affects zero rows instead of applying the import twice.
 */
const buildMembershipPreviewCommitClaim = (input) => ({
    where: {
        id: input.previewId,
        status: input.expectedStatus,
        expiresAt: { gt: input.now },
    },
    data: {
        status: client_1.ImportPreviewStatus.COMMITTED,
        committedAt: input.now,
        finalReport: {
            committed: true,
            backupEvidenceId: input.backupEvidenceId ?? null,
            largeImportConfirmed: Boolean(input.confirmLargeImport),
        },
    },
});
exports.buildMembershipPreviewCommitClaim = buildMembershipPreviewCommitClaim;
