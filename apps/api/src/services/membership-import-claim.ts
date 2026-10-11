import { ImportPreviewStatus } from "@prisma/client";

type CommitCandidateStatus =
  | typeof ImportPreviewStatus.PREVIEW_READY
  | typeof ImportPreviewStatus.REJECTED;

/**
 * Build the conditional state transition that claims a preview for commit.
 * Execute this updateMany as the first write inside the same transaction as
 * the membership writes. InnoDB's row lock makes concurrent claims serialize;
 * a stale contender then affects zero rows instead of applying the import twice.
 */
export const buildMembershipPreviewCommitClaim = (input: {
  previewId: string;
  expectedStatus: CommitCandidateStatus;
  now: Date;
  backupEvidenceId?: string;
  confirmLargeImport?: boolean;
}) => ({
  where: {
    id: input.previewId,
    status: input.expectedStatus,
    expiresAt: { gt: input.now },
  },
  data: {
    status: ImportPreviewStatus.COMMITTED,
    committedAt: input.now,
    finalReport: {
      committed: true,
      backupEvidenceId: input.backupEvidenceId ?? null,
      largeImportConfirmed: Boolean(input.confirmLargeImport),
    },
  },
});
