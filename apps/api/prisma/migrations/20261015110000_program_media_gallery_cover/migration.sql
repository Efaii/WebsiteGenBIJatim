-- T10 / issue #124 — additive ordered Program Kerja gallery + explicit cover.
--
-- Purely additive: no column is dropped, renamed or narrowed, no DML runs here,
-- and no legacy value is rewritten. `foto1`..`foto6` and `program_kerja_photo`
-- keep working exactly as before; the new table is a DIFFERENT, CMS-owned
-- gallery that only becomes authoritative for a row once that row's
-- `hasManagedGallery` flag is set by an operator save or by the reviewed,
-- idempotent derivation script (src/scripts/backfill_program_media.ts).
--
-- Ordering: this directory sorts AFTER 20261015100000_sealed_cross_ticket_fields
-- and after 20261015090000_account_credential_delivery, so it is the last
-- migration in the chain. Checked against the directory listing before naming.
--
-- Six-image limit: `sortOrder` 0..5 is the stored order and the application
-- enforces the ceiling on the FINAL stored revision inside the mutation
-- transaction. The limit is deliberately NOT expressed as a CHECK constraint
-- because MySQL 8 still ignores CHECK on some legacy engines and because the
-- authoritative rule (which includes the cover-is-a-member and
-- exactly-one-cover-when-non-empty invariants) is a domain rule that must be
-- testable without a database.
--
-- Cover uniqueness: `coverKey` is NULL for every non-cover member and holds
-- `<programKerjaId>:<revisionId|LIVE>` for the single cover of that scope. The
-- UNIQUE index is what makes "at most one cover per scope" a DATABASE fact
-- rather than an application-only check that two concurrent requests could
-- bypass; MySQL treats multiple NULLs as distinct, so non-cover rows coexist.

-- 1. Marks a row whose gallery is now CMS-managed. Default false means "never
--    touched" for all 153 existing reconciled rows, so their gallery and cover
--    keep being derived from foto1..foto6 + program_kerja_photo with no
--    migration DML and no chance of disturbing the live archive.
ALTER TABLE `program_kerja`
  ADD COLUMN `hasManagedGallery` BOOLEAN NOT NULL DEFAULT false;

-- 2. CMS-owned ordered gallery members. `revisionId` NULL = the program's own
--    gallery; a value = media held for that draft revision, which is how a
--    replacement or deletion can never modify the published version's files.
CREATE TABLE `program_media_asset` (
    `id` VARCHAR(191) NOT NULL,
    `programKerjaId` VARCHAR(191) NOT NULL,
    `revisionId` VARCHAR(191) NULL,
    `status` ENUM('STAGED', 'PUBLIC') NOT NULL DEFAULT 'STAGED',
    `storageKey` VARCHAR(500) NOT NULL,
    `originalFilename` VARCHAR(255) NOT NULL,
    `mimeType` VARCHAR(100) NOT NULL,
    `byteSize` INTEGER NOT NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `alt` VARCHAR(300) NOT NULL DEFAULT '',
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `coverKey` VARCHAR(191) NULL,
    `sourcePhotoId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`id`),
    UNIQUE INDEX `program_media_asset_coverKey_key`(`coverKey`),
    UNIQUE INDEX `program_media_asset_sourcePhotoId_key`(`sourcePhotoId`),
    UNIQUE INDEX `program_media_asset_programKerjaId_storageKey_key`(`programKerjaId`, `storageKey`),
    INDEX `program_media_asset_programKerjaId_revisionId_sortOrder_idx`(`programKerjaId`, `revisionId`, `sortOrder`),
    INDEX `program_media_asset_programKerjaId_status_sortOrder_idx`(`programKerjaId`, `status`, `sortOrder`),
    CONSTRAINT `program_media_asset_programKerjaId_fkey` FOREIGN KEY (`programKerjaId`) REFERENCES `program_kerja`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT `program_media_asset_revisionId_fkey` FOREIGN KEY (`revisionId`) REFERENCES `ProgramKerjaRevision`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
