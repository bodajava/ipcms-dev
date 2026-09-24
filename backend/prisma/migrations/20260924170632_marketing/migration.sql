-- AlterTable
ALTER TABLE `Expense` ADD COLUMN `campaignId` VARCHAR(191) NULL,
    MODIFY `category` ENUM('FUEL', 'VEHICLE_MAINTENANCE', 'EQUIPMENT', 'MATERIALS_PURCHASE', 'SALARIES', 'RENT', 'UTILITIES', 'LICENCES', 'MARKETING', 'OTHER') NOT NULL;

-- AlterTable
ALTER TABLE `Quote` ADD COLUMN `leadId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `MarketingCampaign` (
    `id` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `channel` ENUM('FACEBOOK', 'INSTAGRAM', 'TIKTOK', 'GOOGLE_ADS', 'WHATSAPP', 'SMS', 'EMAIL', 'WEBSITE', 'PRINT', 'OUTDOOR', 'RADIO_TV', 'EXHIBITION', 'FIELD', 'REFERRAL_PROGRAM', 'OTHER') NOT NULL,
    `status` ENUM('PLANNED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PLANNED',
    `objective` TEXT NULL,
    `targetAudience` VARCHAR(191) NULL,
    `startDate` DATETIME(3) NOT NULL,
    `endDate` DATETIME(3) NULL,
    `budget` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `branchId` VARCHAR(191) NULL,
    `ownerId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MarketingCampaign_reference_key`(`reference`),
    INDEX `MarketingCampaign_status_idx`(`status`),
    INDEX `MarketingCampaign_startDate_idx`(`startDate`),
    INDEX `MarketingCampaign_branchId_idx`(`branchId`),
    INDEX `MarketingCampaign_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MarketingAd` (
    `id` VARCHAR(191) NOT NULL,
    `campaignId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `channel` ENUM('FACEBOOK', 'INSTAGRAM', 'TIKTOK', 'GOOGLE_ADS', 'WHATSAPP', 'SMS', 'EMAIL', 'WEBSITE', 'PRINT', 'OUTDOOR', 'RADIO_TV', 'EXHIBITION', 'FIELD', 'REFERRAL_PROGRAM', 'OTHER') NULL,
    `placement` VARCHAR(191) NULL,
    `url` VARCHAR(1000) NULL,
    `trackingCode` VARCHAR(191) NULL,
    `status` ENUM('DRAFT', 'ACTIVE', 'PAUSED', 'ENDED') NOT NULL DEFAULT 'DRAFT',
    `startDate` DATETIME(3) NULL,
    `endDate` DATETIME(3) NULL,
    `impressions` INTEGER NOT NULL DEFAULT 0,
    `clicks` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MarketingAd_trackingCode_key`(`trackingCode`),
    INDEX `MarketingAd_campaignId_idx`(`campaignId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Lead` (
    `id` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `contactName` VARCHAR(191) NOT NULL,
    `companyName` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NOT NULL,
    `phoneNormalized` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NULL,
    `city` VARCHAR(191) NULL,
    `address` VARCHAR(191) NULL,
    `customerType` ENUM('RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'GOVERNMENT', 'HOSPITALITY', 'HEALTHCARE', 'EDUCATION', 'FOOD_SERVICE') NULL,
    `facilityType` ENUM('RESTAURANT', 'FOOD_PRODUCTION', 'WAREHOUSE', 'RETAIL', 'OFFICE', 'HOTEL', 'HOSPITAL', 'SCHOOL', 'RESIDENTIAL_BUILDING', 'OTHER') NULL,
    `interest` TEXT NULL,
    `estimatedValue` DECIMAL(12, 2) NULL,
    `source` ENUM('CAMPAIGN', 'REFERRAL', 'WEBSITE', 'SOCIAL_MEDIA', 'PHONE_CALL', 'WALK_IN', 'FIELD_VISIT', 'EXISTING_CUSTOMER', 'OTHER') NOT NULL,
    `referredBy` VARCHAR(191) NULL,
    `campaignId` VARCHAR(191) NULL,
    `adId` VARCHAR(191) NULL,
    `status` ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED', 'WON', 'LOST') NOT NULL DEFAULT 'NEW',
    `lostReason` ENUM('PRICE', 'COMPETITOR', 'NO_RESPONSE', 'NOT_INTERESTED', 'OUT_OF_SERVICE_AREA', 'DUPLICATE', 'OTHER') NULL,
    `lostNote` TEXT NULL,
    `assignedToId` VARCHAR(191) NULL,
    `createdById` VARCHAR(191) NOT NULL,
    `branchId` VARCHAR(191) NULL,
    `nextFollowUpAt` DATETIME(3) NULL,
    `contactedAt` DATETIME(3) NULL,
    `qualifiedAt` DATETIME(3) NULL,
    `quotedAt` DATETIME(3) NULL,
    `wonAt` DATETIME(3) NULL,
    `lostAt` DATETIME(3) NULL,
    `convertedAt` DATETIME(3) NULL,
    `customerId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Lead_reference_key`(`reference`),
    INDEX `Lead_status_idx`(`status`),
    INDEX `Lead_assignedToId_status_idx`(`assignedToId`, `status`),
    INDEX `Lead_campaignId_idx`(`campaignId`),
    INDEX `Lead_adId_idx`(`adId`),
    INDEX `Lead_phoneNormalized_idx`(`phoneNormalized`),
    INDEX `Lead_nextFollowUpAt_idx`(`nextFollowUpAt`),
    INDEX `Lead_customerId_idx`(`customerId`),
    INDEX `Lead_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MarketingActivity` (
    `id` VARCHAR(191) NOT NULL,
    `kind` ENUM('CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'SITE_VISIT', 'FIELD_CANVASS', 'EVENT', 'FOLLOW_UP', 'NOTE', 'STATUS_CHANGE') NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `leadId` VARCHAR(191) NULL,
    `campaignId` VARCHAR(191) NULL,
    `customerId` VARCHAR(191) NULL,
    `occurredAt` DATETIME(3) NOT NULL,
    `durationMinutes` INTEGER NULL,
    `location` VARCHAR(191) NULL,
    `latitude` DECIMAL(9, 6) NULL,
    `longitude` DECIMAL(9, 6) NULL,
    `outcome` VARCHAR(191) NULL,
    `notes` TEXT NULL,
    `fromStatus` ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED', 'WON', 'LOST') NULL,
    `toStatus` ENUM('NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED', 'WON', 'LOST') NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MarketingActivity_userId_occurredAt_idx`(`userId`, `occurredAt`),
    INDEX `MarketingActivity_leadId_idx`(`leadId`),
    INDEX `MarketingActivity_campaignId_idx`(`campaignId`),
    INDEX `MarketingActivity_occurredAt_idx`(`occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MarketingTarget` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `month` DATETIME(3) NOT NULL,
    `leadsTarget` INTEGER NOT NULL DEFAULT 0,
    `wonTarget` INTEGER NOT NULL DEFAULT 0,
    `visitsTarget` INTEGER NOT NULL DEFAULT 0,
    `revenueTarget` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `setById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `MarketingTarget_userId_month_key`(`userId`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `Expense_campaignId_idx` ON `Expense`(`campaignId`);

-- CreateIndex
CREATE INDEX `Quote_leadId_idx` ON `Quote`(`leadId`);

-- AddForeignKey
ALTER TABLE `Quote` ADD CONSTRAINT `Quote_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `Lead`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Expense` ADD CONSTRAINT `Expense_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `MarketingCampaign`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingCampaign` ADD CONSTRAINT `MarketingCampaign_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingCampaign` ADD CONSTRAINT `MarketingCampaign_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingCampaign` ADD CONSTRAINT `MarketingCampaign_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingAd` ADD CONSTRAINT `MarketingAd_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `MarketingCampaign`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `MarketingCampaign`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_adId_fkey` FOREIGN KEY (`adId`) REFERENCES `MarketingAd`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Lead` ADD CONSTRAINT `Lead_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingActivity` ADD CONSTRAINT `MarketingActivity_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingActivity` ADD CONSTRAINT `MarketingActivity_leadId_fkey` FOREIGN KEY (`leadId`) REFERENCES `Lead`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingActivity` ADD CONSTRAINT `MarketingActivity_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `MarketingCampaign`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingActivity` ADD CONSTRAINT `MarketingActivity_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingTarget` ADD CONSTRAINT `MarketingTarget_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MarketingTarget` ADD CONSTRAINT `MarketingTarget_setById_fkey` FOREIGN KEY (`setById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
