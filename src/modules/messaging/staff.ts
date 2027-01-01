import { z } from "zod";
import type { ConversationChannel, MessageStatus, NeedsHumanReason } from "@/generated/prisma/client";
import { isClosedForCustomer, nextOpening } from "@/modules/agent/hours";
import { loadAgentSettingsInTx, loadScheduleInTx } from "@/modules/agent/settings";
import { recordAuditInTx } from "@/modules/audit/record";
import { requireId } from "@/modules/crm/ids";
import { clientMessageId as clientMessageIdSchema, messageBody } from "@/modules/messaging/body";
import { appendMessageInTx, messagesAfter, type MessageView } from "@/modules/messaging/conversations";
import { mediaViewsOf, recentMediaUpdates, type MediaView } from "@/modules/media/views";
import { markWatched } from "@/modules/notifications/watch";
import { scheduleDrain } from "@/modules/whatsapp/outbox";
import { isWindowOpen, windowOpenUntil } from "@/modules/whatsapp/window";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb, type ScopedTx } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Staff read and answer a customer's conversation from the customer page. Owner and staff have the same
// rights; another workspace's ids → NOT_FOUND. Staff see who wrote each message (the visitor side does not).

const LATEST_TAKE = 100;
/** How many of the latest outbound messages the poll reports statuses for (ticks change after a message is shown). */
const STATUS_TAKE = 50;

/** A shown message's current delivery status (WhatsApp ticks, failures). */
export type MessageStatusView = { id: string; status: MessageStatus; failureCode: string | null };

/**
 * A message as staff see it: AI messages also carry the titles of the catalog items they used; a customer's
 * WhatsApp image/voice note carries its file state and transcript (Part 3d — staff only, never the visitor).
 */
export type StaffMessageView = MessageView & { sources?: string[]; media?: MediaView };

/** The conversation's agent flags, for the staff screen's banner and "resume" button. */
export type AgentState = {
  needsHuman: boolean;
  needsHumanReason: NeedsHumanReason | null;
  agentPaused: boolean;
  /** Flagged while the business was closed (Part 4c): «وصل خارج الدوام». */
  arrivedClosed: boolean;
  /** The agent's two-line handoff summary; only while needsHuman. */
  handoffSummary: string | null;
};

const AGENT_STATE_SELECT = { needsHuman: true, needsHumanReason: true, agentPaused: true, needsHumanWhileClosed: true, handoffSummary: true } as const;

function parse<T>(schema: z.ZodType<T, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

async function requireConversation(db: ScopedTx, conversationId: string) {
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId },
    select: { id: true, contactId: true, channel: true, lastInboundAt: true, ...AGENT_STATE_SELECT },
  });
  if (!conversation) throw new AppError("NOT_FOUND");
  return conversation;
}

/** WhatsApp only: the last moment staff can reply (ISO), or null (never wrote, or another channel). */
const windowOf = (c: { channel: ConversationChannel; lastInboundAt: Date | null }): string | null =>
  c.channel === "WHATSAPP" ? (windowOpenUntil(c.lastInboundAt)?.toISOString() ?? null) : null;

const agentStateOf = (c: Omit<AgentState, "arrivedClosed"> & { needsHumanWhileClosed: boolean }): AgentState => ({
  needsHuman: c.needsHuman,
  needsHumanReason: c.needsHumanReason,
  agentPaused: c.agentPaused,
  arrivedClosed: c.needsHuman && c.needsHumanWhileClosed,
  handoffSummary: c.needsHuman ? c.handoffSummary : null,
});

/** Adds `media` to messages that have an image/voice note. */
async function withMedia(db: ScopedTx, messages: StaffMessageView[]): Promise<StaffMessageView[]> {
  const ids = messages.filter((m) => m.contentType === "IMAGE" || m.contentType === "AUDIO").map((m) => m.id);
  const views = await mediaViewsOf(db, ids);
  if (views.size === 0) return messages;
  return messages.map((m) => (views.has(m.id) ? { ...m, media: views.get(m.id) } : m));
}

