-- CreateEnum
CREATE TYPE "OutsideHoursStyle" AS ENUM ('SILENT', 'VIBRATE');

-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "alertPendingSince" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "notification_settings" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "emailEnabled" BOOLEAN NOT NULL,
    "outsideHours" "OutsideHoursStyle" NOT NULL DEFAULT 'SILENT',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscription" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMP(3),

    CONSTRAINT "push_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_settings_workspaceId_memberId_key" ON "notification_settings"("workspaceId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "notification_settings_workspaceId_id_key" ON "notification_settings"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "push_subscription_workspaceId_memberId_idx" ON "push_subscription"("workspaceId", "memberId");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscription_workspaceId_endpoint_key" ON "push_subscription"("workspaceId", "endpoint");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscription_workspaceId_id_key" ON "push_subscription"("workspaceId", "id");

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_workspaceId_memberId_fkey" FOREIGN KEY ("workspaceId", "memberId") REFERENCES "member"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_workspaceId_memberId_fkey" FOREIGN KEY ("workspaceId", "memberId") REFERENCES "member"("organizationId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
