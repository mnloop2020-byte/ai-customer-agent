import type { MessageStatus } from "@/generated/prisma/enums";
import type { MessageView } from "@/modules/messaging/conversations";

/** A message on screen: stored ones, plus the user's own sends that are still pending or failed. */
export type ChatMessage = MessageView & {
  pending?: boolean;
  failed?: boolean;
  /** Staff only: titles of the catalog items an AI reply used. */
  sources?: string[];
};

const ACTIVE_DELAY_MS = 3000;
const IDLE_DELAY_MS = 15000;
const ACTIVE_WINDOW_MS = 120000;

/**
 * How long to wait before the next poll: none while the tab is hidden; the server's Retry-After when it
 * asked us to slow down; 3 s while the conversation is active (a new message in the last 2 minutes); else 15 s.
 */
export function nextPollDelay(state: {
  hidden: boolean;
  lastNewMessageAt: number;
  now: number;
  retryAfterSec?: number;
}): number | null {
  if (state.hidden) return null;
  if (state.retryAfterSec !== undefined) return state.retryAfterSec * 1000;
  return state.now - state.lastNewMessageAt < ACTIVE_WINDOW_MS ? ACTIVE_DELAY_MS : IDLE_DELAY_MS;
}

/**
 * Adds stored messages (from a poll or a send) to what is on screen: no duplicates, ordered by seq, and a
 * stored message replaces the pending copy with the same clientMessageId. Remaining pending/failed sends
 * stay at the end. JSON dates (strings) become Dates.
 */
export function mergeMessages(current: ChatMessage[], incoming: MessageView[]): ChatMessage[] {
  const stored = new Map<string, ChatMessage>();
  for (const m of current) if (!m.id.startsWith("pending:")) stored.set(m.id, m);
  for (const m of incoming) stored.set(m.id, { ...m, createdAt: new Date(m.createdAt) });

  const storedClientIds = new Set([...stored.values()].map((m) => m.clientMessageId).filter(Boolean));
  const stillPending = current.filter(
    (m) => m.id.startsWith("pending:") && !storedClientIds.has(m.clientMessageId),
  );
  return [...[...stored.values()].sort((a, b) => a.seq - b.seq), ...stillPending];
}

/** A message's current delivery status, as the staff poll reports it for the latest outbound messages. */
export type StatusUpdate = { id: string; status: MessageStatus; failureCode: string | null };

/**
 * Moves the ticks of messages already on screen (their status changes after they were shown). Unknown ids are
 * ignored; when nothing changes the same array comes back, so React does not re-render.
 */
export function applyStatuses(current: ChatMessage[], updates: StatusUpdate[]): ChatMessage[] {
  const byId = new Map(updates.map((u) => [u.id, u]));
  let changed = false;
  const next = current.map((m) => {
    const u = byId.get(m.id);
    if (!u || (u.status === m.status && u.failureCode === m.failureCode)) return m;
    changed = true;
    return { ...m, status: u.status, failureCode: u.failureCode };
  });
  return changed ? next : current;
}

/**
 * Where polling starts: after the newest message actually on screen. A page may report a lastSeq beyond its
 * last message (capped at 100, or a message arrived between two reads); starting there would skip messages.
 * The poll's "fetch the rest now" loop catches up from here.
 */
export function initialCursor(initial: MessageView[]): number {
  return initial.reduce((max, m) => Math.max(max, m.seq), 0);
}
