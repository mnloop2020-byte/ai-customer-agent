import { recordAuditInTx } from "@/modules/audit/record";
import { createKnowledgeItemInTx, type KnowledgeItemView } from "@/modules/agent/knowledge";
import { requireId } from "@/modules/crm/ids";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Questions the agent could not answer (UNKNOWN or blocked by the guard). Owner and staff answer them
// (which adds an FAQ to the catalog) or dismiss them. Audit entries carry ids only, never the question.

export type UnansweredView = { id: string; question: string; contactId: string; createdAt: Date };

const LIST_MAX = 200;

/** Open questions, newest first (up to 200). */
export async function listOpenUnanswered(headers: Headers): Promise<UnansweredView[]> {
  const ctx = await requireWorkspaceContext(headers);
  const rows = await scopedDb(ctx).unansweredQuestion.findMany({
    where: { status: "OPEN" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LIST_MAX,
    select: { id: true, question: true, createdAt: true, conversation: { select: { contactId: true } } },
  });
  return rows.map((r) => ({ id: r.id, question: r.question, contactId: r.conversation.contactId, createdAt: r.createdAt }));
}

/** The number shown next to the navigation link. */
export async function countOpenUnanswered(headers: Headers): Promise<number> {
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).unansweredQuestion.count({ where: { status: "OPEN" } });
}

/**
 * Answers an open question: in one transaction the question becomes ANSWERED, an FAQ with the answer is
 * added to the catalog and linked to it. Unknown → NOT_FOUND; already answered/dismissed → CONFLICT;
 * invalid FAQ → VALIDATION (the question stays open).
 */
export async function answerUnanswered(
  headers: Headers,
  id: string,
  input: { title: string; body: string },
): Promise<KnowledgeItemView> {
  requireId(id);
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).$transaction(async (tx) => {
    const existing = await tx.unansweredQuestion.findFirst({ where: { id }, select: { id: true } });
    if (!existing) throw new AppError("NOT_FOUND");
    // Conditional write: of two concurrent answers, only one moves the question out of OPEN.
    const { count } = await tx.unansweredQuestion.updateMany({ where: { id, status: "OPEN" }, data: { status: "ANSWERED" } });
    if (count === 0) throw new AppError("CONFLICT");

    const item = await createKnowledgeItemInTx(tx, ctx, { kind: "FAQ", title: input?.title, body: input?.body });
    await tx.unansweredQuestion.updateMany({ where: { id }, data: { knowledgeItemId: item.id } });
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: "unanswered.answered",
      entityType: "UnansweredQuestion",
      entityId: id,
      metadata: { knowledgeItemId: item.id },
    });
    return item;
  });
}

/** Dismisses an open question. Unknown → NOT_FOUND; not open → CONFLICT. */
export async function dismissUnanswered(headers: Headers, id: string): Promise<void> {
  requireId(id);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const existing = await tx.unansweredQuestion.findFirst({ where: { id }, select: { id: true } });
    if (!existing) throw new AppError("NOT_FOUND");
    const { count } = await tx.unansweredQuestion.updateMany({ where: { id, status: "OPEN" }, data: { status: "DISMISSED" } });
    if (count === 0) throw new AppError("CONFLICT");
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: "unanswered.dismissed",
      entityType: "UnansweredQuestion",
      entityId: id,
    });
  });
}
