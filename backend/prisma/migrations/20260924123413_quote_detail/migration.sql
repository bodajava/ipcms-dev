-- AlterTable
ALTER TABLE `Quote` ADD COLUMN `acceptedAt` DATETIME(3) NULL,
    ADD COLUMN `discountAmount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `discountTotal` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `rejectedAt` DATETIME(3) NULL,
    ADD COLUMN `rejectedReason` TEXT NULL,
    ADD COLUMN `revisedFromId` VARCHAR(191) NULL,
    ADD COLUMN `sentAt` DATETIME(3) NULL,
    ADD COLUMN `siteId` VARCHAR(191) NULL,
    ADD COLUMN `title` VARCHAR(200) NULL,
    MODIFY `terms` TEXT NULL,
    MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `QuoteLine` ADD COLUMN `discountRate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
    ADD COLUMN `sortOrder` INTEGER NOT NULL DEFAULT 0,
    MODIFY `description` TEXT NULL;

-- CreateTable
CREATE TABLE `QuoteEvent` (
    `id` VARCHAR(191) NOT NULL,
    `quoteId` VARCHAR(191) NOT NULL,
    `kind` ENUM('CREATED', 'UPDATED', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'REVISED') NOT NULL,
    `toStatus` ENUM('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED') NULL,
    `note` TEXT NULL,
    `actorId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `QuoteEvent_quoteId_createdAt_idx`(`quoteId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Quote_siteId_idx` ON `Quote`(`siteId`);

-- CreateIndex
CREATE INDEX `Quote_status_validUntil_idx` ON `Quote`(`status`, `validUntil`);

-- CreateIndex
CREATE INDEX `Quote_createdAt_idx` ON `Quote`(`createdAt`);

-- CreateIndex
CREATE INDEX `Quote_revisedFromId_idx` ON `Quote`(`revisedFromId`);

-- CreateIndex
CREATE INDEX `QuoteLine_quoteId_sortOrder_idx` ON `QuoteLine`(`quoteId`, `sortOrder`);

-- AddForeignKey
ALTER TABLE `Quote` ADD CONSTRAINT `Quote_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `Site`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QuoteEvent` ADD CONSTRAINT `QuoteEvent_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `Quote`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QuoteEvent` ADD CONSTRAINT `QuoteEvent_actorId_fkey` FOREIGN KEY (`actorId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: give existing quotes a site, their status timestamps and a
-- timeline that starts where they did.
UPDATE `Quote` q JOIN `Inspection` i ON i.`id` = q.`inspectionId`
  SET q.`siteId` = i.`siteId` WHERE q.`siteId` IS NULL;
UPDATE `Quote` q JOIN `Contract` c ON c.`quoteId` = q.`id`
  SET q.`acceptedAt` = c.`createdAt`, q.`siteId` = COALESCE(q.`siteId`, c.`siteId`)
  WHERE q.`status` = 'ACCEPTED';
UPDATE `Quote` SET `acceptedAt` = `updatedAt` WHERE `status` = 'ACCEPTED' AND `acceptedAt` IS NULL;
UPDATE `Quote` SET `sentAt` = `updatedAt` WHERE `status` = 'SENT' AND `sentAt` IS NULL;
UPDATE `Quote` SET `rejectedAt` = `updatedAt` WHERE `status` = 'REJECTED' AND `rejectedAt` IS NULL;

INSERT INTO `QuoteEvent` (`id`, `quoteId`, `kind`, `toStatus`, `actorId`, `createdAt`)
  SELECT UUID(), `id`, 'CREATED', 'DRAFT', `createdById`, `createdAt` FROM `Quote`;
INSERT INTO `QuoteEvent` (`id`, `quoteId`, `kind`, `toStatus`, `actorId`, `createdAt`)
  SELECT UUID(), `id`, 'SENT', 'SENT', NULL, `sentAt` FROM `Quote` WHERE `sentAt` IS NOT NULL;
INSERT INTO `QuoteEvent` (`id`, `quoteId`, `kind`, `toStatus`, `actorId`, `createdAt`)
  SELECT UUID(), `id`, 'ACCEPTED', 'ACCEPTED', NULL, `acceptedAt` FROM `Quote` WHERE `acceptedAt` IS NOT NULL;
INSERT INTO `QuoteEvent` (`id`, `quoteId`, `kind`, `toStatus`, `actorId`, `createdAt`)
  SELECT UUID(), `id`, 'REJECTED', 'REJECTED', NULL, `rejectedAt` FROM `Quote` WHERE `rejectedAt` IS NOT NULL;
INSERT INTO `QuoteEvent` (`id`, `quoteId`, `kind`, `toStatus`, `actorId`, `createdAt`)
  SELECT UUID(), `id`, 'EXPIRED', 'EXPIRED', NULL, `updatedAt` FROM `Quote` WHERE `status` = 'EXPIRED';
