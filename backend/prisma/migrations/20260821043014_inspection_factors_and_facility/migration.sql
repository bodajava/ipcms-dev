-- CreateEnum
CREATE TYPE "FacilityType" AS ENUM ('RESTAURANT', 'FOOD_PRODUCTION', 'WAREHOUSE', 'RETAIL', 'OFFICE', 'HOTEL', 'HOSPITAL', 'SCHOOL', 'RESIDENTIAL_BUILDING', 'OTHER');

-- AlterTable
ALTER TABLE "Inspection" ADD COLUMN     "photoUrls" TEXT[];

-- AlterTable
ALTER TABLE "Site" ADD COLUMN     "activityNotes" TEXT,
ADD COLUMN     "facilityType" "FacilityType";
