-- T04 / issue #118 — additive account credential delivery slice.
--
-- Ordering matters and is documented in .scratch/kepengurusan-lintas-periode/handoff-t04.md:
--   1. Additive columns on `CmsAccount` (passwordVersion, passwordChangedAt).
--      Existing rows keep version 0 and a NULL changed timestamp; no legacy
--      account is forced to change its password.
--   2. Additive nullable `CmsAssignment.activeScopeKey` plus its unique index.
--      The column is added empty and stays empty until the reviewed backfill
--      runs, so creating the index here cannot fail on legacy data and this
--      migration is safe to apply unconditionally. The constraint is enforced
--      for every new write immediately; legacy rows are populated only by
--      src/scripts/backfill_assignment_scope_keys.ts, which refuses to run
--      while the collision report from
--      src/scripts/inventory_account_scope_collisions.ts is non-empty. Nothing
--      is auto-disabled, auto-merged, auto-reassigned or auto-deleted to make
--      the constraint fit.
--   3. New tables for the encrypted one-time delivery and the idempotency claim.
--
-- The existing trigger-maintained `activeAccountKey` (one active assignment per
-- account) stays exactly as it is: no trigger is dropped, redefined or added
-- here. `activeScopeKey` is maintained only by the canonical transaction
-- service in src/services/cms-account-provisioning.service.ts.

-- 1. Password generation metadata (additive, no forced password change).
ALTER TABLE `CmsAccount`
  ADD COLUMN `passwordVersion` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `passwordChangedAt` DATETIME(3) NULL;

-- 2. One active role account per operational scope. Distinct from
--    `activeAccountKey`: this key answers "one active account per role/scope",
--    not "one active assignment per account". MySQL treats NULLs as distinct,
--    so unpopulated legacy rows coexist freely.
ALTER TABLE `CmsAssignment`
  ADD COLUMN `activeScopeKey` VARCHAR(191) NULL;

CREATE UNIQUE INDEX `CmsAssignment_one_active_scope_key`
  ON `CmsAssignment` (`activeScopeKey`);

-- 3. Encrypted, short-lived, one-disclosure-session credential material.
--    Only ciphertext + nonce + tag + key version are stored; never a plaintext
--    password, never a password hash.
CREATE TABLE `CredentialDelivery` (
  `id` VARCHAR(191) NOT NULL,
  `purpose` ENUM('CREATE', 'RESET') NOT NULL,
  `status` ENUM('AVAILABLE', 'DISCLOSING', 'COMPLETED', 'EXPIRED', 'REVOKED') NOT NULL DEFAULT 'AVAILABLE',
  `targetAccountId` VARCHAR(191) NOT NULL,
  `recipientAccountId` VARCHAR(191) NOT NULL,
  `createdByAccountId` VARCHAR(191) NOT NULL,
  `passwordVersion` INTEGER NOT NULL,
  `encryptedPayload` TEXT NULL,
  `encryptionNonce` VARCHAR(64) NULL,
  `encryptionTag` VARCHAR(64) NULL,
  `keyVersion` VARCHAR(32) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `claimedSessionId` VARCHAR(191) NULL,
  `claimedAt` DATETIME(3) NULL,
  `disclosureExpiresAt` DATETIME(3) NULL,
  `retryCount` INTEGER NOT NULL DEFAULT 0,
  `completedAt` DATETIME(3) NULL,
  `expiredAt` DATETIME(3) NULL,
  `revokedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `CredentialDelivery_targetAccountId_status_idx` (`targetAccountId`, `status`),
  INDEX `CredentialDelivery_recipientAccountId_status_expiresAt_idx` (`recipientAccountId`, `status`, `expiresAt`),
  INDEX `CredentialDelivery_expiresAt_status_idx` (`expiresAt`, `status`),
  INDEX `CredentialDelivery_createdByAccountId_idx` (`createdByAccountId`),
  INDEX `CredentialDelivery_claimedSessionId_idx` (`claimedSessionId`),
  CONSTRAINT `CredentialDelivery_targetAccountId_fkey` FOREIGN KEY (`targetAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CredentialDelivery_recipientAccountId_fkey` FOREIGN KEY (`recipientAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `CredentialDelivery_createdByAccountId_fkey` FOREIGN KEY (`createdByAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `CredentialDelivery_claimedSessionId_fkey` FOREIGN KEY (`claimedSessionId`) REFERENCES `CmsSession`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 4. Idempotency claim for create/reset so a lost response cannot duplicate an
--    account or a credential. The unique key is the concurrency arbiter.
CREATE TABLE `AccountOperation` (
  `id` VARCHAR(191) NOT NULL,
  `actorAccountId` VARCHAR(191) NOT NULL,
  `authenticatedSessionId` VARCHAR(191) NOT NULL,
  `operationKind` VARCHAR(64) NOT NULL,
  `operationKeyHash` VARCHAR(64) NOT NULL,
  `requestFingerprint` VARCHAR(64) NOT NULL,
  `resultingAccountId` VARCHAR(191) NULL,
  `resultingDeliveryId` VARCHAR(191) NULL,
  `responseSnapshot` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  -- Nama bawaan Prisma untuk indeks ini 73 karakter dan DITOLAK MySQL
  -- (error 1059: identifier too long; terbukti saat rehearsal migrasi), jadi
  -- namanya dipendekkan eksplisit. Panjangnya harus tetap sama dengan `map` di
  -- schema.prisma, kalau tidak `prisma migrate` melihatnya sebagai drift.
  UNIQUE INDEX `AccountOperation_session_kind_key` (`authenticatedSessionId`, `operationKind`, `operationKeyHash`),
  INDEX `AccountOperation_actorAccountId_createdAt_idx` (`actorAccountId`, `createdAt`),
  CONSTRAINT `AccountOperation_actorAccountId_fkey` FOREIGN KEY (`actorAccountId`) REFERENCES `CmsAccount`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
