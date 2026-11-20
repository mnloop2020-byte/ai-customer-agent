import type { ConsentStatus, IdentitySource } from "@/generated/prisma/client";
import { recordAuditInTx } from "@/modules/audit/record";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import type { WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";

export type CurrentConsent = { status: ConsentStatus | "NONE"; at?: Date; source?: IdentitySource };

/**
 * Appends a marketing-consent record (history is never edited) with its activity and audit entry,
 * inside the caller's transaction. The contact must belong to ctx's workspace.
 */
export async function recordConsentInTx(
  tx: Tx,
  ctx: WorkspaceContext,
  contactId: string,
  status: ConsentStatus,
  source: IdentitySource,
): Promise<void> {
  const member = await tx.member.findUnique({
    where: { organizationId_userId: { organizationId: ctx.workspaceId, userId: ctx.userId } },
    select: { id: true },
  });
  await tx.contactConsent.create({
    data: { workspaceId: ctx.workspaceId, contactId, status, source, recordedByMemberId: member?.id },
  });
  await recordActivity(tx, {
    contactId,
    type: "CONSENT_CHANGED",
    actor: { type: "USER", id: ctx.userId },
    data: { status, source },
  });
  await recordAuditInTx(tx, {
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action: "consent.changed",
    entityType: "Contact",
    entityId: contactId,
    metadata: { status, source },
  });
}

/** The latest consent record of a contact; no record means NONE (treated as not consented). */
export async function currentConsent(ctx: WorkspaceContext, contactId: string): Promise<CurrentConsent> {
  const latest = await scopedDb(ctx).contactConsent.findFirst({
    where: { contactId, purpose: "MARKETING" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { status: true, source: true, createdAt: true },
  });
  return latest ? { status: latest.status, at: latest.createdAt, source: latest.source } : { status: "NONE" };
}
