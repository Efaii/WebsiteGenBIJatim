-- T05 / issue #119 — additive account-request slice.
--
-- Ordering: this directory sorts after `20261015100000_sealed_cross_ticket_fields`
-- (coordinator-owned sealed fields) and after `20261015110000_program_media_gallery_cover`
-- (T10/T11). It is purely additive: one new table, two new enums and their
-- indexes. There is no DROP, no DML, no backfill and no change to any column
-- another ticket owns. In particular `CmsAssignment.activeScopeKey`,
-- `CredentialDelivery`, `AccountOperation`, `CmsAccount.passwordVersion`,
-- `Division.nameKey`, `Membership.contentVersion`, `MembershipChange` and the
-- `Period` lifecycle block are all left exactly as their owners wrote them.
--
-- Why no data migration is needed: an empty `account_request` table is the
-- correct starting state. Requests that exist only in somebody's head are not
-- recoverable from the database, and inventing rows would fabricate approval
-- history. Legacy division accounts created directly by T04 simply have no
-- originating request, which the nullable/optional relation already expresses.

-- 1. Request kinds. `NEW_ACCOUNT` is the T05 path; `CREDENTIAL_RESET` is
--    reserved so T06 (#120) extends this table instead of forking the workflow.
CREATE TABLE `account_request` (
  `id` VARCHAR(191) NOT NULL,
  `kind` ENUM('NEW_ACCOUNT', 'CREDENTIAL_RESET') NOT NULL DEFAULT 'NEW_ACCOUNT',
  `status` ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  `requesterAccountId` VARCHAR(191) NOT NULL,
  `commissariatId` VARCHAR(191) NOT NULL,
  `periodId` VARCHAR(191) NOT NULL,
  `divisionId` VARCHAR(191) NOT NULL,
  `requestedRole` ENUM('ADMIN_GLOBAL', 'SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI') NOT NULL DEFAULT 'SEKRETARIS_DIVISI',
  `reviewedByAccountId` VARCHAR(191) NULL,
  `reviewedAt` DATETIME(3) NULL,
  `rejectionReason` TEXT NULL,
  `cancellationReason` TEXT NULL,
  `cancelledAt` DATETIME(3) NULL,
  -- Satu pengajuan menunggu per kind+scope. MySQL treats NULLs as distinct, so
  -- decided rows (released to NULL) never block a corrected resubmission.
  `activeRequestKey` VARCHAR(191) NULL,
  -- Idempotency claim: a retried submission returns the same request instead of
  -- creating a second one. Stores a SHA-256 hash, never the raw key.
  `requestKey` VARCHAR(191) NULL,
  `targetAccountId` VARCHAR(191) NULL,
  -- Unik: satu akun hanya boleh lahir dari satu pengajuan, sehingga dua
  -- persetujuan bersamaan tidak dapat menghasilkan dua relasi akun.
  `resultingAccountId` VARCHAR(191) NULL,
  `submittedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `account_request_activeRequestKey_key` (`activeRequestKey`),
  UNIQUE INDEX `account_request_requestKey_key` (`requestKey`),
  UNIQUE INDEX `account_request_resultingAccountId_key` (`resultingAccountId`),
  INDEX `account_request_status_submittedAt_idx` (`status`, `submittedAt`),
  INDEX `account_request_periodId_status_idx` (`periodId`, `status`),
  INDEX `account_request_requesterAccountId_submittedAt_idx` (`requesterAccountId`, `submittedAt`),
  INDEX `account_request_divisionId_submittedAt_idx` (`divisionId`, `submittedAt`),
  -- Restrict everywhere: retained approval history must never be deleted by a
  -- cascading account/period/division removal. The closure path cancels a
  -- pending request explicitly with a reason instead.
  CONSTRAINT `account_request_requesterAccountId_fkey` FOREIGN KEY (`requesterAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_reviewedByAccountId_fkey` FOREIGN KEY (`reviewedByAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_resultingAccountId_fkey` FOREIGN KEY (`resultingAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_targetAccountId_fkey` FOREIGN KEY (`targetAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_commissariatId_fkey` FOREIGN KEY (`commissariatId`) REFERENCES `Commissariat`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_periodId_fkey` FOREIGN KEY (`periodId`) REFERENCES `Period`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `account_request_divisionId_fkey` FOREIGN KEY (`divisionId`) REFERENCES `Division`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
