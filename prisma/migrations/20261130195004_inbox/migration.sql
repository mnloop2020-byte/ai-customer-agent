-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "lastReadSeq" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unreadCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "quick_reply" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quick_reply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quick_reply_workspaceId_idx" ON "quick_reply"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "quick_reply_workspaceId_id_key" ON "quick_reply"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "conversation_workspaceId_lastMessageAt_idx" ON "conversation"("workspaceId", "lastMessageAt");

-- CreateIndex
CREATE INDEX "conversation_workspaceId_updatedAt_idx" ON "conversation"("workspaceId", "updatedAt");

-- AddForeignKey
ALTER TABLE "quick_reply" ADD CONSTRAINT "quick_reply_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
