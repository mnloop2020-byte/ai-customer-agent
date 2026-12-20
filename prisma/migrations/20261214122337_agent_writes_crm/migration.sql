-- AlterTable
ALTER TABLE "appointment_request" ADD COLUMN     "callbackPhone" TEXT,
ADD COLUMN     "windowExpired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "conversation" ADD COLUMN     "appointmentDraft" JSONB,
ADD COLUMN     "handoffSummary" TEXT;
