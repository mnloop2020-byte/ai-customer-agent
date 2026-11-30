-- CreateEnum
CREATE TYPE "IdentityKind" AS ENUM ('PHONE', 'EMAIL', 'WEB_VISITOR');

-- CreateEnum
CREATE TYPE "IdentitySource" AS ENUM ('MANUAL', 'WHATSAPP', 'WEB_CHAT');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'QUALIFIED', 'CONVERTED', 'LOST');

-- CreateEnum
CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecordSource" AS ENUM ('MANUAL', 'AGENT');

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('MARKETING');

-- CreateEnum
CREATE TYPE "ConsentStatus" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('CONTACT_CREATED', 'CONTACT_UPDATED', 'LEAD_OPENED', 'LEAD_STATUS_CHANGED', 'LEAD_VALUE_CHANGED', 'DETAILS_UPDATED', 'APPOINTMENT_REQUESTED', 'APPOINTMENT_CONFIRMED', 'APPOINTMENT_DECLINED', 'NOTE_ADDED', 'ASSIGNEE_CHANGED', 'NEXT_STEP_SET', 'NEXT_STEP_DONE', 'CONSENT_CHANGED');

-- CreateTable
CREATE TABLE "contact" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "primaryPhone" TEXT,
    "email" TEXT,
    "preferredLocale" TEXT,
    "assigneeMemberId" TEXT,
    "nextStepText" TEXT,
    "nextStepDueAt" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "searchText" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_identity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" "IdentityKind" NOT NULL,
    "value" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "source" "IdentitySource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_identity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "title" TEXT NOT NULL,
    "valueAmount" DECIMAL(12,2),
    "currency" TEXT NOT NULL,
    "expectedCloseAt" TIMESTAMP(3),
    "lostReason" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_request" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "leadId" TEXT,
    "service" TEXT NOT NULL,
    "preferredTimeText" TEXT NOT NULL,
    "status" "AppointmentStatus" NOT NULL DEFAULT 'PENDING',
    "confirmedFor" TIMESTAMP(3),
    "declineReason" TEXT,
    "source" "RecordSource" NOT NULL,
    "decidedByMemberId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_note" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "authorMemberId" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_consent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL DEFAULT 'MARKETING',
    "status" "ConsentStatus" NOT NULL,
    "source" "IdentitySource" NOT NULL,
    "recordedByMemberId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_activity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "type" "ActivityType" NOT NULL,
    "actorType" "ActorType" NOT NULL,
    "actorId" TEXT,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_activity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contact_workspaceId_lastActivityAt_idx" ON "contact"("workspaceId", "lastActivityAt");

-- CreateIndex
CREATE INDEX "contact_workspaceId_nextStepDueAt_idx" ON "contact"("workspaceId", "nextStepDueAt");

-- CreateIndex
CREATE UNIQUE INDEX "contact_workspaceId_id_key" ON "contact"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "contact_identity_workspaceId_contactId_idx" ON "contact_identity"("workspaceId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "contact_identity_workspaceId_kind_value_key" ON "contact_identity"("workspaceId", "kind", "value");

-- CreateIndex
CREATE INDEX "lead_workspaceId_status_idx" ON "lead"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "lead_workspaceId_contactId_idx" ON "lead"("workspaceId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_workspaceId_id_key" ON "lead"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "appointment_request_workspaceId_status_createdAt_idx" ON "appointment_request"("workspaceId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "appointment_request_workspaceId_contactId_idx" ON "appointment_request"("workspaceId", "contactId");

-- CreateIndex
CREATE INDEX "contact_note_workspaceId_contactId_createdAt_idx" ON "contact_note"("workspaceId", "contactId", "createdAt");

-- CreateIndex
CREATE INDEX "contact_consent_workspaceId_contactId_createdAt_idx" ON "contact_consent"("workspaceId", "contactId", "createdAt");

-- CreateIndex
CREATE INDEX "contact_activity_workspaceId_contactId_createdAt_idx" ON "contact_activity"("workspaceId", "contactId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "member_organizationId_id_key" ON "member"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "contact" ADD CONSTRAINT "contact_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact" ADD CONSTRAINT "contact_workspaceId_assigneeMemberId_fkey" FOREIGN KEY ("workspaceId", "assigneeMemberId") REFERENCES "member"("organizationId", "id") ON DELETE SET NULL ("assigneeMemberId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_identity" ADD CONSTRAINT "contact_identity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_identity" ADD CONSTRAINT "contact_identity_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead" ADD CONSTRAINT "lead_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_request" ADD CONSTRAINT "appointment_request_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_request" ADD CONSTRAINT "appointment_request_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_request" ADD CONSTRAINT "appointment_request_workspaceId_leadId_fkey" FOREIGN KEY ("workspaceId", "leadId") REFERENCES "lead"("workspaceId", "id") ON DELETE SET NULL ("leadId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_request" ADD CONSTRAINT "appointment_request_workspaceId_decidedByMemberId_fkey" FOREIGN KEY ("workspaceId", "decidedByMemberId") REFERENCES "member"("organizationId", "id") ON DELETE SET NULL ("decidedByMemberId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_note" ADD CONSTRAINT "contact_note_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_note" ADD CONSTRAINT "contact_note_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_note" ADD CONSTRAINT "contact_note_workspaceId_authorMemberId_fkey" FOREIGN KEY ("workspaceId", "authorMemberId") REFERENCES "member"("organizationId", "id") ON DELETE SET NULL ("authorMemberId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_consent" ADD CONSTRAINT "contact_consent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_consent" ADD CONSTRAINT "contact_consent_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_consent" ADD CONSTRAINT "contact_consent_workspaceId_recordedByMemberId_fkey" FOREIGN KEY ("workspaceId", "recordedByMemberId") REFERENCES "member"("organizationId", "id") ON DELETE SET NULL ("recordedByMemberId") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_activity" ADD CONSTRAINT "contact_activity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_activity" ADD CONSTRAINT "contact_activity_workspaceId_contactId_fkey" FOREIGN KEY ("workspaceId", "contactId") REFERENCES "contact"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written (not expressible in Prisma schema) --------------------------------

-- At most one open lead (NEW or QUALIFIED) per contact, even under concurrent requests.
CREATE UNIQUE INDEX "lead_one_open_per_contact" ON "lead" ("workspaceId", "contactId") WHERE "status" IN ('NEW', 'QUALIFIED');

-- Note: the composite member/lead FKs above use `ON DELETE SET NULL ("<column>")` (PostgreSQL 15+),
-- so deleting a member or lead clears only that column and never workspaceId.
