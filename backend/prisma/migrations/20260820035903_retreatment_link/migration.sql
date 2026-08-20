-- AlterTable
ALTER TABLE "Visit" ADD COLUMN     "causedByComplaintId" TEXT,
ADD COLUMN     "retreatmentOfId" TEXT,
ADD COLUMN     "retreatmentReason" TEXT;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_retreatmentOfId_fkey" FOREIGN KEY ("retreatmentOfId") REFERENCES "Visit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Visit" ADD CONSTRAINT "Visit_causedByComplaintId_fkey" FOREIGN KEY ("causedByComplaintId") REFERENCES "Complaint"("id") ON DELETE SET NULL ON UPDATE CASCADE;
