import { z } from "zod";
import type { ConversationChannel } from "@/generated/prisma/client";
import { requireId } from "@/modules/crm/ids";
import { clientMessageId as clientMessageIdSchema, messageBody } from "@/modules/messaging/body";
import { appendMessageInTx, messagesAfter, type MessageView } from "@/modules/messaging/conversations";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb, type ScopedTx } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Staff read and answer a customer's conversation from the customer page. Owner and staff have the same
// rights; another workspace's ids → NOT_FOUND. Staff see who wrote each message (the visitor side does not).

const LATEST_TAKE = 100;

function parse<T>(schema: z.ZodType<T, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

async function requireConversation(db: ScopedTx, conversationId: string) {
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId },
    select: { id: true, contactId: true, channel: true },
  });
  if (!conversation) throw new AppError("NOT_FOUND");
  return conversation;
}

/**
 * Fills senderName for staff (USER → the user's current name, CONTACT → the customer's name) and hides
 * clientMessageIds other than the viewer's own (only a message's sender may know its id).
 */
async function withStaffNames(
  db: ScopedTx,
  viewerUserId: string,
  contactId: string,
  messages: MessageView[],
): Promise<MessageView[]> {
  if (messages.length === 0) return messages;
  const ids = await db.message.findMany({
    where: { id: { in: messages.map((m) => m.id) }, senderType: "USER" },
    select: { id: true, senderUserId: true },
  });
  const userIdOf = new Map(ids.map((r) => [r.id, r.senderUserId]));
  const userIds = [...new Set(ids.map((r) => r.senderUserId).filter((id): id is string => Boolean(id)))];
  const [users, contact] = await Promise.all([
    userIds.length ? db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    db.contact.findFirst({ where: { id: contactId }, select: { displayName: true } }),
  ]);
  const userNames = new Map(users.map((u) => [u.id, u.name]));

  return messages.map((m) => {
    const userId = m.senderType === "USER" ? userIdOf.get(m.id) : undefined;
    const clientMessageId = userId && userId === viewerUserId ? m.clientMessageId : null;
    if (m.senderType === "CONTACT") return { ...m, clientMessageId, senderName: contact?.displayName ?? null };
    if (m.senderType === "USER") return { ...m, clientMessageId, senderName: userId ? (userNames.get(userId) ?? null) : null };
    return { ...m, clientMessageId };
  });
}

/** The customer's conversation with its latest 100 messages (oldest first), or null when there is none. */
export async function getContactConversation(
  headers: Headers,
  contactId: string,
): Promise<{ conversationId: string; channel: ConversationChannel; messages: MessageView[]; lastSeq: number } | null> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const contact = await db.contact.findFirst({ where: { id: contactId }, select: { id: true } });
  if (!contact) throw new AppError("NOT_FOUND");

  const conversation = await db.conversation.findFirst({
    where: { contactId },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    select: { id: true, channel: true, lastSeq: true },
  });
  if (!conversation) return null;

  const after = Math.max(conversation.lastSeq - LATEST_TAKE, 0);
  const page = await messagesAfter(db, conversation.id, after, LATEST_TAKE);
  return {
    conversationId: conversation.id,
    channel: conversation.channel,
    messages: await withStaffNames(db, ctx.userId, contactId, page.messages),
    lastSeq: page.lastSeq,
  };
}

/** Messages after `after` (the staff screen's polling). */
export async function staffMessagesAfter(
  headers: Headers,
  conversationId: string,
  after: number,
): Promise<{ messages: MessageView[]; lastSeq: number }> {
  requireId(conversationId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const conversation = await requireConversation(db, conversationId);
  const page = await messagesAfter(db, conversationId, after);
  return { messages: await withStaffNames(db, ctx.userId, conversation.contactId, page.messages), lastSeq: page.lastSeq };
}

/** A staff reply. WhatsApp sending arrives in Part 3b; until then a WhatsApp conversation → VALIDATION. */
export async function sendStaffMessage(
  headers: Headers,
  conversationId: string,
  input: { clientMessageId: string; body: string },
): Promise<MessageView> {
  requireId(conversationId);
  const body = parse(messageBody, input.body);
  const clientMessageId = parse(clientMessageIdSchema, input.clientMessageId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);

  const conversation = await requireConversation(db, conversationId);
  if (conversation.channel !== "WEB_CHAT") throw new AppError("VALIDATION");

  const message = await db.$transaction((tx) =>
    appendMessageInTx(tx, conversationId, {
      direction: "OUTBOUND",
      senderType: "USER",
      senderUserId: ctx.userId,
      body,
      clientMessageId,
      status: "SENT",
    }),
  );
  const [named] = await withStaffNames(db, ctx.userId, conversation.contactId, [message]);
  return named;
}
