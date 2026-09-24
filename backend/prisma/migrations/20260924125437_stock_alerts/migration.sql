-- AlterTable
ALTER TABLE `CompanySettings` ADD COLUMN `expiryWarningDays` INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN `stockDigestHour` INTEGER NULL DEFAULT 7;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `emailDigest` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `ProductWarehouseLevel` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NOT NULL,
    `reorderLevel` DECIMAL(10, 3) NOT NULL,
    `targetLevel` DECIMAL(10, 3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `ProductWarehouseLevel_warehouseId_idx`(`warehouseId`),
    UNIQUE INDEX `ProductWarehouseLevel_productId_warehouseId_key`(`productId`, `warehouseId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `StockAlert` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('LOW_STOCK', 'WAREHOUSE_LOW_STOCK', 'EXPIRING', 'EXPIRED', 'NEGATIVE_STOCK', 'LEDGER_DRIFT') NOT NULL,
    `severity` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL,
    `status` ENUM('OPEN', 'ACKNOWLEDGED', 'RESOLVED') NOT NULL DEFAULT 'OPEN',
    `dedupeKey` VARCHAR(191) NOT NULL,
    `openKey` VARCHAR(191) NULL,
    `productId` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NULL,
    `batchId` VARCHAR(191) NULL,
    `quantity` DECIMAL(12, 3) NULL,
    `threshold` DECIMAL(12, 3) NULL,
    `expiryDate` DATETIME(3) NULL,
    `firstSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lastSeenAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `acknowledgedAt` DATETIME(3) NULL,
    `acknowledgedById` VARCHAR(191) NULL,
    `acknowledgeNote` VARCHAR(500) NULL,
    `resolvedAt` DATETIME(3) NULL,

    UNIQUE INDEX `StockAlert_openKey_key`(`openKey`),
    INDEX `StockAlert_status_kind_idx`(`status`, `kind`),
    INDEX `StockAlert_dedupeKey_idx`(`dedupeKey`),
    INDEX `StockAlert_productId_idx`(`productId`),
    INDEX `StockAlert_warehouseId_idx`(`warehouseId`),
    INDEX `StockAlert_batchId_idx`(`batchId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Notification` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `kind` ENUM('STOCK_ALERT') NOT NULL,
    `params` JSON NULL,
    `href` VARCHAR(191) NULL,
    `stockAlertId` VARCHAR(191) NULL,
    `readAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Notification_userId_readAt_idx`(`userId`, `readAt`),
    INDEX `Notification_userId_createdAt_idx`(`userId`, `createdAt`),
    INDEX `Notification_stockAlertId_idx`(`stockAlertId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ProductWarehouseLevel` ADD CONSTRAINT `ProductWarehouseLevel_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductWarehouseLevel` ADD CONSTRAINT `ProductWarehouseLevel_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockAlert` ADD CONSTRAINT `StockAlert_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockAlert` ADD CONSTRAINT `StockAlert_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `Warehouse`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockAlert` ADD CONSTRAINT `StockAlert_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `ProductBatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StockAlert` ADD CONSTRAINT `StockAlert_acknowledgedById_fkey` FOREIGN KEY (`acknowledgedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Notification` ADD CONSTRAINT `Notification_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Notification` ADD CONSTRAINT `Notification_stockAlertId_fkey` FOREIGN KEY (`stockAlertId`) REFERENCES `StockAlert`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
