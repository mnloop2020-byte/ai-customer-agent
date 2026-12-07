import { describe, expect, test } from "vitest";
import { applyStatuses, initialCursor, mergeMessages, nextPollDelay, type ChatMessage } from "@/shared/ui/chat/polling";

describe("nextPollDelay", () => {
  test("hidden tab → null", () => expect(nextPollDelay({ hidden: true, lastNewMessageAt: 0, now: 1 })).toBeNull());

  test("active within 2 min → 3000; idle → 15000", () => {
    expect(nextPollDelay({ hidden: false, lastNewMessageAt: 1_000, now: 1_000 + 119_999 })).toBe(3000);
    expect(nextPollDelay({ hidden: false, lastNewMessageAt: 1_000, now: 1_000 + 120_000 })).toBe(15000);
  });

  test("Retry-After wins", () => expect(nextPollDelay({ hidden: false, lastNewMessageAt: 0, now: 0, retryAfterSec: 7 })).toBe(7000));

  test("hidden beats Retry-After (nothing is polled while hidden)", () =>
    expect(nextPollDelay({ hidden: true, lastNewMessageAt: 0, now: 0, retryAfterSec: 7 })).toBeNull());
});

const msg = (seq: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${seq}`,
  seq,
  direction: "INBOUND",
  senderType: "CONTACT",
  senderName: null,
  body: `b${seq}`,
  status: "RECEIVED",
  clientMessageId: null,
  createdAt: new Date(0),
  contentType: "TEXT",
  failureCode: null,
  ...over,
});

describe("mergeMessages", () => {
  test("adds new messages in seq order and ignores ones already shown", () => {
    const merged = mergeMessages([msg(1), msg(2)], [msg(3), msg(2), msg(4)]);
    expect(merged.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  test("a stored message replaces its pending copy (same clientMessageId); other pending stay last", () => {
    const pendingA = msg(0, { id: "pending:a", clientMessageId: "a", pending: true });
    const pendingB = msg(0, { id: "pending:b", clientMessageId: "b", failed: true });
    const merged = mergeMessages([msg(1), pendingA, pendingB], [msg(2, { clientMessageId: "a" })]);
    expect(merged.map((m) => [m.id, m.pending ?? false, m.failed ?? false])).toEqual([
      ["m1", false, false],
      ["m2", false, false],
      ["pending:b", false, true],
    ]);
  });

  test("createdAt from JSON (string) becomes a Date", () => {
    const merged = mergeMessages([], [{ ...msg(1), createdAt: "2026-11-30T10:00:00.000Z" as unknown as Date }]);
    expect(merged[0].createdAt).toBeInstanceOf(Date);
    expect(merged[0].createdAt.toISOString()).toBe("2026-11-30T10:00:00.000Z");
  });
});

describe("initialCursor", () => {
  test("starts after the newest message on screen, not at a lastSeq the page did not include", () => {
    // The page showed 1..100 but the conversation is at 250: polling must fetch 101.. next.
    expect(initialCursor([msg(99), msg(100)])).toBe(100);
  });

  test("an empty first page starts from 0 (fetching again is safe: duplicates are merged away)", () => {
    expect(initialCursor([])).toBe(0);
  });
});

describe("applyStatuses", () => {
  test("updates the status and failure of shown messages; unknown ids are ignored; nothing changed → same array", () => {
    const shown = [msg(1, { direction: "OUTBOUND", status: "PENDING" }), msg(2, { direction: "OUTBOUND", status: "SENT" }), msg(3)];
    const next = applyStatuses(shown, [
      { id: "m1", status: "FAILED", failureCode: "131026" },
      { id: "m2", status: "READ", failureCode: null },
      { id: "elsewhere", status: "READ", failureCode: null },
    ]);
    expect(next.map((m) => [m.status, m.failureCode])).toEqual([["FAILED", "131026"], ["READ", null], ["RECEIVED", null]]);
    expect(next[2]).toBe(shown[2]);
    expect(applyStatuses(next, [{ id: "m2", status: "READ", failureCode: null }])).toBe(next);
  });
});

