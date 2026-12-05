import { z } from "zod";
import { recordAuditInTx } from "@/modules/audit/record";
import type { Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { cleanedText } from "@/modules/messaging/body";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Saved replies staff insert from the inbox composer (Part 4a). Owner and staff manage them. Deleting is a
// real delete (no history needed). Audit entries carry ids only, never the title or the text.

export type QuickReplyView = { id: string; title: string; body: string; updatedAt: Date };

export const MAX_QUICK_REPLIES = 100;

const inputSchema = z.object({ title: cleanedText(1, 60), body: cleanedText(1, 2000) }).strict();
const VIEW_SELECT = { id: true, title: true, body: true, updatedAt: true } as const;

function parse(input: unknown): { title: string; body: string } {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

async function audit(tx: Tx, ctx: WorkspaceContext, action: string, id: string) {
  await recordAuditInTx(tx, {
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action,
    entityType: "QuickReply",
    entityId: id,
  });
}

/** Owner and staff: the workspace's saved replies, by title (Arabic-aware order). */
export async function listQuickReplies(headers: Headers): Promise<QuickReplyView[]> {
  const ctx = await requireWorkspaceContext(headers);
  const rows = await scopedDb(ctx).quickReply.findMany({ select: VIEW_SELECT });
  return rows.sort((a, b) => a.title.localeCompare(b.title, "ar") || a.id.localeCompare(b.id));
}

/** Adds a reply. Invalid → VALIDATION; over 100 → CONFLICT (a per-workspace lock keeps the cap under races). */
export async function createQuickReply(headers: Headers, input: { title: string; body: string }): Promise<QuickReplyView> {
  const data = parse(input);
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`quick_reply:${ctx.workspaceId}`}))`;
    if ((await tx.quickReply.count()) >= MAX_QUICK_REPLIES) throw new AppError("CONFLICT");
    const row = await tx.quickReply.create({ data: { workspaceId: ctx.workspaceId, ...data }, select: VIEW_SELECT });
    await audit(tx, ctx, "quick_reply.created", row.id);
    return row;
  });
}

/** Edits a reply. Unknown or another workspace's → NOT_FOUND. */
export async function updateQuickReply(headers: Headers, id: string, input: { title: string; body: string }): Promise<QuickReplyView> {
  requireId(id);
  const data = parse(input);
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).$transaction(async (tx) => {
    const { count } = await tx.quickReply.updateMany({ where: { id }, data });
    if (count === 0) throw new AppError("NOT_FOUND");
    await audit(tx, ctx, "quick_reply.updated", id);
    return tx.quickReply.findFirstOrThrow({ where: { id }, select: VIEW_SELECT });
  });
}

/** Deletes a reply. Unknown or another workspace's → NOT_FOUND. */
export async function deleteQuickReply(headers: Headers, id: string): Promise<void> {
  requireId(id);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const { count } = await tx.quickReply.deleteMany({ where: { id } });
    if (count === 0) throw new AppError("NOT_FOUND");
    await audit(tx, ctx, "quick_reply.deleted", id);
  });
}
