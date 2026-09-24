-- AlterTable
ALTER TABLE `Site` ADD COLUMN `latitude` DOUBLE NULL,
    ADD COLUMN `longitude` DOUBLE NULL;

-- CreateTable
CREATE TABLE `MonitoringDevice` (
    `id` VARCHAR(191) NOT NULL,
    `siteId` VARCHAR(191) NOT NULL,
    `areaId` VARCHAR(191) NULL,
    `code` VARCHAR(191) NOT NULL,
    `type` ENUM('RODENT_BAIT_STATION', 'RODENT_TRAP', 'INSECT_LIGHT_TRAP', 'GLUE_BOARD', 'PHEROMONE_TRAP', 'OTHER') NOT NULL,
    `placement` ENUM('INTERNAL', 'EXTERNAL', 'PERIMETER') NOT NULL DEFAULT 'INTERNAL',
    `locationNote` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `locationAccuracyM` DOUBLE NULL,
    `locatedAt` DATETIME(3) NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `installedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `retiredAt` DATETIME(3) NULL,
    `notes` TEXT NULL,
    `lastReadingAt` DATETIME(3) NULL,
    `lastCondition` ENUM('OK', 'DAMAGED', 'MISSING', 'INACCESSIBLE') NULL,
    `lastActivity` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `MonitoringDevice_siteId_isActive_idx`(`siteId`, `isActive`),
    INDEX `MonitoringDevice_areaId_idx`(`areaId`),
    UNIQUE INDEX `MonitoringDevice_siteId_code_key`(`siteId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `DeviceReading` (
    `id` VARCHAR(191) NOT NULL,
    `workOrderId` VARCHAR(191) NOT NULL,
    `deviceId` VARCHAR(191) NOT NULL,
    `condition` ENUM('OK', 'DAMAGED', 'MISSING', 'INACCESSIBLE') NOT NULL DEFAULT 'OK',
    `activity` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NULL,
    `pestTypeId` VARCHAR(191) NULL,
    `catchCount` INTEGER NULL,
    `baitConsumedPct` INTEGER NULL,
    `baitReplaced` BOOLEAN NOT NULL DEFAULT false,
    `deviceReplaced` BOOLEAN NOT NULL DEFAULT false,
    `scanned` BOOLEAN NOT NULL DEFAULT false,
    `notes` TEXT NULL,
    `recordedById` VARCHAR(191) NOT NULL,
    `recordedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `DeviceReading_deviceId_recordedAt_idx`(`deviceId`, `recordedAt`),
    INDEX `DeviceReading_pestTypeId_idx`(`pestTypeId`),
    INDEX `DeviceReading_recordedById_idx`(`recordedById`),
    UNIQUE INDEX `DeviceReading_workOrderId_deviceId_key`(`workOrderId`, `deviceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `MonitoringDevice` ADD CONSTRAINT `MonitoringDevice_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `Site`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MonitoringDevice` ADD CONSTRAINT `MonitoringDevice_areaId_fkey` FOREIGN KEY (`areaId`) REFERENCES `SiteArea`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeviceReading` ADD CONSTRAINT `DeviceReading_workOrderId_fkey` FOREIGN KEY (`workOrderId`) REFERENCES `WorkOrder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeviceReading` ADD CONSTRAINT `DeviceReading_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `MonitoringDevice`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeviceReading` ADD CONSTRAINT `DeviceReading_pestTypeId_fkey` FOREIGN KEY (`pestTypeId`) REFERENCES `PestType`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `DeviceReading` ADD CONSTRAINT `DeviceReading_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
