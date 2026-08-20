-- CreateEnum
CREATE TYPE "InterventionKind" AS ENUM ('CHEMICAL', 'BAIT_AND_TRAPS', 'MECHANICAL', 'PROOFING', 'SANITATION', 'MONITORING', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "InterventionOwner" AS ENUM ('COMPANY', 'CUSTOMER');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "unitCost" DECIMAL(12,4);

-- AlterTable
ALTER TABLE "ProductBatch" ADD COLUMN     "unitCost" DECIMAL(12,4);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "hourlyRate" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "TreatmentPlan" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "summary" TEXT,
    "agreedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentPlanItem" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" "InterventionKind" NOT NULL,
    "owner" "InterventionOwner" NOT NULL DEFAULT 'COMPANY',
    "description" TEXT NOT NULL,
    "frequency" TEXT,
    "pestTypeId" TEXT,

    CONSTRAINT "TreatmentPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentPlan_reference_key" ON "TreatmentPlan"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentPlan_inspectionId_key" ON "TreatmentPlan"("inspectionId");

-- CreateIndex
CREATE INDEX "TreatmentPlanItem_planId_idx" ON "TreatmentPlanItem"("planId");

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentPlanItem_planId_order_key" ON "TreatmentPlanItem"("planId", "order");

-- AddForeignKey
ALTER TABLE "TreatmentPlan" ADD CONSTRAINT "TreatmentPlan_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "Inspection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentPlanItem" ADD CONSTRAINT "TreatmentPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "TreatmentPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentPlanItem" ADD CONSTRAINT "TreatmentPlanItem_pestTypeId_fkey" FOREIGN KEY ("pestTypeId") REFERENCES "PestType"("id") ON DELETE SET NULL ON UPDATE CASCADE;
