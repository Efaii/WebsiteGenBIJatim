import assert from 'node:assert/strict';
import { ImportPreviewStatus } from '@prisma/client';
import { buildMembershipPreviewCommitClaim } from '../services/membership-import-claim';

assert.deepEqual(Object.values(ImportPreviewStatus), ['PREVIEW_READY', 'COMMITTED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'STALE', 'EXPIRED', 'FAILED']);
assert.equal(30 * 60 * 1000, 1800000);
assert.equal(90 * 24 * 60 * 60 * 1000, 7776000000);

const now = new Date('2026-10-11T00:00:00.000Z');
const claim = buildMembershipPreviewCommitClaim({
  previewId: 'preview-1',
  expectedStatus: ImportPreviewStatus.PREVIEW_READY,
  now,
  confirmLargeImport: true,
  backupEvidenceId: 'approved-backup-evidence',
});
assert.deepEqual(claim.where, {
  id: 'preview-1',
  status: ImportPreviewStatus.PREVIEW_READY,
  expiresAt: { gt: now },
});
assert.equal(claim.data.status, ImportPreviewStatus.COMMITTED);
assert.deepEqual(claim.data.finalReport, {
  committed: true,
  backupEvidenceId: 'approved-backup-evidence',
  largeImportConfirmed: true,
});

// Simulate the database's conditional-update contract without opening a DB:
// after one claim changes status, a second stale claim affects zero rows.
let status: ImportPreviewStatus = ImportPreviewStatus.PREVIEW_READY;
const applyConditionalClaim = (args: typeof claim) => {
  if (status !== args.where.status) return { count: 0 };
  status = args.data.status;
  return { count: 1 };
};
assert.deepEqual(applyConditionalClaim(claim), { count: 1 });
assert.deepEqual(applyConditionalClaim(claim), { count: 0 });
assert.equal(status, ImportPreviewStatus.COMMITTED);
