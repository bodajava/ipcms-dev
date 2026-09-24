-- AlterTable
ALTER TABLE `ChecklistItem` ADD COLUMN `weight` INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `ChecklistTemplate` ADD COLUMN `passMark` INTEGER NOT NULL DEFAULT 80,
    ADD COLUMN `purpose` ENUM('SERVICE', 'QA_AUDIT') NOT NULL DEFAULT 'SERVICE';

-- AlterTable
ALTER TABLE `Complaint` MODIFY `description` TEXT NOT NULL,
    MODIFY `rootCause` TEXT NULL,
    MODIFY `correctiveAction` TEXT NULL;

-- AlterTable
ALTER TABLE `SafetyIncident` MODIFY `description` TEXT NOT NULL,
    MODIFY `rootCause` TEXT NULL,
    MODIFY `correctiveAction` TEXT NULL;

-- CreateTable
CREATE TABLE `QualityAudit` (
    `id` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `kind` ENUM('WORK_ORDER', 'SITE', 'PROCESS') NOT NULL DEFAULT 'WORK_ORDER',
    `status` ENUM('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PLANNED',
    `templateId` VARCHAR(191) NOT NULL,
    `workOrderId` VARCHAR(191) NULL,
    `siteId` VARCHAR(191) NULL,
    `branchId` VARCHAR(191) NULL,
    `auditorId` VARCHAR(191) NOT NULL,
    `auditeeId` VARCHAR(191) NULL,
    `scheduledAt` DATETIME(3) NOT NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `passMark` INTEGER NOT NULL,
    `scorePercent` DECIMAL(5, 2) NULL,
    `outcome` ENUM('PASS', 'CONDITIONAL', 'FAIL') NULL,
    `criticalFailures` INTEGER NOT NULL DEFAULT 0,
    `customerRating` INTEGER NULL,
    `summary` TEXT NULL,
    `photoUrls` JSON NOT NULL,
    `cancelReason` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `QualityAudit_reference_key`(`reference`),
    INDEX `QualityAudit_status_idx`(`status`),
    INDEX `QualityAudit_scheduledAt_idx`(`scheduledAt`),
    INDEX `QualityAudit_completedAt_idx`(`completedAt`),
    INDEX `QualityAudit_auditorId_idx`(`auditorId`),
    INDEX `QualityAudit_auditeeId_idx`(`auditeeId`),
    INDEX `QualityAudit_workOrderId_idx`(`workOrderId`),
    INDEX `QualityAudit_siteId_idx`(`siteId`),
    INDEX `QualityAudit_branchId_idx`(`branchId`),
    INDEX `QualityAudit_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `QualityAuditAnswer` (
    `id` VARCHAR(191) NOT NULL,
    `auditId` VARCHAR(191) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `result` ENUM('PASS', 'FAIL', 'NOT_APPLICABLE') NOT NULL,
    `note` TEXT NULL,
    `photoUrls` JSON NOT NULL,

    INDEX `QualityAuditAnswer_itemId_idx`(`itemId`),
    UNIQUE INDEX `QualityAuditAnswer_auditId_itemId_key`(`auditId`, `itemId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `NonConformance` (
    `id` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `source` ENUM('AUDIT', 'WORK_ORDER_REVIEW', 'COMPLAINT', 'INCIDENT', 'INTERNAL') NOT NULL,
    `status` ENUM('OPEN', 'ACTION_PLANNED', 'VERIFICATION', 'CLOSED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
    `severity` ENUM('LOW', 'MEDIUM', 'HIGH', 'CRITICAL') NOT NULL DEFAULT 'MEDIUM',
    `title` VARCHAR(191) NOT NULL,
    `description` TEXT NOT NULL,
    `auditId` VARCHAR(191) NULL,
    `checklistItemId` VARCHAR(191) NULL,
    `workOrderId` VARCHAR(191) NULL,
    `complaintId` VARCHAR(191) NULL,
    `incidentId` VARCHAR(191) NULL,
    `siteId` VARCHAR(191) NULL,
    `raisedById` VARCHAR(191) NOT NULL,
    `ownerId` VARCHAR(191) NULL,
    `dueDate` DATETIME(3) NULL,
    `rootCause` TEXT NULL,
    `rootCauseCategory` ENUM('PEOPLE', 'METHOD', 'MATERIAL', 'EQUIPMENT', 'ENVIRONMENT', 'MEASUREMENT') NULL,
    `closureNote` TEXT NULL,
    `closedById` VARCHAR(191) NULL,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `NonConformance_reference_key`(`reference`),
    INDEX `NonConformance_status_idx`(`status`),
    INDEX `NonConformance_source_idx`(`source`),
    INDEX `NonConformance_ownerId_idx`(`ownerId`),
    INDEX `NonConformance_dueDate_idx`(`dueDate`),
    INDEX `NonConformance_siteId_idx`(`siteId`),
    INDEX `NonConformance_auditId_idx`(`auditId`),
    INDEX `NonConformance_complaintId_idx`(`complaintId`),
    INDEX `NonConformance_incidentId_idx`(`incidentId`),
    INDEX `NonConformance_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CorrectiveAction` (
    `id` VARCHAR(191) NOT NULL,
    `reference` VARCHAR(191) NOT NULL,
    `nonConformanceId` VARCHAR(191) NOT NULL,
    `kind` ENUM('CORRECTION', 'CORRECTIVE', 'PREVENTIVE') NOT NULL,
    `status` ENUM('OPEN', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'CANCELLED') NOT NULL DEFAULT 'OPEN',
    `description` TEXT NOT NULL,
    `ownerId` VARCHAR(191) NOT NULL,
    `dueDate` DATETIME(3) NOT NULL,
    `startedAt` DATETIME(3) NULL,
    `completedAt` DATETIME(3) NULL,
    `completionNote` TEXT NULL,
    `evidenceUrls` JSON NOT NULL,
    `verifiedById` VARCHAR(191) NULL,
    `verifiedAt` DATETIME(3) NULL,
    `verificationNote` TEXT NULL,
    `reopenedCount` INTEGER NOT NULL DEFAULT 0,
    `cancelReason` VARCHAR(191) NULL,
    `retreatmentVisitId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `CorrectiveAction_reference_key`(`reference`),
    INDEX `CorrectiveAction_nonConformanceId_idx`(`nonConformanceId`),
    INDEX `CorrectiveAction_ownerId_status_idx`(`ownerId`, `status`),
    INDEX `CorrectiveAction_status_dueDate_idx`(`status`, `dueDate`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `ChecklistTemplate`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_workOrderId_fkey` FOREIGN KEY (`workOrderId`) REFERENCES `WorkOrder`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `Site`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_auditorId_fkey` FOREIGN KEY (`auditorId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAudit` ADD CONSTRAINT `QualityAudit_auditeeId_fkey` FOREIGN KEY (`auditeeId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAuditAnswer` ADD CONSTRAINT `QualityAuditAnswer_auditId_fkey` FOREIGN KEY (`auditId`) REFERENCES `QualityAudit`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `QualityAuditAnswer` ADD CONSTRAINT `QualityAuditAnswer_itemId_fkey` FOREIGN KEY (`itemId`) REFERENCES `ChecklistItem`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_auditId_fkey` FOREIGN KEY (`auditId`) REFERENCES `QualityAudit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_checklistItemId_fkey` FOREIGN KEY (`checklistItemId`) REFERENCES `ChecklistItem`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_workOrderId_fkey` FOREIGN KEY (`workOrderId`) REFERENCES `WorkOrder`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_complaintId_fkey` FOREIGN KEY (`complaintId`) REFERENCES `Complaint`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_incidentId_fkey` FOREIGN KEY (`incidentId`) REFERENCES `SafetyIncident`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_siteId_fkey` FOREIGN KEY (`siteId`) REFERENCES `Site`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_raisedById_fkey` FOREIGN KEY (`raisedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `NonConformance` ADD CONSTRAINT `NonConformance_closedById_fkey` FOREIGN KEY (`closedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CorrectiveAction` ADD CONSTRAINT `CorrectiveAction_nonConformanceId_fkey` FOREIGN KEY (`nonConformanceId`) REFERENCES `NonConformance`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CorrectiveAction` ADD CONSTRAINT `CorrectiveAction_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CorrectiveAction` ADD CONSTRAINT `CorrectiveAction_verifiedById_fkey` FOREIGN KEY (`verifiedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CorrectiveAction` ADD CONSTRAINT `CorrectiveAction_retreatmentVisitId_fkey` FOREIGN KEY (`retreatmentVisitId`) REFERENCES `Visit`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
