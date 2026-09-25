-- AlterTable
ALTER TABLE `Asset` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Attendance` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Customer` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Inspection` MODIFY `foodAndWaterSources` TEXT NULL,
    MODIFY `entryPoints` TEXT NULL,
    MODIFY `hygieneAndStorage` TEXT NULL,
    MODIFY `contributingFactors` TEXT NULL,
    MODIFY `recommendations` TEXT NULL,
    MODIFY `previousTreatment` TEXT NULL,
    MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Payment` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Project` MODIFY `description` TEXT NULL;

-- AlterTable
ALTER TABLE `PurchaseOrder` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `PurchaseReceipt` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `ServiceType` MODIFY `description` TEXT NULL;

-- AlterTable
ALTER TABLE `Site` MODIFY `activityNotes` TEXT NULL,
    MODIFY `accessNotes` TEXT NULL,
    MODIFY `riskNotes` TEXT NULL;

-- AlterTable
ALTER TABLE `StaffCredential` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `StockMovement` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Supplier` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `TreatmentPlan` MODIFY `summary` TEXT NULL;

-- AlterTable
ALTER TABLE `TreatmentPlanItem` MODIFY `description` TEXT NOT NULL;

-- AlterTable
ALTER TABLE `Visit` MODIFY `notes` TEXT NULL,
    MODIFY `retreatmentReason` TEXT NULL;

-- AlterTable
ALTER TABLE `VisitObservation` MODIFY `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `WorkOrder` MODIFY `treatmentNotes` TEXT NULL,
    MODIFY `postServiceAdvice` TEXT NULL,
    MODIFY `reviewNotes` TEXT NULL;
