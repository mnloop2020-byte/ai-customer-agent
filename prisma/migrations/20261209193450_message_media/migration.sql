-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'STORED', 'FAILED', 'TOO_LARGE');

-- CreateEnum
CREATE TYPE "TranscriptStatus" AS ENUM ('NONE', 'PENDING', 'DONE', 'FAILED', 'OFF');

-- CreateTable
CREATE TABLE "message_media" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "kind" "MessageContentType" NOT NULL,
    "providerMediaId" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "sha256" TEXT,
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "claimedUntil" TIMESTAMP(3),
    "failureCode" TEXT,
    "storageKey" TEXT,
    "transcriptStatus" "TranscriptStatus" NOT NULL DEFAULT 'NONE',
    "transcript" TEXT,
    "transcriptModel" TEXT,
    "audioSeconds" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "message_media_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "message_media_status_nextAttemptAt_idx" ON "message_media"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "message_media_transcriptStatus_nextAttemptAt_idx" ON "message_media"("transcriptStatus", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "message_media_workspaceId_id_key" ON "message_media"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "message_media_workspaceId_messageId_key" ON "message_media"("workspaceId", "messageId");

-- AddForeignKey
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_workspaceId_messageId_fkey" FOREIGN KEY ("workspaceId", "messageId") REFERENCES "message"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
