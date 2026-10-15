-- Profil CMS per periode: migration aditif, tanpa relasi ke Period komisariat.
CREATE TABLE `profile_content` (
    `id` VARCHAR(191) NOT NULL,
    `periodSlug` VARCHAR(32) NOT NULL,
    `content` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `profile_content_periodSlug_key`(`periodSlug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `profile_media_asset` (
    `id` VARCHAR(191) NOT NULL,
    `periodSlug` VARCHAR(32) NOT NULL,
    `path` VARCHAR(500) NOT NULL,
    `status` ENUM('STAGED', 'LIVE') NOT NULL DEFAULT 'STAGED',
    `alt` VARCHAR(300) NOT NULL DEFAULT '',
    `mimeType` VARCHAR(100) NULL,
    `width` INTEGER NULL,
    `height` INTEGER NULL,
    `bytes` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `profile_media_asset_path_key`(`path`),
    INDEX `profile_media_asset_periodSlug_status_idx`(`periodSlug`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
