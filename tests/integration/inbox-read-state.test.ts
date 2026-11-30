import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { markConversationRead } from "@/modules/inbox/read-state";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { resumeAgent, sendStaffMessage } from "@/modules/messaging/staff";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { signUpVerified } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
});

afterAll(async () => {
  await redis.quit();
});

/** A workspace with Web Chat on, an owner and a staff member. */
async function business(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template: "GENERAL" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId, scope };
}

/** A visitor conversation with `count` customer messages (seq 1..count). */
async function chat(b: Awaited<ReturnType<typeof business>>, count = 1) {
  const { token, message } = await startVisitorChat(b.scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body: "رسالة 1",
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  for (let i = 2; i <= count; i++) await postVisitorMessage(b.scope, token, { clientMessageId: randomUUID(), body: `رسالة ${i}` });
  clearAfter();
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
  return { token, conversationId: row.conversationId };
}

const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

/** Unread computed from the messages themselves, to check the stored counter against. */
async function unreadFromMessages(conversationId: string) {
  const c = await conversationOf(conversationId);
  return prisma.message.count({ where: { conversationId, direction: "INBOUND", seq: { gt: c.lastReadSeq } } });
}

describe("team-wide read state", () => {
  test("an inbound message adds 1 to unreadCount; staff and AI messages do not", async () => {
    const b = await business();
    const c = await chat(b, 2);
    expect((await conversationOf(c.conversationId)).unreadCount).toBe(2);

    await sendStaffMessage(b.staff, c.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    await scopedDb({ workspaceId: b.workspaceId }).$transaction((tx) =>
      appendMessageInTx(tx, c.conversationId, { direction: "OUTBOUND", senderType: "AI", body: "رد آلي", status: "SENT" }),
    );
    expect((await conversationOf(c.conversationId)).unreadCount).toBe(2);
  });

  test("markConversationRead(seq) sets lastReadSeq and recomputes unreadCount", async () => {
    const b = await business();
    const c = await chat(b, 3);
    expect(await markConversationRead(b.staff, c.conversationId, 2)).toEqual({ unreadCount: 1 });
    expect(await conversationOf(c.conversationId)).toMatchObject({ lastReadSeq: 2, unreadCount: 1 });
    // The owner shares the same team-wide state.
    expect(await markConversationRead(b.owner, c.conversationId, 3)).toEqual({ unreadCount: 0 });
  });

  test("a message that arrived after the shown seq stays unread", async () => {
    const b = await business();
    const c = await chat(b, 3);
    await postVisitorMessage(b.scope, c.token, { clientMessageId: randomUUID(), body: "رسالة 4" }); // after the screen showed 3
    expect(await markConversationRead(b.staff, c.conversationId, 3)).toEqual({ unreadCount: 1 });
  });

  test("the read mark never moves backwards and never passes lastSeq", async () => {
    const b = await business();
    const c = await chat(b, 3);
    await markConversationRead(b.staff, c.conversationId, 3);
    await markConversationRead(b.staff, c.conversationId, 1);
    expect((await conversationOf(c.conversationId)).lastReadSeq).toBe(3);
    await markConversationRead(b.staff, c.conversationId, 99);
    expect((await conversationOf(c.conversationId)).lastReadSeq).toBe(3);
  });

  test("bad seq → VALIDATION; another workspace → NOT_FOUND and nothing changes", async () => {
    const a = await business("a");
    const other = await business("b");
    const c = await chat(a, 2);
    for (const seq of [-1, 1.5, Number.NaN, "2" as unknown as number]) {
      await expectAppError(markConversationRead(a.staff, c.conversationId, seq), "VALIDATION");
    }
    await expectAppError(markConversationRead(other.staff, c.conversationId, 2), "NOT_FOUND");
    expect(await conversationOf(c.conversationId)).toMatchObject({ lastReadSeq: 0, unreadCount: 2 });
  });

  test("updatedAt moves on a new message, on a read and on an agent flag change", async () => {
    const b = await business();
    const c = await chat(b, 1);
    const steps: Array<() => Promise<unknown>> = [
      () => postVisitorMessage(b.scope, c.token, { clientMessageId: randomUUID(), body: "مرحبا" }),
      () => markConversationRead(b.staff, c.conversationId, 2),
      () => resumeAgent(b.staff, c.conversationId),
    ];
    for (const step of steps) {
      const before = (await conversationOf(c.conversationId)).updatedAt;
      await new Promise((r) => setTimeout(r, 5));
      await step();
      expect((await conversationOf(c.conversationId)).updatedAt.getTime()).toBeGreaterThan(before.getTime());
    }
  });

  test("invariant: unreadCount equals INBOUND messages with seq > lastReadSeq after any mix of sends and reads", async () => {
    const b = await business();
    const c = await chat(b, 1);
    const actions = [
      () => postVisitorMessage(b.scope, c.token, { clientMessageId: randomUUID(), body: "س" }),
      () => sendStaffMessage(b.staff, c.conversationId, { clientMessageId: randomUUID(), body: "ج" }),
      async () => markConversationRead(b.staff, c.conversationId, (await conversationOf(c.conversationId)).lastSeq),
      async () => markConversationRead(b.owner, c.conversationId, Math.max(0, (await conversationOf(c.conversationId)).lastSeq - 1)),
    ];
    for (let i = 0; i < 24; i++) {
      await actions[(i * 7 + 3) % actions.length]();
      expect((await conversationOf(c.conversationId)).unreadCount).toBe(await unreadFromMessages(c.conversationId));
    }
  });
});
