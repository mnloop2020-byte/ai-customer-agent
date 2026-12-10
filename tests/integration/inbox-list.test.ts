import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { GET as attentionGet } from "@/app/api/inbox/attention/route";
import { GET as inboxGet } from "@/app/api/inbox/route";
import { createContact } from "@/modules/crm/contacts";
import { countAttention, countPendingAlerts, inboxChanges, listInbox } from "@/modules/inbox/list";
import { markConversationRead } from "@/modules/inbox/read-state";
import { appendMessageInTx, openConversationInTx, type NewMessage } from "@/modules/messaging/conversations";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function workspace(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}` });
  const ctx = await requireWorkspaceContext(owner.headers);
  return { headers: owner.headers, ctx };
}

const IN: NewMessage = { direction: "INBOUND", senderType: "CONTACT", body: "مرحبا", status: "RECEIVED" };
const AI: NewMessage = { direction: "OUTBOUND", senderType: "AI", body: "أهلاً، كيف أخدمك؟", status: "SENT" };
const staffMsg = (ctx: WorkspaceContext, body = "تم"): NewMessage => ({
  direction: "OUTBOUND",
  senderType: "USER",
  senderUserId: ctx.userId,
  body,
  status: "SENT",
});

/** A customer with a Web Chat conversation holding `messages` (in order). */
async function conversation(w: Awaited<ReturnType<typeof workspace>>, name: string, messages: NewMessage[] = [IN], phone?: string) {
  const { contactId } = await createContact(w.headers, { displayName: name, ...(phone ? { phone } : {}) });
  return scopedDb(w.ctx).$transaction(async (tx) => {
    const { conversationId } = await openConversationInTx(tx, { contactId, channel: "WEB_CHAT" });
    for (const m of messages) await appendMessageInTx(tx, conversationId, m);
    return conversationId;
  });
}

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000);
const setConv = (id: string, data: { lastMessageAt?: Date; needsHuman?: boolean; needsHumanReason?: "AGENT_UNKNOWN" }) =>
  prisma.conversation.update({ where: { id }, data });

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("listInbox", () => {
  test("order: needs-human first (newest first among them), then newest activity", async () => {
    const w = await workspace();
    const old = await conversation(w, "قديم");
    const recent = await conversation(w, "حديث");
    const flaggedOld = await conversation(w, "محوّل قديم");
    const flaggedNew = await conversation(w, "محوّل حديث");
    await setConv(old, { lastMessageAt: at(60) });
    await setConv(recent, { lastMessageAt: at(1) });
    await setConv(flaggedOld, { lastMessageAt: at(90), needsHuman: true, needsHumanReason: "AGENT_UNKNOWN" });
    await setConv(flaggedNew, { lastMessageAt: at(30), needsHuman: true, needsHumanReason: "AGENT_UNKNOWN" });

    const page = await listInbox(w.headers, {});
    expect(page.items.map((i) => i.contactName)).toEqual(["محوّل حديث", "محوّل قديم", "حديث", "قديم"]);
    expect(page.items[0]).toMatchObject({ needsHuman: true, needsHumanReason: "AGENT_UNKNOWN", inView: true, channel: "WEB_CHAT" });
  });

  test("filters unread and needsHuman return exactly those rows; counts are workspace-wide", async () => {
    const w = await workspace();
    const unread = await conversation(w, "غير مقروءة");
    const read = await conversation(w, "مقروءة");
    await markConversationRead(w.headers, read, 1);
    const flagged = await conversation(w, "تحتاج", [IN, AI]);
    await markConversationRead(w.headers, flagged, 2);
    await setConv(flagged, { needsHuman: true, needsHumanReason: "AGENT_UNKNOWN" });

    expect((await listInbox(w.headers, { filter: "unread" })).items.map((i) => i.conversationId)).toEqual([unread]);
    expect((await listInbox(w.headers, { filter: "needsHuman" })).items.map((i) => i.conversationId)).toEqual([flagged]);
    const page = await listInbox(w.headers, { filter: "unread", q: "لا أحد" });
    expect(page.items).toEqual([]);
    expect(page.counts).toEqual({ all: 3, unread: 1, needsHuman: 1, attention: 3 }); // flagged, unread (awaiting), read (awaiting)
    expect(page.items.length).toBe(0);
    const unreadRow = (await listInbox(w.headers, {})).items.find((i) => i.conversationId === unread)!;
    expect(unreadRow).toMatchObject({ unreadCount: 1, awaitingReply: true });
  });

  test("search by name, by Arabic variant spelling and by phone (0 / +966) inside a filter", async () => {
    const w = await workspace();
    const target = await conversation(w, "سارة الحربي", [IN], "0558881234");
    await conversation(w, "محمد", [IN], "0551112222");
    const ids = async (q: string, filter: "all" | "unread" = "all") =>
      (await listInbox(w.headers, { q, filter })).items.map((i) => i.conversationId);
    expect(await ids("الحربي")).toEqual([target]);
    expect(await ids("ساره")).toEqual([target]); // ة written as ه
    expect(await ids("0558881")).toEqual([target]);
    expect(await ids("966558881234")).toEqual([target]);
    expect(await ids("الحربي", "unread")).toEqual([target]);
    await markConversationRead(w.headers, target, 1);
    expect(await ids("الحربي", "unread")).toEqual([]);
  });

  test("preview: last message of any sender, cut to 120 code points, with senderType", async () => {
    const w = await workspace();
    const long = "😀".repeat(130);
    const id = await conversation(w, "سارة", [IN, { ...AI, body: long }]);
    const row = (await listInbox(w.headers, {})).items.find((i) => i.conversationId === id)!;
    expect(row.preview?.senderType).toBe("AI");
    expect(Array.from(row.preview!.body)).toHaveLength(120);
    const empty = await conversation(w, "بلا رسائل", []);
    expect((await listInbox(w.headers, {})).items.find((i) => i.conversationId === empty)?.preview).toBeNull();
  });

  test("pages of 50 with a cursor; no duplicates across pages", async () => {
    const w = await workspace();
    for (let i = 0; i < 53; i++) await conversation(w, `عميل ${i}`);
    const first = await listInbox(w.headers, {});
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await listInbox(w.headers, { cursor: first.nextCursor! });
    expect(second.items).toHaveLength(3);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((i) => i.conversationId)).size).toBe(53);
  });

  test("bad filter, cursor or take → VALIDATION", async () => {
    const w = await workspace();
    await expectAppError(listInbox(w.headers, { filter: "x" as "all" }), "VALIDATION");
    await expectAppError(listInbox(w.headers, { cursor: { id: 1 } as unknown as string }), "VALIDATION");
  });
});

describe("inboxChanges", () => {
  test("returns rows changed since the cursor, including one changed up to 5 s before it", async () => {
    const w = await workspace();
    const quiet = await conversation(w, "هادئ");
    const late = await conversation(w, "متأخر");
    const { syncedAt } = await listInbox(w.headers, {});
    // A change that committed after the poll but carries an earlier timestamp (it started before the poll).
    await prisma.conversation.update({ where: { id: late }, data: { updatedAt: new Date(new Date(syncedAt).getTime() - 3000) } });
    await prisma.conversation.update({ where: { id: quiet }, data: { updatedAt: new Date(new Date(syncedAt).getTime() - 60_000) } });

    const changes = await inboxChanges(w.headers, { since: syncedAt });
    expect(changes.items.map((i) => i.conversationId)).toEqual([late]);
    expect(Date.parse(changes.syncedAt)).toBeGreaterThanOrEqual(Date.parse(syncedAt));
  });

  test("more than 100 changes → 100 rows and truncated: true (the screen reloads its first page); fewer → false", async () => {
    const w = await workspace();
    const since = new Date(Date.now() - 60_000).toISOString();
    for (let i = 0; i < 101; i++) await conversation(w, `عميل ${i}`);
    const many = await inboxChanges(w.headers, { since });
    expect(many.items).toHaveLength(100);
    expect(many.truncated).toBe(true);
    // Age them all but one: since 5 minutes ago only that one changed.
    await prisma.conversation.updateMany({ data: { updatedAt: at(10) } });
    await prisma.conversation.update({ where: { id: many.items[0].conversationId }, data: { updatedAt: new Date() } });
    const few = await inboxChanges(w.headers, { since: at(5).toISOString() });
    expect(few.items).toHaveLength(1);
    expect(few.truncated).toBe(false);
  });

  test("marks a row inView=false when it no longer matches the filter (read → leaves 'unread')", async () => {
    const w = await workspace();
    const id = await conversation(w, "سارة");
    const { syncedAt } = await listInbox(w.headers, { filter: "unread" });
    await markConversationRead(w.headers, id, 1);
    const changes = await inboxChanges(w.headers, { since: syncedAt, filter: "unread" });
    expect(changes.items).toEqual([expect.objectContaining({ conversationId: id, unreadCount: 0, inView: false })]);
    expect(changes.counts.unread).toBe(0);
    await expectAppError(inboxChanges(w.headers, { since: "yesterday" }), "VALIDATION");
  });
});

describe("countAttention", () => {
  test.each([
    ["agent off, new customer message", () => [IN], 1],
    ["agent answered fully (AI reply after the customer)", () => [IN, AI], 0],
    ["staff replied last", (ctx: WorkspaceContext) => [IN, staffMsg(ctx)], 0],
    ["customer wrote 'شكراً' after a staff reply", (ctx: WorkspaceContext) => [IN, staffMsg(ctx), { ...IN, body: "شكراً" }], 1],
  ] as const)("%s → %i", async (_name, messages, expected) => {
    const w = await workspace();
    await conversation(w, "سارة", [...messages(w.ctx)]);
    expect(await countAttention(w.headers)).toBe(expected);
  });

  test("agent handed over → 1; staff opened (marked read) but did not reply → still 1", async () => {
    const w = await workspace();
    const handed = await conversation(w, "محوّل", [IN, AI]);
    await setConv(handed, { needsHuman: true, needsHumanReason: "AGENT_UNKNOWN" });
    expect(await countAttention(w.headers)).toBe(1);
    const opened = await conversation(w, "مفتوحة", [IN]);
    await markConversationRead(w.headers, opened, 1);
    expect(await countAttention(w.headers)).toBe(2);
  });
});

describe("countPendingAlerts", () => {
  test("countPendingAlerts counts only conversations with a pending alert, in this workspace", async () => {
    const w = await workspace();
    const other = await workspace("b");
    const alerted = await conversation(w, "سارة");
    await conversation(w, "ريم"); // needs attention, but no alert was sent
    const elsewhere = await conversation(other, "خالد");
    expect(await countPendingAlerts(w.headers)).toBe(0);

    await prisma.conversation.update({ where: { id: alerted }, data: { alertPendingSince: new Date() } });
    await prisma.conversation.update({ where: { id: elsewhere }, data: { alertPendingSince: new Date() } });
    expect(await countPendingAlerts(w.headers)).toBe(1);
    expect(await countAttention(w.headers)).toBe(2); // the attention count is unchanged
  });
});

describe("inbox routes", () => {
  const ORIGIN = "http://localhost:3000";

  test("401 without a session; bad since → 422; JSON is no-store", async () => {
    const w = await workspace();
    await conversation(w, "سارة");
    const since = new Date(Date.now() - 60_000).toISOString();

    expect((await inboxGet(new Request(`${ORIGIN}/api/inbox?since=${since}`))).status).toBe(401);
    expect((await attentionGet(new Request(`${ORIGIN}/api/inbox/attention`))).status).toBe(401);

    const ok = await inboxGet(new Request(`${ORIGIN}/api/inbox?since=${encodeURIComponent(since)}&f=needs`, { headers: w.headers }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    const body = await ok.json();
    expect(body.items[0]).toMatchObject({ contactName: "سارة", inView: false }); // not needs-human
    expect((await inboxGet(new Request(`${ORIGIN}/api/inbox?since=x`, { headers: w.headers }))).status).toBe(422);
    expect((await inboxGet(new Request(`${ORIGIN}/api/inbox?since=${since}&f=bogus`, { headers: w.headers }))).status).toBe(422);

    const count = await attentionGet(new Request(`${ORIGIN}/api/inbox/attention`, { headers: w.headers }));
    expect(await count.json()).toEqual({ count: 1, alerts: 0 });
  });

  test("without since it returns a page (the list's first load and 'more'); bad cursor → 422", async () => {
    const w = await workspace();
    await conversation(w, "سارة");
    await conversation(w, "ريم");

    const first = await inboxGet(new Request(`${ORIGIN}/api/inbox?f=all`, { headers: w.headers }));
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.items.map((i: { contactName: string }) => i.contactName)).toEqual(["ريم", "سارة"]);
    expect(body).toMatchObject({ nextCursor: null, counts: { all: 2 } });
    expect(typeof body.syncedAt).toBe("string");

    const filtered = await (await inboxGet(new Request(`${ORIGIN}/api/inbox?q=${encodeURIComponent("سارة")}`, { headers: w.headers }))).json();
    expect(filtered.items.map((i: { contactName: string }) => i.contactName)).toEqual(["سارة"]);
    expect((await inboxGet(new Request(`${ORIGIN}/api/inbox?cursor=${"x".repeat(65)}`, { headers: w.headers }))).status).toBe(422);
  });
});

describe("after-hours labels (Part 4c)", () => {
  test("arrivedClosed = needsHuman and set while closed; windowExpired = WhatsApp needing a reply with its window closed", async () => {
    const w = await workspace();
    const night = await conversation(w, "ليلى");
    await prisma.conversation.update({
      where: { id: night },
      data: { needsHuman: true, needsHumanReason: "CUSTOMER_REQUEST", needsHumanWhileClosed: true },
    });
    const handled = await conversation(w, "منى");
    await prisma.conversation.update({ where: { id: handled }, data: { needsHumanWhileClosed: true } }); // no needsHuman → no label
    const expired = await conversation(w, "سعد");
    await prisma.conversation.update({ where: { id: expired }, data: { channel: "WHATSAPP", awaitingReply: true, lastInboundAt: at(25 * 60) } });
    const fresh = await conversation(w, "هند");
    await prisma.conversation.update({ where: { id: fresh }, data: { channel: "WHATSAPP", awaitingReply: true, lastInboundAt: at(60) } });
    const answered = await conversation(w, "فهد", [IN, AI]);
    await prisma.conversation.update({ where: { id: answered }, data: { channel: "WHATSAPP", lastInboundAt: at(25 * 60) } });

    const flags = (items: Array<{ contactName: string; arrivedClosed: boolean; windowExpired: boolean }>) =>
      Object.fromEntries(items.map((i) => [i.contactName, [i.arrivedClosed, i.windowExpired]]));
    const expected = { ليلى: [true, false], منى: [false, false], سعد: [false, true], هند: [false, false], فهد: [false, false] };
    expect(flags((await listInbox(w.headers, {})).items)).toEqual(expected);
    const since = new Date(Date.now() - 60_000).toISOString();
    expect(flags((await inboxChanges(w.headers, { since })).items)).toEqual(expected);
  });
});
