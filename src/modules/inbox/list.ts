import type { ConversationChannel, NeedsHumanReason, Prisma } from "@/generated/prisma/client";
import { isWebVisitor, searchWhere } from "@/modules/crm/contacts";
import { requireId } from "@/modules/crm/ids";
import { isWindowOpen } from "@/modules/whatsapp/window";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb, type ScopedTx } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// The team inbox (Part 4a): one shared list for the whole team (no assignment). Needs-human conversations
// are pinned first, the rest newest first. The screen polls `inboxChanges` with the `syncedAt` it got last.

export type InboxFilter = "all" | "unread" | "needsHuman";

export type InboxItem = {
  conversationId: string;
  contactId: string;
  contactName: string;
  webVisitor: boolean;
  channel: ConversationChannel;
  /** The last message of any sender, cut to 120 code points; null for an empty conversation. */
  preview: { body: string; senderType: "CONTACT" | "USER" | "AI" | "SYSTEM"; at: Date } | null;
  unreadCount: number;
  awaitingReply: boolean;
  needsHuman: boolean;
  needsHumanReason: NeedsHumanReason | null;
  agentPaused: boolean;
  /** «وصل خارج الدوام»: needs a person, flagged while the business was closed (Part 4c). */
  arrivedClosed: boolean;
  /** «انتهت المهلة»: a WhatsApp conversation that needs a reply, but its 24-hour window has closed. */
  windowExpired: boolean;
  lastMessageAt: Date;
  /** Whether the row matches the current filter and search (a changed row that stopped matching leaves). */
  inView: boolean;
};

export type InboxCounts = { all: number; unread: number; needsHuman: number; attention: number };

const PAGE_SIZE = 50;
const CHANGES_MAX = 100;
const PREVIEW_MAX = 120;
/** A change can commit after a poll's snapshot with an earlier timestamp; overlapping the cursor catches it. */
const CHANGES_OVERLAP_MS = 5000;
const FILTERS: InboxFilter[] = ["all", "unread", "needsHuman"];

const ORDER: Prisma.ConversationOrderByWithRelationInput[] = [{ needsHuman: "desc" }, { lastMessageAt: "desc" }, { id: "desc" }];
const ATTENTION_WHERE: Prisma.ConversationWhereInput = { OR: [{ needsHuman: true }, { awaitingReply: true }] };

const ROW_SELECT = {
  id: true,
  channel: true,
  unreadCount: true,
  awaitingReply: true,
  needsHuman: true,
  needsHumanReason: true,
  agentPaused: true,
  needsHumanWhileClosed: true,
  lastInboundAt: true,
  lastMessageAt: true,
  contact: { select: { id: true, displayName: true, identities: { select: { kind: true } } } },
  messages: { orderBy: { seq: "desc" }, take: 1, select: { body: true, senderType: true, createdAt: true } },
} as const satisfies Prisma.ConversationSelect;

type Row = Prisma.ConversationGetPayload<{ select: typeof ROW_SELECT }>;

function parseFilter(filter: unknown): InboxFilter {
  if (filter === undefined) return "all";
  if (typeof filter !== "string" || !FILTERS.includes(filter as InboxFilter)) throw new AppError("VALIDATION");
  return filter as InboxFilter;
}

/** The filter and the search (name or phone, the customers list's matching). */
function viewWhere(filter: InboxFilter, q: string | undefined): Prisma.ConversationWhereInput {
  const search = searchWhere(typeof q === "string" ? q : undefined);
  return {
    AND: [
      ...(filter === "unread" ? [{ unreadCount: { gt: 0 } }] : []),
      ...(filter === "needsHuman" ? [{ needsHuman: true }] : []),
      ...(search.length ? [{ contact: { AND: search } }] : []),
    ],
  };
}

function toItem(row: Row, inView: boolean, now: Date): InboxItem {
  const last = row.messages[0];
  return {
    conversationId: row.id,
    contactId: row.contact.id,
    contactName: row.contact.displayName,
    webVisitor: isWebVisitor(row.contact.identities.map((i) => i.kind)),
    channel: row.channel,
    preview: last ? { body: Array.from(last.body).slice(0, PREVIEW_MAX).join(""), senderType: last.senderType, at: last.createdAt } : null,
    unreadCount: row.unreadCount,
    awaitingReply: row.awaitingReply,
    needsHuman: row.needsHuman,
    needsHumanReason: row.needsHumanReason,
    agentPaused: row.agentPaused,
    arrivedClosed: row.needsHuman && row.needsHumanWhileClosed,
    windowExpired: row.channel === "WHATSAPP" && (row.needsHuman || row.awaitingReply) && !isWindowOpen(row.lastInboundAt, now),
    lastMessageAt: row.lastMessageAt,
    inView,
  };
}

