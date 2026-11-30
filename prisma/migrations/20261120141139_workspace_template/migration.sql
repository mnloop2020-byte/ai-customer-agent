-- CreateEnum
CREATE TYPE "WorkspaceTemplate" AS ENUM ('GENERAL', 'CLINIC', 'REAL_ESTATE');

-- AlterTable
ALTER TABLE "organization" ADD COLUMN     "template" "WorkspaceTemplate" NOT NULL DEFAULT 'GENERAL';
