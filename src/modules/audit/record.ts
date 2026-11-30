import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/shared/db/client";

export type AuditEntry = {
  workspaceId: string;
  actorType: "USER" | "AI" | "SYSTEM";
  actorId?: string;
  action: string; // e.g. "workspace.created", "member.invited"
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>; // never put personal data (emails, phones, message text) here
};

/** Appends one audit log entry. The only place allowed to write audit_log directly. */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  await prisma.auditLog.create({
    data: { ...entry, metadata: entry.metadata as Prisma.InputJsonValue | undefined },
  });
}
