-- AlterTable
ALTER TABLE `Role` ADD COLUMN `permissionsSeededAt` DATETIME(3) NULL,
    MODIFY `name` ENUM('SENIOR_MANAGEMENT', 'OPERATIONS_MANAGER', 'SALES', 'SUPERVISOR', 'TECHNICIAN', 'WAREHOUSE', 'FINANCE', 'QUALITY_OFFICER', 'MARKETING') NOT NULL;

-- CreateTable
CREATE TABLE `Permission` (
    `key` VARCHAR(64) NOT NULL,
    `module` VARCHAR(32) NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `deprecatedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Permission_module_idx`(`module`),
    PRIMARY KEY (`key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RolePermission` (
    `id` VARCHAR(191) NOT NULL,
    `roleId` VARCHAR(191) NOT NULL,
    `permissionKey` VARCHAR(64) NOT NULL,
    `grantedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `RolePermission_permissionKey_idx`(`permissionKey`),
    INDEX `RolePermission_grantedById_idx`(`grantedById`),
    UNIQUE INDEX `RolePermission_roleId_permissionKey_key`(`roleId`, `permissionKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `UserPermissionOverride` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `permissionKey` VARCHAR(64) NOT NULL,
    `effect` ENUM('ALLOW', 'DENY') NOT NULL,
    `reason` VARCHAR(191) NULL,
    `expiresAt` DATETIME(3) NULL,
    `grantedById` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `UserPermissionOverride_permissionKey_idx`(`permissionKey`),
    INDEX `UserPermissionOverride_grantedById_idx`(`grantedById`),
    UNIQUE INDEX `UserPermissionOverride_userId_permissionKey_key`(`userId`, `permissionKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `RolePermission` ADD CONSTRAINT `RolePermission_roleId_fkey` FOREIGN KEY (`roleId`) REFERENCES `Role`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RolePermission` ADD CONSTRAINT `RolePermission_permissionKey_fkey` FOREIGN KEY (`permissionKey`) REFERENCES `Permission`(`key`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RolePermission` ADD CONSTRAINT `RolePermission_grantedById_fkey` FOREIGN KEY (`grantedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserPermissionOverride` ADD CONSTRAINT `UserPermissionOverride_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserPermissionOverride` ADD CONSTRAINT `UserPermissionOverride_permissionKey_fkey` FOREIGN KEY (`permissionKey`) REFERENCES `Permission`(`key`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `UserPermissionOverride` ADD CONSTRAINT `UserPermissionOverride_grantedById_fkey` FOREIGN KEY (`grantedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing installs never re-run the setup wizard, and AuthService.createUser
-- refuses a role with no Role row, so the new role's row is created here.
-- (PermissionsService also upserts every role on boot; this keeps the database
-- correct even before the API has started once.)
INSERT INTO `Role` (`id`, `name`)
SELECT UUID(), 'MARKETING' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM `Role` WHERE `name` = 'MARKETING');
