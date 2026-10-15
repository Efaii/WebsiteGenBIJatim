-- Coordinator-owned additive migration: cross-ticket fields sealed in
-- `apps/api/prisma/schema.prisma` and consumed by T03, T07/T08, T09 and T12.
--
-- Split into its own directory on purpose: the T04 account/credential slice owns
-- 20261015090000_account_credential_delivery, and keeping these unrelated
-- columns in a separate, later file removes any chance of the two writers
-- clobbering each other. Everything here is purely additive and safe on
-- existing rows; there is no DML and no data backfill.
--
-- Backfill note: `Division.nameKey` is nullable so this migration cannot fail on
-- the 60 existing Division rows. MySQL permits multiple NULLs in a unique index,
-- so the deterministic backfill (owned by T03) MUST run and be verified before
-- any NULL row could collide through the nullable path. A read-only probe
-- reported 0 normalized-name collisions and 0 empty names, so the backfill is
-- safe, but it must still fail loudly rather than pick a winner.

-- 1. Division duplicate guard: canonical name key for the same Komisariat-Period.
ALTER TABLE `Division`
  ADD COLUMN `nameKey` VARCHAR(191) NULL;

CREATE UNIQUE INDEX `Division_commissariatId_periodId_nameKey_key`
  ON `Division` (`commissariatId`, `periodId`, `nameKey`);

-- 2. Awardee staleness clock: bumped only when promoted content changes, used by
--    proposals to detect a stale baseline without relying on a mutating updatedAt.
ALTER TABLE `Membership`
  ADD COLUMN `contentVersion` INTEGER NOT NULL DEFAULT 0;

-- 3. Awardee proposals attached to the single Membership dataset. The live row is
--    never edited by a draft; approval promotes it.
CREATE TABLE `membership_change` (
  `id` VARCHAR(191) NOT NULL,
  `membershipId` VARCHAR(191) NOT NULL,
  `kind` ENUM('CREATE', 'UPDATE') NOT NULL,
  `source` ENUM('MANUAL', 'IMPORT', 'ADMIN_CORRECTION') NOT NULL DEFAULT 'MANUAL',
  `status` ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `sourceImportRowId` VARCHAR(191) NULL,
  `activeMembershipKey` VARCHAR(191) NULL,
  `requestKey` VARCHAR(191) NULL,
  `authorAccountId` VARCHAR(191) NULL,
  `reviewerAccountId` VARCHAR(191) NULL,
  `baselineContentVersion` INTEGER NOT NULL,
  `baselineSnapshot` JSON NOT NULL,
  `editVersion` INTEGER NOT NULL DEFAULT 0,
  `name` VARCHAR(191) NOT NULL,
  `position` VARCHAR(191) NOT NULL,
  `studyProgram` VARCHAR(191) NOT NULL,
  `divisionId` VARCHAR(191) NULL,
  `rejectionReason` TEXT NULL,
  `cancellationReason` TEXT NULL,
  `submittedAt` DATETIME(3) NULL,
  `reviewedAt` DATETIME(3) NULL,
  `appliedAt` DATETIME(3) NULL,
  `cancelledAt` DATETIME(3) NULL,
  `supersedesId` VARCHAR(191) NULL,
  `supersededAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `membership_change_sourceImportRowId_key` (`sourceImportRowId`),
  UNIQUE INDEX `membership_change_activeMembershipKey_key` (`activeMembershipKey`),
  UNIQUE INDEX `membership_change_requestKey_key` (`requestKey`),
  UNIQUE INDEX `membership_change_supersedesId_key` (`supersedesId`),
  INDEX `membership_change_membershipId_status_idx` (`membershipId`, `status`),
  INDEX `membership_change_status_submittedAt_idx` (`status`, `submittedAt`),
  CONSTRAINT `membership_change_membershipId_fkey` FOREIGN KEY (`membershipId`) REFERENCES `Membership`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `membership_change_divisionId_fkey` FOREIGN KEY (`divisionId`) REFERENCES `Division`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 4. Program schedule mode plus rich-text fields the revision must carry, so a
--    published revision does not drop KPI/Target, Dampak or Evaluasi.
ALTER TABLE `program_kerja`
  ADD COLUMN `scheduleMode` VARCHAR(16) NULL;

ALTER TABLE `ProgramKerjaRevision`
  ADD COLUMN `scheduleMode` VARCHAR(16) NULL,
  ADD COLUMN `kpiTukTarget` TEXT NULL,
  ADD COLUMN `dampak` TEXT NULL,
  ADD COLUMN `evaluasi` TEXT NULL;
