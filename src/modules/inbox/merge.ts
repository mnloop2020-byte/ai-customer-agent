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
 *
 * `hasMore`: pages below are not loaded yet. "More" pages after the last row shown, so a row that now sorts
 * after the last loaded row is left out (it arrives with "more" in its place); adding it would make it the
 * cursor and skip every row between.
 */
export function mergeInboxItems(current: InboxItem[], incoming: InboxItem[], opts: { hasMore?: boolean } = {}): InboxItem[] {
  const boundary = opts.hasMore ? current.at(-1) : undefined;
  const byId = new Map(current.map((i) => [i.conversationId, i]));
  for (const row of incoming) {
    if (row.inView) byId.set(row.conversationId, row);
    else byId.delete(row.conversationId);
  }
  const merged = [...byId.values()].sort(compare);
  return boundary ? merged.filter((row) => compare(row, boundary) <= 0) : merged;
}

/**
 * Whether conversations disappeared since the last poll (their customer was deleted): a poll brings changed rows,
 * never missing ones, so the list must start over from page 1. `all` counts the whole workspace, not the filter.
 */
export const listShrank = (previousAll: number, nextAll: number): boolean => nextAll < previousAll;

/** An item from JSON (dates arrive as strings). */
export function reviveInboxItem(json: InboxItem): InboxItem {
  return {
    ...json,
    lastMessageAt: new Date(json.lastMessageAt),
    preview: json.preview ? { ...json.preview, at: new Date(json.preview.at) } : null,
  };
}
