-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "reassureAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "conversation_reassureAt_idx" ON "conversation"("reassureAt");
