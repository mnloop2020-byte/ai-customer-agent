import { Prisma } from "@/generated/prisma/client";
import { recordAuditInTx } from "@/modules/audit/record";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

/**
 * The workspace a WhatsApp webhook belongs to, resolved from Meta's phoneNumberId. Like PublicChatScope,
 * it does not come from a signed-in session: it has no userId/role, so it cannot reach staff functions.
 * Only the whatsapp module accepts it.
 */
export type WhatsAppScope = { readonly kind: "whatsapp"; workspaceId: string; phoneNumberId: string };

/**
 * The workspace of a business number, or null when no workspace linked it. This is the only unscoped
 * read of whatsapp_number (allowed in the tenant guard test): the workspace is unknown until it.
 */
export async function resolveWhatsAppNumber(phoneNumberId: string): Promise<WhatsAppScope | null> {
  if (typeof phoneNumberId !== "string" || phoneNumberId.length === 0 || phoneNumberId.length > 64) return null;
  const row = await prisma.whatsAppNumber.findUnique({
    where: { phoneNumberId },
    select: { workspaceId: true, phoneNumberId: true },
  });
  return row ? { kind: "whatsapp", workspaceId: row.workspaceId, phoneNumberId: row.phoneNumberId } : null;
}

/** The business number linked to this workspace, or null. */
export async function numberOfWorkspace(workspaceId: string): Promise<{ phoneNumberId: string } | null> {
  return scopedDb({ workspaceId }).whatsAppNumber.findFirst({ select: { phoneNumberId: true } });
}

/**
 * Links a business number to a workspace (one number per workspace; relinking replaces it). Run by the
 * operator through `npm run whatsapp:link` until Embedded Signup exists. Unknown slug → NOT_FOUND;
 * a number already linked to another workspace → CONFLICT (judged by the unique index, not a read).
 * Audit `whatsapp.linked` carries the row id only (the ids and the number itself stay out of it).
 */
export async function linkWhatsAppNumber(input: {
  workspaceSlug: string;
  phoneNumberId: string;
  wabaId: string;
  displayPhoneNumber: string;
}): Promise<void> {
  const org = await prisma.organization.findUnique({ where: { slug: input.workspaceSlug }, select: { id: true } });
  if (!org) throw new AppError("NOT_FOUND");
  const fields = { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, displayPhoneNumber: input.displayPhoneNumber };

  try {
    await scopedDb({ workspaceId: org.id }).$transaction(async (tx) => {
      const row = await tx.whatsAppNumber.upsert({
        where: { workspaceId: org.id },
        create: fields as Prisma.WhatsAppNumberUncheckedCreateInput, // workspaceId from scopedDb
        update: fields,
        select: { id: true },
      });
      await recordAuditInTx(tx, {
        workspaceId: org.id,
        actorType: "SYSTEM",
        action: "whatsapp.linked",
        entityType: "WhatsAppNumber",
        entityId: row.id,
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AppError("CONFLICT");
    throw error;
  }
}
