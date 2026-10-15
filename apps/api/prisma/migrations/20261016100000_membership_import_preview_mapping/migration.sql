-- T08 / #122 — additive schema lease for the Awardee import slice.
--
-- ONE addition, and nothing else: the operator's explicit Division mapping must
-- be bound to the preview/batch where it was chosen, so validation and draft
-- commit can finish without a hidden prior alias-approval round (coordinator
-- decision). The mapping therefore lives in the preview's own scope, NOT in the
-- reusable `MembershipImportAlias` table — an alias is only created when the
-- batch is APPROVED.
--
-- Purely additive: no DML, no backfill, no column is renamed, reordered or
-- dropped, and every other sealed group (`Division.nameKey`,
-- `Membership.contentVersion`, `membership_change`, `ProgramKerja.scheduleMode`,
-- `ProgramKerjaRevision.{scheduleMode,kpiTukTarget,dampak,evaluasi}`, the T04
-- credential/account tables and the Period lifecycle block) is untouched.
-- Existing rows are unaffected because the new table starts empty.

CREATE TABLE `membership_import_mapping` (
  `id` VARCHAR(191) NOT NULL,
  `previewId` VARCHAR(191) NOT NULL,
  `kind` VARCHAR(191) NOT NULL DEFAULT 'DIVISION',
  `rawValue` VARCHAR(191) NOT NULL,
  `rawValueKey` VARCHAR(191) NOT NULL,
  `divisionId` VARCHAR(191) NOT NULL,
  `divisionName` VARCHAR(191) NOT NULL,
  `commissariatId` VARCHAR(191) NOT NULL,
  `periodId` VARCHAR(191) NOT NULL,
  `promotedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `membership_import_mapping_previewId_kind_rawValueKey_key` (`previewId`, `kind`, `rawValueKey`),
  INDEX `membership_import_mapping_commissariatId_periodId_divisionId_idx` (`commissariatId`, `periodId`, `divisionId`),
  CONSTRAINT `membership_import_mapping_previewId_fkey` FOREIGN KEY (`previewId`) REFERENCES `MembershipImportPreview`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `membership_import_mapping_commissariatId_fkey` FOREIGN KEY (`commissariatId`) REFERENCES `Commissariat`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `membership_import_mapping_periodId_fkey` FOREIGN KEY (`periodId`) REFERENCES `Period`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `membership_import_mapping_divisionId_fkey` FOREIGN KEY (`divisionId`) REFERENCES `Division`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Second additive piece of the same T08 lease: the staleness clock for a
-- preview row. `Membership.contentVersion` is the real clock (T07 rule) —
-- `updatedAt` rises on every draft save and would mark healthy batches stale.
-- Nullable, so every existing row keeps working; a row whose baseline is
-- unknown is treated as stale (fail closed) rather than as "matching".
ALTER TABLE `MembershipImportRow`
  ADD COLUMN `baselineContentVersion` INTEGER NULL;