/** Adds `sources` to AI messages: the titles of the run's catalog items (archived ones included). */
async function withSources(db: ScopedTx, messages: StaffMessageView[]): Promise<StaffMessageView[]> {
  const aiIds = messages.filter((m) => m.senderType === "AI").map((m) => m.id);
  if (aiIds.length === 0) return messages;
  const runs = await db.agentRun.findMany({ where: { replyMessageId: { in: aiIds } }, select: { replyMessageId: true, sourceIds: true } });
  const itemIds = [...new Set(runs.flatMap((r) => r.sourceIds))];
  const items = itemIds.length ? await db.knowledgeItem.findMany({ where: { id: { in: itemIds } }, select: { id: true, title: true } }) : [];
  const titles = new Map(items.map((i) => [i.id, i.title]));
  const sourcesOf = new Map(
    runs.map((r) => [r.replyMessageId, r.sourceIds.map((id) => titles.get(id)).filter((t): t is string => Boolean(t))]),
  );
  return messages.map((m) => (m.senderType === "AI" ? { ...m, sources: sourcesOf.get(m.id) ?? [] } : m));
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

/**
 * The customer's latest conversation with its latest 100 messages (oldest first), or null when there is none.
 * `otherConversation`: the customer's most recent conversation on another channel (the page links to it).
 */
export async function getContactConversation(
  headers: Headers,
  contactId: string,
): Promise<{
  conversationId: string;
  channel: ConversationChannel;
  messages: StaffMessageView[];
  lastSeq: number;
  agent: AgentState;
  windowOpenUntil: string | null;
  otherConversation: { id: string; channel: ConversationChannel } | null;
} | null> {
  requireId(contactId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const contact = await db.contact.findFirst({ where: { id: contactId }, select: { id: true } });
  if (!contact) throw new AppError("NOT_FOUND");

  const conversation = await db.conversation.findFirst({
    where: { contactId },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    select: { id: true, channel: true, lastSeq: true, lastInboundAt: true, ...AGENT_STATE_SELECT },
  });
  if (!conversation) return null;

  const after = Math.max(conversation.lastSeq - LATEST_TAKE, 0);
  const [page, other] = await Promise.all([
    messagesAfter(db, conversation.id, after, LATEST_TAKE),
    db.conversation.findFirst({
      where: { contactId, channel: { not: conversation.channel } },
      orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
      select: { id: true, channel: true },
    }),
  ]);
  return {
    conversationId: conversation.id,
    channel: conversation.channel,
    messages: await withMedia(db, await withSources(db, await withStaffNames(db, ctx.userId, contactId, page.messages))),
    lastSeq: page.lastSeq,
    agent: agentStateOf(conversation),
    windowOpenUntil: windowOf(conversation),
    otherConversation: other,
  };
}

/**
 * A conversation by its id with its latest 100 messages (oldest first): the inbox's open pane. Reads never
 * mark anything read — a server render or a link prefetch is not a person seeing it (inbox/read-state.ts).
 */
export async function getConversationForStaff(
  headers: Headers,
  conversationId: string,
): Promise<{
  conversationId: string;
  contactId: string;
  channel: ConversationChannel;
  messages: StaffMessageView[];
  lastSeq: number;
  agent: AgentState;
  windowOpenUntil: string | null;
}> {
  requireId(conversationId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const conversation = await db.conversation.findFirst({
    where: { id: conversationId },
    select: { id: true, contactId: true, channel: true, lastSeq: true, lastInboundAt: true, ...AGENT_STATE_SELECT },
  });
  if (!conversation) throw new AppError("NOT_FOUND");

  const after = Math.max(conversation.lastSeq - LATEST_TAKE, 0);
  const page = await messagesAfter(db, conversation.id, after, LATEST_TAKE);
  return {
    conversationId: conversation.id,
    contactId: conversation.contactId,
    channel: conversation.channel,
    messages: await withMedia(db, await withSources(db, await withStaffNames(db, ctx.userId, conversation.contactId, page.messages))),
    lastSeq: page.lastSeq,
    agent: agentStateOf(conversation),
    windowOpenUntil: windowOf(conversation),
  };
}

/**
 * Messages after `after` and the agent flags (the staff screen's polling). Also the current status of the
 * latest 50 outbound messages (newest first), since a shown message's ticks change later, and the
 * WhatsApp reply window. `attended`: a person is at the pane
 * (visible, focused, recent input) — the conversation is marked as watched, so it does not alert (Part 4b).
 */
export async function staffMessagesAfter(
  headers: Headers,
  conversationId: string,
  after: number,
  opts?: { attended?: boolean },
): Promise<{
  messages: StaffMessageView[];
  lastSeq: number;
  agent: AgentState;
  statuses: MessageStatusView[];
  media: Array<{ id: string; media: MediaView }>;
  windowOpenUntil: string | null;
}> {
  requireId(conversationId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const conversation = await requireConversation(db, conversationId);
  if (opts?.attended) await markWatched(ctx.workspaceId, conversationId);
  const [page, statuses, media] = await Promise.all([
    messagesAfter(db, conversationId, after),
    db.message.findMany({
      where: { conversationId, direction: "OUTBOUND" },
      orderBy: { seq: "desc" },
      take: STATUS_TAKE,
      select: { id: true, status: true, failureCode: true },
    }),
    recentMediaUpdates(db, conversationId), // a file or transcript arrives after the message was shown
  ]);
  return {
    messages: await withMedia(db, await withSources(db, await withStaffNames(db, ctx.userId, conversation.contactId, page.messages))),
    lastSeq: page.lastSeq,
    agent: agentStateOf(conversation),
    statuses,
    media,
    windowOpenUntil: windowOf(conversation),
  };
}

/**
 * A staff reply. On WhatsApp it is stored PENDING and sent by the outbox after the commit; outside the
 * customer's 24-hour window → WINDOW_CLOSED and nothing is stored. A person has now answered, so the "needs human" flag clears; when the workspace's agent is on, it also
 * goes quiet in this conversation until staff resume it (spec §5.7). Same transaction as the message.
 * Out of hours (Part 4c) the reply counts as this night's notice, so no automatic "the team replies at…"
 * interrupts a conversation staff are handling.
 */
export async function sendStaffMessage(
  headers: Headers,
  conversationId: string,
  input: { clientMessageId: string; body: string },
  deps: { now?: () => Date } = {},
): Promise<MessageView> {
  requireId(conversationId);
  const now = (deps.now ?? (() => new Date()))();
  const body = parse(messageBody, input.body);
  const clientMessageId = parse(clientMessageIdSchema, input.clientMessageId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);

  const conversation = await requireConversation(db, conversationId);
  const whatsapp = conversation.channel === "WHATSAPP";
  if (whatsapp && !isWindowOpen(conversation.lastInboundAt, now)) throw new AppError("WINDOW_CLOSED");

  const message = await db.$transaction(async (tx) => {
    const appended = await appendMessageInTx(tx, conversationId, {
      direction: "OUTBOUND",
      senderType: "USER",
      senderUserId: ctx.userId,
      body,
      clientMessageId,
      status: whatsapp ? "PENDING" : "SENT",
    });
    const [{ enabled }, schedule] = await Promise.all([loadAgentSettingsInTx(tx), loadScheduleInTx(tx, ctx.workspaceId, now)]);
    const closedNoticeUntil = isClosedForCustomer(schedule, now)
      ? (nextOpening(schedule, now) ?? new Date(now.getTime() + 24 * 3600_000))
      : undefined;
    await tx.conversation.updateMany({
      where: { id: conversationId },
      data: {
        needsHuman: false,
        needsHumanReason: null,
        needsHumanWhileClosed: false,
        handoffSummary: null,
        reassureAt: null,
        alertPendingSince: null,
        ...(enabled ? { agentPaused: true } : {}),
        ...(closedNoticeUntil ? { closedNoticeUntil } : {}),
      },
    });
    return appended;
  });
  if (whatsapp) scheduleDrain(ctx.workspaceId, conversationId);
  const [named] = await withStaffNames(db, ctx.userId, conversation.contactId, [message]);
  return named;
}

/**
 * Lets the agent answer this conversation again and clears "needs human" (and the night's notice mark). Messages already in the
 * conversation stay unanswered: the agent starts with the customer's next message.
 * When the agent was not silent, the button says "Handled, no reply needed": the conversation then also stops awaiting
 * a reply, unless a customer message came in that the team has not seen yet.
 */
export async function resumeAgent(headers: Headers, conversationId: string): Promise<void> {
  requireId(conversationId);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    await requireConversation(tx, conversationId);
    await tx.conversation.updateMany({
      where: { id: conversationId, needsHuman: true, agentPaused: false, unreadCount: 0 },
      data: { awaitingReply: false },
    });
    await tx.conversation.updateMany({
      where: { id: conversationId },
      // closedNoticeUntil too: a staff reply at night set it, but the customer was never told when the team replies.
      data: {
        agentPaused: false,
        needsHuman: false,
        needsHumanReason: null,
        needsHumanWhileClosed: false,
        handoffSummary: null,
        reassureAt: null,
        alertPendingSince: null,
        closedNoticeUntil: null,
      },
    });
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: "agent.resumed",
      entityType: "Conversation",
      entityId: conversationId,
    });
  });
}
