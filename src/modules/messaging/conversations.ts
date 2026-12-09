import type { ConversationChannel, MessageContentType, MessageStatus, Prisma } from "@/generated/prisma/client";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { caption, inboundWhatsAppBody, messageBody } from "@/modules/messaging/body";
import type { ScopedTx } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

export type MessageView = {
  id: string;
  seq: number;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CONTACT" | "USER" | "AI" | "SYSTEM";
  /** Always null here: each caller fills it for its audience (visitors never see staff names). */
  senderName: string | null;
  body: string;
  status: MessageStatus;
  clientMessageId: string | null;
  createdAt: Date;
  /** TEXT, or the kind of attachment a customer sent on WhatsApp (body is then its caption, maybe ""). */
  contentType: MessageContentType;
  /** Why a WhatsApp message failed (a Meta code, WINDOW_CLOSED, RETRIES_EXHAUSTED…); null otherwise. */
  failureCode: string | null;
};

export type NewMessage = {
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CONTACT" | "USER" | "AI" | "SYSTEM";
  senderUserId?: string;
  body: string;
  clientMessageId?: string;
  status: MessageStatus;
  /** Default TEXT. Non-text WhatsApp messages store their caption (or "") as body. */
  contentType?: MessageContentType;
  /** WhatsApp message id (wamid): unique per workspace, so a re-delivered webhook is stored once. */
  providerMessageId?: string;
  /**
   * How the body is validated. default: 1–2000 (Web Chat, staff, agent); whatsappInbound: a customer's
   * WhatsApp text, 1–4096; caption: a non-text message's caption, 0–4096.
   */
  bodySchema?: "default" | "whatsappInbound" | "caption";
  /**
   * When the customer sent it, by the provider's clock (WhatsApp). An inbound message then moves
   * `lastInboundAt` to the later of its current value and this time (capped at now), never backwards,
   * so the 24-hour window follows Meta's clock. Without it, `lastInboundAt` = the stored time.
   */
  providerTimestamp?: Date;
};

const BODY_SCHEMAS = { default: messageBody, whatsappInbound: inboundWhatsAppBody, caption } as const;

const VIEW_SELECT = {
  id: true,
  seq: true,
  direction: true,
  senderType: true,
  senderUserId: true,
  body: true,
  status: true,
  clientMessageId: true,
  createdAt: true,
  contentType: true,
  failureCode: true,
} as const;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof VIEW_SELECT }>;

function toView(row: MessageRow): MessageView {
  return {
    id: row.id,
    seq: row.seq,
    direction: row.direction,
    senderType: row.senderType,
    senderName: null,
    body: row.body,
    status: row.status,
    clientMessageId: row.clientMessageId,
    createdAt: row.createdAt,
    contentType: row.contentType,
    failureCode: row.failureCode,
  };
}

/**
 * The contact's conversation on a channel, created on first use (one per contact and channel).
 * Creating it writes CONVERSATION_STARTED to the timeline. Safe under concurrency: the unique
 * (workspaceId, contactId, channel) key makes a second, simultaneous call find the first one's row.
 */
export async function openConversationInTx(
  tx: Tx,
  input: { contactId: string; channel: ConversationChannel },
): Promise<{ conversationId: string; created: boolean }> {
  requireId(input.contactId);
  const contact = await tx.contact.findFirst({ where: { id: input.contactId }, select: { id: true } });
  if (!contact) throw new AppError("NOT_FOUND");

  const { count } = await tx.conversation.createMany({
    data: { contactId: input.contactId, channel: input.channel } as Prisma.ConversationCreateManyInput, // workspaceId from scopedDb
    skipDuplicates: true,
  });
  const conversation = await tx.conversation.findFirst({
    where: { contactId: input.contactId, channel: input.channel },
    select: { id: true },
  });
  if (!conversation) throw new AppError("NOT_FOUND"); // unreachable: the row exists or was just created

  const created = count === 1;
  if (created) {
    await recordActivity(tx, {
      contactId: input.contactId,
      type: "CONVERSATION_STARTED",
      actor: { type: "SYSTEM" },
      data: { conversationId: conversation.id, channel: input.channel },
    });
  }
  return { conversationId: conversation.id, created };
}

/**
 * Appends a message with the next gap-free seq. The conversation row is locked (FOR UPDATE) until the
 * transaction commits, so concurrent senders queue up and commit in seq order: a reader polling with
 * "seq > last seen" never skips a message.
 *
 * A retried send (same clientMessageId, same sender) returns the stored message instead of a second
 * copy; the same id from a different sender is a CONFLICT and reveals nothing.
 * Another workspace's conversation → NOT_FOUND. The timeline gets no entry per message.
 */
