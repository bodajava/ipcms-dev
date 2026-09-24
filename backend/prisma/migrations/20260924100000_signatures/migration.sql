-- AlterTable
ALTER TABLE `Contract` MODIFY `scope` TEXT NULL,
    MODIFY `terms` TEXT NULL;

-- AlterTable
ALTER TABLE `WorkOrder` MODIFY `customerSignature` TEXT NULL;

-- CreateTable
CREATE TABLE `Signature` (
    `id` VARCHAR(191) NOT NULL,
    `subject` ENUM('CONTRACT', 'INSPECTION', 'WORK_ORDER') NOT NULL,
    `party` ENUM('CUSTOMER', 'COMPANY', 'INSPECTOR', 'TECHNICIAN') NOT NULL,
    `contractId` VARCHAR(191) NULL,
    `inspectionId` VARCHAR(191) NULL,
    `workOrderId` VARCHAR(191) NULL,
    `imageKey` VARCHAR(191) NOT NULL,
    `imageSha256` CHAR(64) NOT NULL,
    `contentHash` CHAR(64) NULL,
    `method` ENUM('PEN', 'TOUCH', 'MOUSE') NULL,
    `signerName` VARCHAR(191) NOT NULL,
    `signerTitle` VARCHAR(191) NULL,
    `signerUserId` VARCHAR(191) NULL,
    `capturedById` VARCHAR(191) NOT NULL,
    `signedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `ip` VARCHAR(191) NULL,
    `userAgent` VARCHAR(512) NULL,
    `voidedAt` DATETIME(3) NULL,
    `voidedById` VARCHAR(191) NULL,
    `voidReason` VARCHAR(191) NULL,

    INDEX `Signature_contractId_party_idx`(`contractId`, `party`),
    INDEX `Signature_inspectionId_party_idx`(`inspectionId`, `party`),
    INDEX `Signature_workOrderId_party_idx`(`workOrderId`, `party`),
    INDEX `Signature_signerUserId_idx`(`signerUserId`),
    INDEX `Signature_capturedById_idx`(`capturedById`),
    INDEX `Signature_voidedById_idx`(`voidedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_contractId_fkey` FOREIGN KEY (`contractId`) REFERENCES `Contract`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_inspectionId_fkey` FOREIGN KEY (`inspectionId`) REFERENCES `Inspection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_workOrderId_fkey` FOREIGN KEY (`workOrderId`) REFERENCES `WorkOrder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_signerUserId_fkey` FOREIGN KEY (`signerUserId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_capturedById_fkey` FOREIGN KEY (`capturedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Signature` ADD CONSTRAINT `Signature_voidedById_fkey` FOREIGN KEY (`voidedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
