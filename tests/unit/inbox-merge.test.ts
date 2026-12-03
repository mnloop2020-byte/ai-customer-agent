import { describe, expect, test } from "vitest";
import type { InboxItem } from "@/modules/inbox/list";
import { mergeInboxItems, reviveInboxItem } from "@/modules/inbox/merge";

const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 4, 12, 0) - minutesAgo * 60_000);

function item(id: string, minutesAgo: number, extra: Partial<InboxItem> = {}): InboxItem {
  return {
    conversationId: id,
    contactId: `c-${id}`,
    contactName: id,
    webVisitor: false,
    channel: "WEB_CHAT",
    preview: null,
    unreadCount: 0,
    awaitingReply: false,
    needsHuman: false,
    needsHumanReason: null,
    agentPaused: false,
    lastMessageAt: at(minutesAgo),
    inView: true,
    ...extra,
  };
}

const ids = (items: InboxItem[]) => items.map((i) => i.conversationId);

describe("mergeInboxItems", () => {
  test("a changed row is updated in place and re-sorted (newest first)", () => {
    const current = [item("a", 1), item("b", 2), item("c", 3)];
    const merged = mergeInboxItems(current, [item("c", 0, { unreadCount: 1 })]);
    expect(ids(merged)).toEqual(["c", "a", "b"]);
    expect(merged[0].unreadCount).toBe(1);
  });

  test("needs-human rows stay pinned first, newest first among them", () => {
    const merged = mergeInboxItems([item("a", 1), item("b", 2)], [item("x", 30, { needsHuman: true }), item("y", 10, { needsHuman: true })]);
    expect(ids(merged)).toEqual(["y", "x", "a", "b"]);
  });

  test("a row that no longer matches the view (inView false) leaves; one never shown is not added", () => {
    const merged = mergeInboxItems([item("a", 1), item("b", 2)], [item("a", 0, { inView: false }), item("z", 0, { inView: false })]);
    expect(ids(merged)).toEqual(["b"]);
  });

  test("ties on time are ordered by id descending, like the server", () => {
    expect(ids(mergeInboxItems([], [item("a", 5), item("b", 5)]))).toEqual(["b", "a"]);
  });

  test("a page appended after polling added rows has no duplicates", () => {
    const merged = mergeInboxItems([item("a", 1), item("b", 2)], [item("b", 2), item("c", 3)]);
    expect(ids(merged)).toEqual(["a", "b", "c"]);
  });
});

describe("reviveInboxItem", () => {
  test("JSON dates become Dates", () => {
    const json = JSON.parse(JSON.stringify(item("a", 1, { preview: { body: "مرحبا", senderType: "CONTACT", at: at(1) } })));
    const revived = reviveInboxItem(json);
    expect(revived.lastMessageAt).toEqual(at(1));
    expect(revived.preview?.at).toEqual(at(1));
  });
});