export async function appendMessageInTx(tx: Tx, conversationId: string, msg: NewMessage): Promise<MessageView> {
  requireId(conversationId);
  const parsedBody = BODY_SCHEMAS[msg.bodySchema ?? "default"].safeParse(msg.body);
  if (!parsedBody.success) throw new AppError("VALIDATION");

  const conversation = await tx.conversation.findFirst({
    where: { id: conversationId },
    select: { id: true, workspaceId: true, contactId: true },
  });
  if (!conversation) throw new AppError("NOT_FOUND");

  const [locked] = await tx.$queryRaw<Array<{ lastSeq: number; lastInboundAt: Date | null }>>`
    SELECT "lastSeq", "lastInboundAt" FROM "conversation"
    WHERE "id" = ${conversation.id} AND "workspaceId" = ${conversation.workspaceId}
    FOR UPDATE`;
  if (!locked) throw new AppError("NOT_FOUND"); // deleted between the two reads

  if (msg.clientMessageId) {
    const existing = await tx.message.findFirst({
      where: { conversationId, clientMessageId: msg.clientMessageId },
      select: VIEW_SELECT,
    });
    if (existing) {
      const sameSender =
        existing.senderType === msg.senderType && existing.senderUserId === (msg.senderUserId ?? null);
      if (!sameSender) throw new AppError("CONFLICT");
      return toView(existing);
    }
  }

  const seq = locked.lastSeq + 1;
  const created = await tx.message.create({
    data: {
      conversationId,
      seq,
      direction: msg.direction,
      senderType: msg.senderType,
      senderUserId: msg.senderUserId,
      body: parsedBody.data,
      status: msg.status,
      clientMessageId: msg.clientMessageId,
      providerMessageId: msg.providerMessageId,
      contentType: msg.contentType,
    } as Prisma.MessageUncheckedCreateInput, // workspaceId from scopedDb
    select: VIEW_SELECT,
  });

  const inbound = msg.direction === "INBOUND";
  let lastInboundAt = created.createdAt;
  if (inbound && msg.providerTimestamp) {
    const sentAt = Math.min(msg.providerTimestamp.getTime(), created.createdAt.getTime());
    lastInboundAt = new Date(Math.max(sentAt, locked.lastInboundAt?.getTime() ?? 0));
  }
  await tx.conversation.updateMany({
    where: { id: conversationId },
    data: {
      lastSeq: seq,
      lastMessageAt: created.createdAt,
      awaitingReply: inbound,
      // Team-wide unread (Part 4a): only customer messages count; reads recompute it (inbox/read-state.ts).
      ...(inbound ? { lastInboundAt, unreadCount: { increment: 1 } } : { lastOutboundAt: created.createdAt }),
    },
  });
  await tx.contact.updateMany({ where: { id: conversation.contactId }, data: { lastActivityAt: created.createdAt } });

  return toView(created);
}

/**
 * The first message (seq 1) of a WEB_CHAT conversation with this clientMessageId, sent by the customer
 * after `since`, with its contact. Used to recognise a retried "start" whose response (and cookie) was lost.
 */
export async function findStartMessage(
  db: ScopedTx,
  clientMessageId: string,
  since: Date,
): Promise<{ message: MessageView; contactId: string } | null> {
  const row = await db.message.findFirst({
    where: { clientMessageId, seq: 1, senderType: "CONTACT", createdAt: { gt: since }, conversation: { channel: "WEB_CHAT" } },
    select: { ...VIEW_SELECT, conversation: { select: { contactId: true } } },
  });
  return row ? { message: toView(row), contactId: row.conversation.contactId } : null;
}

/**
 * Messages with seq > after, oldest first (at most `take`, clamped to 1..100), and the conversation's
 * lastSeq. lastSeq is read first and messages are capped at it, so the two always agree.
 * Another workspace's conversation → NOT_FOUND.
 */
export async function messagesAfter(
  db: ScopedTx,
  conversationId: string,
  after: number,
  take = 100,
): Promise<{ messages: MessageView[]; lastSeq: number }> {
  requireId(conversationId);
  if (!Number.isInteger(after) || after < 0) throw new AppError("VALIDATION");
  const limit = Math.min(Math.max(Number.isFinite(take) ? Math.trunc(take) : 100, 1), 100);

  const conversation = await db.conversation.findFirst({ where: { id: conversationId }, select: { lastSeq: true } });
  if (!conversation) throw new AppError("NOT_FOUND");

  const rows = await db.message.findMany({
    where: { conversationId, seq: { gt: after, lte: conversation.lastSeq } },
    orderBy: { seq: "asc" },
    take: limit,
    select: VIEW_SELECT,
  });
  return { messages: rows.map(toView), lastSeq: conversation.lastSeq };
}
