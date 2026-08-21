-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('FUEL', 'VEHICLE_MAINTENANCE', 'EQUIPMENT', 'MATERIALS_PURCHASE', 'SALARIES', 'RENT', 'UTILITIES', 'LICENCES', 'OTHER');

-- AlterEnum
ALTER TYPE "AssetKind" ADD VALUE 'TRAP';

-- CreateTable
CREATE TABLE "VisitObservation" (
    "id" TEXT NOT NULL,
    "workOrderId" TEXT NOT NULL,
    "pestTypeId" TEXT NOT NULL,
    "severity" "SeverityLevel" NOT NULL,
    "locationNote" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisitObservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "incurredOn" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "assetId" TEXT,
    "projectId" TEXT,
    "reference" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VisitObservation_workOrderId_idx" ON "VisitObservation"("workOrderId");

-- CreateIndex
CREATE INDEX "VisitObservation_pestTypeId_idx" ON "VisitObservation"("pestTypeId");

-- CreateIndex
CREATE INDEX "Expense_incurredOn_idx" ON "Expense"("incurredOn");

-- CreateIndex
CREATE INDEX "Expense_category_idx" ON "Expense"("category");

-- AddForeignKey
ALTER TABLE "VisitObservation" ADD CONSTRAINT "VisitObservation_workOrderId_fkey" FOREIGN KEY ("workOrderId") REFERENCES "WorkOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitObservation" ADD CONSTRAINT "VisitObservation_pestTypeId_fkey" FOREIGN KEY ("pestTypeId") REFERENCES "PestType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