async function countsOf(db: ScopedTx): Promise<InboxCounts> {
  const [all, unread, needsHuman, attention] = await Promise.all([
    db.conversation.count(),
    db.conversation.count({ where: { unreadCount: { gt: 0 } } }),
    db.conversation.count({ where: { needsHuman: true } }),
    db.conversation.count({ where: ATTENTION_WHERE }),
  ]);
  return { all, unread, needsHuman, attention };
}

/** One page of the inbox (50, cursor = last conversationId). Counts cover the whole workspace, not the search. */
export async function listInbox(
  headers: Headers,
  opts: { filter?: InboxFilter; q?: string; cursor?: string; take?: number },
): Promise<{ items: InboxItem[]; nextCursor: string | null; counts: InboxCounts; syncedAt: string }> {
  const filter = parseFilter(opts.filter);
  if (opts.cursor !== undefined) requireId(opts.cursor);
  const take = Math.min(Math.max(Number.isInteger(opts.take) ? (opts.take as number) : PAGE_SIZE, 1), PAGE_SIZE);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const syncedAt = new Date().toISOString(); // before the reads: a change during them is caught by the next poll

  const [rows, counts] = await Promise.all([
    db.conversation.findMany({
      where: viewWhere(filter, opts.q),
      orderBy: ORDER,
      take: take + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
      select: ROW_SELECT,
    }),
    countsOf(db),
  ]);
  const page = rows.slice(0, take);
  return {
    items: page.map((r) => toItem(r, true, new Date(syncedAt))),
    nextCursor: rows.length > take ? page[page.length - 1].id : null,
    counts,
    syncedAt,
  };
}

/**
 * Conversations changed since `since` (minus a 5 s overlap; at most 100, newest change first), each marked
 * inView for the current filter and search, plus fresh counts and the next cursor. `truncated`: more than
 * 100 changed (e.g. a tab hidden for hours) — the older changes are not in `items`, so the screen reloads.
 */
export async function inboxChanges(
  headers: Headers,
  opts: { since: string; filter?: InboxFilter; q?: string },
): Promise<{ items: InboxItem[]; counts: InboxCounts; syncedAt: string; truncated: boolean }> {
  const filter = parseFilter(opts.filter);
  const since = typeof opts.since === "string" && /^\d{4}-\d{2}-\d{2}T/.test(opts.since) ? Date.parse(opts.since) : Number.NaN;
  if (Number.isNaN(since)) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const syncedAt = new Date().toISOString();

  const changedWhere: Prisma.ConversationWhereInput = { updatedAt: { gt: new Date(since - CHANGES_OVERLAP_MS) } };
  const [rows, counts] = await Promise.all([
    db.conversation.findMany({ where: changedWhere, orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: CHANGES_MAX + 1, select: ROW_SELECT }),
    countsOf(db),
  ]);
  const truncated = rows.length > CHANGES_MAX;
  const changed = rows.slice(0, CHANGES_MAX);
  const visible = changed.length
    ? new Set(
        (
          await db.conversation.findMany({
            where: { AND: [{ id: { in: changed.map((r) => r.id) } }, viewWhere(filter, opts.q)] },
            select: { id: true },
          })
        ).map((r) => r.id),
      )
    : new Set<string>();
  return { items: changed.map((r) => toItem(r, visible.has(r.id), new Date(syncedAt))), counts, syncedAt, truncated };
}

/** Conversations waiting for a person: handed over by the agent, or the customer's message has no reply yet. */
export async function countAttention(headers: Headers): Promise<number> {
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).conversation.count({ where: ATTENTION_WHERE });
}

/** Conversations whose alert was sent and nobody has engaged yet (Part 4b): a rise plays the in-app sound. */
export async function countPendingAlerts(headers: Headers): Promise<number> {
  const ctx = await requireWorkspaceContext(headers);
  return scopedDb(ctx).conversation.count({ where: { alertPendingSince: { not: null } } });
}
