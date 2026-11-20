import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";

export type AuditLogEntry = {
  id: string;
  workspaceId: string;
  actorType: "USER" | "AI" | "SYSTEM";
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: Date;
};

/** Owner only: the most recent audit entries of the active workspace. */
export async function listAuditLog(headers: Headers, opts?: { take?: number }): Promise<AuditLogEntry[]> {
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  return scopedDb(ctx).auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: Math.min(opts?.take ?? 50, 200),
    select: {
      id: true,
      workspaceId: true,
      actorType: true,
      actorId: true,
      action: true,
      entityType: true,
      entityId: true,
      createdAt: true,
    },
  });
}
