-- Additive only: every existing period remains OPEN, including 2025/2026.
-- Closure/backfill requires a separately reviewed operator decision after inventory.
ALTER TABLE `Period`
  ADD COLUMN `lifecycleStatus` ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  ADD COLUMN `closedAt` DATETIME(3) NULL,
  ADD COLUMN `closedByAccountId` VARCHAR(191) NULL,
  ADD COLUMN `closureReason` TEXT NULL;

-- Reasons and before/after facts only; never credentials or secrets.
ALTER TABLE `AuditEvent` ADD COLUMN `metadata` JSON NULL;
