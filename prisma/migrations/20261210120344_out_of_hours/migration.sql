-- AlterEnum
ALTER TYPE "AgentOutcome" ADD VALUE 'CLOSED_ACK';

-- AlterEnum
ALTER TYPE "NeedsHumanReason" ADD VALUE 'COMPLAINT';

-- AlterTable
ALTER TABLE "agent_settings" ADD COLUMN     "alwaysOpen" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "closedNoticeUntil" TIMESTAMP(3),
ADD COLUMN     "needsHumanWhileClosed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "closure" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "closure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "closure_workspaceId_endDate_idx" ON "closure"("workspaceId", "endDate");

-- CreateIndex
CREATE UNIQUE INDEX "closure_workspaceId_id_key" ON "closure"("workspaceId", "id");

-- AddForeignKey
ALTER TABLE "closure" ADD CONSTRAINT "closure_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data (Part 4c, hand-added): hours are now required to keep the agent on. An enabled agent with no periods on
-- any day (and, necessarily, not "always open": the column is new) is turned off; the settings page explains why.
UPDATE "agent_settings" SET "enabled" = false
WHERE "enabled" = true
  AND "alwaysOpen" = false
  AND NOT EXISTS (SELECT 1 FROM jsonb_each("openingHours") e WHERE jsonb_array_length(e.value) > 0);
