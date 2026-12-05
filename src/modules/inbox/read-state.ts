import { requireId } from "@/modules/crm/ids";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Team-wide read state (Part 4a): one team, no assignment, so a conversation is read for everyone once any
// staff member has seen it. `unreadCount` always equals "INBOUND messages with seq > lastReadSeq":
// appendMessageInTx increments it under the conversation row lock, and a read recomputes it under the same
// lock. Reads are not events: no audit, no activity. A read that moves the mark from an attended pane (a person
// is at it: visible, focused, recent input) is the team engaging, so it also clears a pending alert (Part 4b):
// the next qualifying customer message alerts again. A pane left open on an idle screen still marks read, but
// keeps the alert pending, so it does not turn "one alert per conversation" into one per message.

/**
 * Marks the conversation read up to `seq`, the highest message the screen actually showed (never "all"):
 * a message that arrived after that stays unread. The mark never moves backwards and never passes lastSeq.
 * Called only from a visible conversation pane, never from a server read (prefetch must not mark read).
 */
export async function markConversationRead(
  headers: Headers,
  conversationId: string,
  seq: number,
  opts: { attended?: boolean } = {},
): Promise<{ unreadCount: number }> {
  requireId(conversationId);
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 0) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);

  return scopedDb(ctx).$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<Array<{ lastSeq: number; lastReadSeq: number }>>`
      SELECT "lastSeq", "lastReadSeq" FROM "conversation"
      WHERE "id" = ${conversationId} AND "workspaceId" = ${ctx.workspaceId}
      FOR UPDATE`;
    if (!locked) throw new AppError("NOT_FOUND");

    const lastReadSeq = Math.max(locked.lastReadSeq, Math.min(seq, locked.lastSeq));
    const unreadCount = await tx.message.count({ where: { conversationId, direction: "INBOUND", seq: { gt: lastReadSeq } } });
    const moved = lastReadSeq > locked.lastReadSeq;
    await tx.conversation.updateMany({
      where: { id: conversationId },
      data: { lastReadSeq, unreadCount, ...(moved && opts.attended === true ? { alertPendingSince: null } : {}) },
    });
    return { unreadCount };
  });
}
