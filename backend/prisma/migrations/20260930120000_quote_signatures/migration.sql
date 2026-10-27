-- AlterTable
ALTER TABLE `Signature` ADD COLUMN `quoteId` VARCHAR(191) NULL,
    MODIFY `subject` ENUM('CONTRACT', 'INSPECTION', 'WORK_ORDER', 'QUOTE') NOT NULL;

-- CreateIndex
CREATE INDEX `Signature_quoteId_party_idx` ON `Signature`(`quoteId`, `party`);

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `Quote`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
