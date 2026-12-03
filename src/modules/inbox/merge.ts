import type { InboxItem } from "@/modules/inbox/list";

// The inbox screen's list state (pure, used by the browser): poll changes and "more" pages are merged into
// what is shown, in the server's order (list.ts ORDER: needs-human first, newest activity, then id).

function compare(a: InboxItem, b: InboxItem): number {
  if (a.needsHuman !== b.needsHuman) return a.needsHuman ? -1 : 1;
  const time = b.lastMessageAt.getTime() - a.lastMessageAt.getTime();
  if (time !== 0) return time;
  return a.conversationId < b.conversationId ? 1 : a.conversationId > b.conversationId ? -1 : 0;
}

/**
 * Applies incoming rows: a row with inView updates or adds; inView false removes it (it stopped matching
 * the filter or search). The result is sorted and has no duplicates.
 */
export function mergeInboxItems(current: InboxItem[], incoming: InboxItem[]): InboxItem[] {
  const byId = new Map(current.map((i) => [i.conversationId, i]));
  for (const row of incoming) {
    if (row.inView) byId.set(row.conversationId, row);
    else byId.delete(row.conversationId);
  }
  return [...byId.values()].sort(compare);
}

/** An item from JSON (dates arrive as strings). */
export function reviveInboxItem(json: InboxItem): InboxItem {
  return {
    ...json,
    lastMessageAt: new Date(json.lastMessageAt),
    preview: json.preview ? { ...json.preview, at: new Date(json.preview.at) } : null,
  };
}
