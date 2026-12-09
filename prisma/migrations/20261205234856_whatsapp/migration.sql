-- CreateEnum
CREATE TYPE "MessageContentType" AS ENUM ('TEXT', 'AUDIO', 'IMAGE', 'VIDEO', 'DOCUMENT', 'STICKER', 'LOCATION', 'CONTACTS', 'UNSUPPORTED');

-- AlterEnum
ALTER TYPE "AgentOutcome" ADD VALUE 'ASKED_TO_WRITE';

-- AlterEnum
ALTER TYPE "IdentityKind" ADD VALUE 'WHATSAPP_USER';

-- AlterEnum
ALTER TYPE "NeedsHumanReason" ADD VALUE 'NON_TEXT';

-- AlterTable
ALTER TABLE "message" ADD COLUMN     "claimedUntil" TIMESTAMP(3),
ADD COLUMN     "contentType" "MessageContentType" NOT NULL DEFAULT 'TEXT',
ADD COLUMN     "failureCode" TEXT,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3),
ADD COLUMN     "sendAttempts" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "whatsapp_number" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "phoneNumberId" TEXT NOT NULL,
    "wabaId" TEXT NOT NULL,
    "displayPhoneNumber" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_number_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_number_workspaceId_key" ON "whatsapp_number"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_number_phoneNumberId_key" ON "whatsapp_number"("phoneNumberId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_number_workspaceId_id_key" ON "whatsapp_number"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "conversation_awaitingReply_lastMessageAt_idx" ON "conversation"("awaitingReply", "lastMessageAt");

-- CreateIndex
CREATE INDEX "message_status_nextAttemptAt_idx" ON "message"("status", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "whatsapp_number" ADD CONSTRAINT "whatsapp_number_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
