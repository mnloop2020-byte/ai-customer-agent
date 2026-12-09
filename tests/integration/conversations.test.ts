import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import {
  appendMessageInTx,
  messagesAfter,
  openConversationInTx,
  type MessageView,
} from "@/modules/messaging/conversations";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { resetDatabase } from "../setup/db";
import { expectNoPii } from "../helpers/crm";

beforeEach(async () => {
  await resetDatabase();
});

async function makeWorkspace(label: string) {
  const workspaceId = randomUUID();
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug: `${label}-${workspaceId}` } });
  const contact = await prisma.contact.create({ data: { workspaceId, displayName: "سارة" } });
  return { workspaceId, contactId: contact.id, db: scopedDb({ workspaceId }) };
}

async function openChat(label = "a") {
  const ws = await makeWorkspace(label);
  const { conversationId } = await ws.db.$transaction((tx) =>
    openConversationInTx(tx, { contactId: ws.contactId, channel: "WEB_CHAT" }),
  );
  return { ...ws, conversationId };
}

const inbound = (body: string, clientMessageId?: string) => ({
  direction: "INBOUND" as const,
  senderType: "CONTACT" as const,
  body,
  clientMessageId,
  status: "RECEIVED" as const,
});

const outbound = (body: string, senderUserId: string, clientMessageId?: string) => ({
  direction: "OUTBOUND" as const,
  senderType: "USER" as const,
  senderUserId,
  body,
  clientMessageId,
  status: "SENT" as const,
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("conversation core", () => {
  test("20 concurrent appends get seq 1..20 with no gaps", async () => {
    const c = await openChat();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        c.db.$transaction((tx) =>
          appendMessageInTx(tx, c.conversationId, i % 2 ? outbound(`m${i}`, "user-1") : inbound(`m${i}`)),
        ),
      ),
    );

    expect(results.map((m) => m.seq).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect(conv.lastSeq).toBe(20);
    expect(await prisma.message.count({ where: { conversationId: c.conversationId } })).toBe(20);
  });

  test("the same clientMessageId twice (concurrently) stores one message and returns it to both", async () => {
    const c = await openChat();
    const clientMessageId = randomUUID();
    const [first, second] = await Promise.all([
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound("مرحبا", clientMessageId))),
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound("مرحبا", clientMessageId))),
    ]);

    expect(first).toEqual(second);
    expect(first).toMatchObject({ seq: 1, body: "مرحبا", clientMessageId, senderName: null });
    expect(await prisma.message.count()).toBe(1);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } })).lastSeq).toBe(1);
  });

  test("a clientMessageId already used by another sender → CONFLICT", async () => {
    const c = await openChat();
    const clientMessageId = randomUUID();
    await c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, outbound("رد الموظف", "user-1", clientMessageId)));

    // The visitor replays the staff message's id: refused, and the staff message is not handed back.
    await expectAppError(
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound("x", clientMessageId))),
      "CONFLICT",
    );
    // Another staff member with the same id: refused too.
    await expectAppError(
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, outbound("y", "user-2", clientMessageId))),
      "CONFLICT",
    );
    // The same staff member retrying: gets their message back.
    const retry = await c.db.$transaction((tx) =>
      appendMessageInTx(tx, c.conversationId, outbound("رد الموظف", "user-1", clientMessageId)),
    );
    expect(retry).toMatchObject({ seq: 1, senderType: "USER", body: "رد الموظف" });
    expect(await prisma.message.count()).toBe(1);
  });

  test("messagesAfter returns only newer messages in order and the current lastSeq", async () => {
    const c = await openChat();
    for (const body of ["1", "2", "3", "4"]) {
      await c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound(body)));
    }

    const page = await messagesAfter(c.db, c.conversationId, 2);
    expect(page.lastSeq).toBe(4);
    expect(page.messages.map((m: MessageView) => [m.seq, m.body])).toEqual([
      [3, "3"],
      [4, "4"],
    ]);
    expect(page.messages[0]).toEqual({
      id: expect.any(String),
      seq: 3,
      direction: "INBOUND",
      senderType: "CONTACT",
      senderName: null,
      body: "3",
      status: "RECEIVED",
      clientMessageId: null,
      createdAt: expect.any(Date),
      contentType: "TEXT",
      failureCode: null,
    });

    expect((await messagesAfter(c.db, c.conversationId, 4)).messages).toEqual([]);
    expect((await messagesAfter(c.db, c.conversationId, 0, 2)).messages.map((m) => m.seq)).toEqual([1, 2]);
    expect((await messagesAfter(c.db, c.conversationId, 0, 0)).messages.map((m) => m.seq)).toEqual([1]); // take ≥ 1
    expect((await messagesAfter(c.db, c.conversationId, 0, 1000)).messages).toHaveLength(4); // take ≤ 100
  });

  test("inbound sets awaitingReply, outbound clears it; contact lastActivityAt moves", async () => {
    const c = await openChat();
    const conv = () => prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    const contact = () => prisma.contact.findUniqueOrThrow({ where: { id: c.contactId } });
    const before = (await contact()).lastActivityAt;

    const m1 = await c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound("سؤال")));
    let row = await conv();
    expect(row.awaitingReply).toBe(true);
    expect(row.lastInboundAt).toEqual(m1.createdAt);
    expect(row.lastMessageAt).toEqual(m1.createdAt);
    expect(row.lastOutboundAt).toBeNull();
    expect((await contact()).lastActivityAt).toEqual(m1.createdAt);
    expect(m1.createdAt.getTime()).toBeGreaterThanOrEqual(before.getTime());

    const m2 = await c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, outbound("جواب", "user-1")));
    row = await conv();
    expect(row.awaitingReply).toBe(false);
    expect(row.lastOutboundAt).toEqual(m2.createdAt);
    expect(row.lastInboundAt).toEqual(m1.createdAt);
    expect((await contact()).lastActivityAt).toEqual(m2.createdAt);

    // No timeline entry per message: only CONVERSATION_STARTED.
    const types = (await prisma.contactActivity.findMany({ where: { contactId: c.contactId } })).map((a) => a.type);
    expect(types).toEqual(["CONVERSATION_STARTED"]);
  });

  test("a body with <script> is stored verbatim", async () => {
    const c = await openChat();
    const body = `<script>alert("x")</script> <b>مرحبا</b> & hello`;
    const m = await c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, inbound(body)));
    expect(m.body).toBe(body);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: m.id } })).body).toBe(body);
  });

  test("openConversationInTx is idempotent and logs CONVERSATION_STARTED once without PII", async () => {
    const ws = await makeWorkspace("a");
    const open = () =>
      ws.db.$transaction((tx) => openConversationInTx(tx, { contactId: ws.contactId, channel: "WEB_CHAT" }));

    const [a, b] = await Promise.all([open(), open()]);
    const c = await open();
    expect(new Set([a.conversationId, b.conversationId, c.conversationId]).size).toBe(1);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(c.created).toBe(false);

    const activity = await prisma.contactActivity.findMany({ where: { contactId: ws.contactId } });
    expect(activity).toHaveLength(1);
    expect(activity[0]).toMatchObject({
      type: "CONVERSATION_STARTED",
      actorType: "SYSTEM",
      data: { conversationId: a.conversationId, channel: "WEB_CHAT" },
    });
    expectNoPii(activity, ["سارة"]);
  });

  test("openConversationInTx refuses another workspace's contact", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await expectAppError(
      a.db.$transaction((tx) => openConversationInTx(tx, { contactId: b.contactId, channel: "WEB_CHAT" })),
      "NOT_FOUND",
    );
    expect(await prisma.conversation.count()).toBe(0);
  });

  test("appending to another workspace's conversation → NOT_FOUND", async () => {
    const a = await openChat("a");
    const b = await makeWorkspace("b");
    await expectAppError(
      b.db.$transaction((tx) => appendMessageInTx(tx, a.conversationId, inbound("x"))),
      "NOT_FOUND",
    );
    await expectAppError(messagesAfter(b.db, a.conversationId, 0), "NOT_FOUND");
    expect(await prisma.message.count()).toBe(0);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: a.conversationId } })).lastSeq).toBe(0);
  });
});
