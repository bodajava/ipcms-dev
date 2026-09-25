-- AlterTable
ALTER TABLE `Complaint` ADD COLUMN `channel` ENUM('STAFF', 'PORTAL') NOT NULL DEFAULT 'STAFF',
    ADD COLUMN `raisedById` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `Role` MODIFY `name` ENUM('SENIOR_MANAGEMENT', 'OPERATIONS_MANAGER', 'SALES', 'SUPERVISOR', 'TECHNICIAN', 'WAREHOUSE', 'FINANCE', 'QUALITY_OFFICER', 'MARKETING', 'CUSTOMER') NOT NULL;

-- AlterTable
ALTER TABLE `User` ADD COLUMN `customerContactId` VARCHAR(191) NULL,
    ADD COLUMN `customerId` VARCHAR(191) NULL,
    ADD COLUMN `lastLoginAt` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `Complaint_raisedById_idx` ON `Complaint`(`raisedById`);

-- CreateIndex
CREATE UNIQUE INDEX `User_customerContactId_key` ON `User`(`customerContactId`);

-- CreateIndex
CREATE INDEX `User_customerId_idx` ON `User`(`customerId`);

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `Customer`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `User` ADD CONSTRAINT `User_customerContactId_fkey` FOREIGN KEY (`customerContactId`) REFERENCES `CustomerContact`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Complaint` ADD CONSTRAINT `Complaint_raisedById_fkey` FOREIGN KEY (`raisedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- The CUSTOMER role row. Roles are otherwise created by setup, the seeds and
-- the permissions sync on boot; inserting it here lets an existing install
-- issue portal logins before the next restart.
INSERT INTO `Role` (`id`, `name`)
SELECT UUID(), 'CUSTOMER'
WHERE NOT EXISTS (SELECT 1 FROM `Role` WHERE `name` = 'CUSTOMER');
