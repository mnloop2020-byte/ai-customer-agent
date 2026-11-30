-- CreateEnum
CREATE TYPE "KnowledgeKind" AS ENUM ('SERVICE', 'BRANCH', 'POLICY', 'FAQ');

-- CreateEnum
CREATE TYPE "KnowledgeStatus" AS ENUM ('ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "UnansweredStatus" AS ENUM ('OPEN', 'ANSWERED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AgentOutcome" AS ENUM ('ANSWERED', 'UNKNOWN', 'HANDOFF', 'GUARD_BLOCKED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "NeedsHumanReason" AS ENUM ('AGENT_UNKNOWN', 'CUSTOMER_REQUEST', 'MEDICAL', 'AGENT_ERROR');

-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "agentPaused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "needsHuman" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "needsHumanReason" "NeedsHumanReason";

-- CreateTable
CREATE TABLE "agent_settings" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "businessDescription" TEXT NOT NULL DEFAULT '',
    "openingHours" JSONB NOT NULL DEFAULT '{"sun":[],"mon":[],"tue":[],"wed":[],"thu":[],"fri":[],"sat":[]}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_item" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "KnowledgeKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "priceAmount" DECIMAL(10,2),
    "priceCurrency" TEXT NOT NULL DEFAULT 'SAR',
    "priceFrom" BOOLEAN NOT NULL DEFAULT false,
    "status" "KnowledgeStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unanswered_question" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "status" "UnansweredStatus" NOT NULL DEFAULT 'OPEN',
    "knowledgeItemId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unanswered_question_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_run" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "triggerMessageId" TEXT NOT NULL,
    "replyMessageId" TEXT,
    "outcome" "AgentOutcome",
    "skipReason" TEXT,
    "sourceIds" TEXT[],
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_run_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_settings_workspaceId_key" ON "agent_settings"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "agent_settings_workspaceId_id_key" ON "agent_settings"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "knowledge_item_workspaceId_status_kind_idx" ON "knowledge_item"("workspaceId", "status", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_item_workspaceId_id_key" ON "knowledge_item"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "unanswered_question_workspaceId_status_createdAt_idx" ON "unanswered_question"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "unanswered_question_workspaceId_id_key" ON "unanswered_question"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_run_triggerMessageId_key" ON "agent_run"("triggerMessageId");

-- CreateIndex
CREATE INDEX "agent_run_workspaceId_createdAt_idx" ON "agent_run"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "agent_run_workspaceId_conversationId_idx" ON "agent_run"("workspaceId", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "agent_run_workspaceId_id_key" ON "agent_run"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "conversation_workspaceId_needsHuman_idx" ON "conversation"("workspaceId", "needsHuman");

-- AddForeignKey
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_item" ADD CONSTRAINT "knowledge_item_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_workspaceId_conversationId_fkey" FOREIGN KEY ("workspaceId", "conversationId") REFERENCES "conversation"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_workspaceId_messageId_fkey" FOREIGN KEY ("workspaceId", "messageId") REFERENCES "message"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "unanswered_question" ADD CONSTRAINT "unanswered_question_workspaceId_knowledgeItemId_fkey" FOREIGN KEY ("workspaceId", "knowledgeItemId") REFERENCES "knowledge_item"("workspaceId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_workspaceId_conversationId_fkey" FOREIGN KEY ("workspaceId", "conversationId") REFERENCES "conversation"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_workspaceId_triggerMessageId_fkey" FOREIGN KEY ("workspaceId", "triggerMessageId") REFERENCES "message"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
