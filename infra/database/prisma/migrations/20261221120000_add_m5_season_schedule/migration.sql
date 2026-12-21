-- AlterTable
ALTER TABLE "retail_campaigns" ADD COLUMN     "schedule_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "retail_campaigns_schedule_key_key" ON "retail_campaigns"("schedule_key");
