import { z } from "zod";
import type { ConsentStatus, IdentitySource } from "@/generated/prisma/client";
import { recordAuditInTx } from "@/modules/audit/record";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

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

const consentInput = z.object({
  status: z.enum(["GRANTED", "REVOKED"]),
  source: z.enum(["MANUAL", "WHATSAPP", "WEB_CHAT"]),
});

/**
 * Records that a customer granted or withdrew marketing consent. Every change is a new row
 * (proof of when and how, for PDPL); the latest row is the current state.
 */
export async function recordConsent(
  headers: Headers,
  contactId: string,
  status: "GRANTED" | "REVOKED",
  source: "MANUAL" | "WHATSAPP" | "WEB_CHAT",
): Promise<void> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const parsed = consentInput.safeParse({ status, source });
  if (!parsed.success) throw new AppError("VALIDATION");

  await scopedDb(ctx).$transaction(async (tx) => {
    const contact = await tx.contact.findFirst({ where: { id: contactId }, select: { id: true } });
    if (!contact) throw new AppError("NOT_FOUND");
    await recordConsentInTx(tx, ctx, contactId, parsed.data.status, parsed.data.source);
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
