import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { setAgentEnabled } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { markConversationRead } from "@/modules/inbox/read-state";
import { resumeAgent, sendStaffMessage, staffMessagesAfter } from "@/modules/messaging/staff";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { considerAlert } from "@/modules/notifications/consider";
import { saveMyPushSubscription } from "@/modules/notifications/subscriptions";
import { isWatched, markWatched } from "@/modules/notifications/watch";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, fakeModel, handoff } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { fakePush } from "../helpers/push";

const originalKey = env.OPENROUTER_API_KEY;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key"; // lets the owner enable the agent; no real client exists in tests
});

afterEach(() => {
  env.OPENROUTER_API_KEY = originalKey;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await redis.quit();
});

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

/** A workspace with Web Chat on, an owner (one Push device) and a staff member. The agent is off unless asked. */
async function business(prefix = "a", opts: { agent?: boolean } = {}) {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  const { id: workspaceId } = await createWorkspace(owner.headers, { name: `منشأة ${prefix}` });
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const org = await prisma.organization.update({ where: { id: workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  if (opts.agent) await setAgentEnabled(owner.headers, true);
  await saveMyPushSubscription(owner.headers, { endpoint: `https://fcm.googleapis.com/fcm/send/${prefix}-owner`, keys: KEYS });
  clearMemoryOutbox();
  return { owner: owner.headers, staff: staff.headers, workspaceId, scope };
}

async function visitor(scope: PublicChatScope, body = "مرحبا") {
  const { token, message } = await startVisitorChat(scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body,
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true, seq: true } });
  clearAfter(); // these tests call runAgentTurn/considerAlert explicitly
  return { token, messageId: message.id, conversationId: row.conversationId, seq: row.seq };
}

async function post(scope: PublicChatScope, token: string, body = "؟") {
  const message = await postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body });
  clearAfter();
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { seq: true } });
  return { messageId: message.id, seq: row.seq };
}

const pendingOf = async (conversationId: string) =>
  (await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { alertPendingSince: true } })).alertPendingSince;

describe("considerAlert", () => {
  test("handoff → sent, reason CUSTOMER_REQUEST", async () => {
    const b = await business("a", { agent: true });
    const v = await visitor(b.scope, "أبي أكلم موظف");
    await runAgentTurn(
      { workspaceId: b.workspaceId, triggerMessageId: v.messageId },
      { model: fakeModel(() => handoff("أحوّلك لموظف", "CUSTOMER_REQUEST")) },
    );
    const push = fakePush();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("sent");
    expect(push.calls).toHaveLength(1);
    expect(push.calls[0].payload.body).toContain("طلب التحدث مع موظف");
    expect(push.calls[0].payload.body).toContain("سارة");
    expect(push.calls[0].payload.body).not.toContain("أبي أكلم موظف"); // never the message text
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]);
    expect(await pendingOf(v.conversationId)).toBeInstanceOf(Date);
  });

  test("agent off → customer message alerts with AWAITING_REPLY", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const push = fakePush();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("sent");
    expect(push.calls[0].payload.body).toContain("رسالة جديدة تنتظر رداً");
  });

  test("agent answered → not_needed, nothing sent", async () => {
    const b = await business("a", { agent: true });
    const v = await visitor(b.scope);
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: fakeModel(() => answer("أهلاً")) });
    const push = fakePush();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("not_needed");
    expect(push.calls).toHaveLength(0);
    expect(getMemoryOutbox()).toHaveLength(0);
    expect(await pendingOf(v.conversationId)).toBeNull();
  });

  test("agent paused after a staff reply → customer reply alerts", async () => {
    const b = await business("a", { agent: true });
    const v = await visitor(b.scope);
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: fakeModel(() => answer("أهلاً")) });
    await sendStaffMessage(b.staff, v.conversationId, { clientMessageId: randomUUID(), body: "معك أحمد" });
    const reply = await post(b.scope, v.token, "طيب");
    const model = fakeModel(() => answer("لن يُستدعى"));
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: reply.messageId }, { model });
    expect(model.calls).toHaveLength(0); // paused: the agent stays quiet

    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: reply.messageId }, { push: fakePush() })).toBe("sent");
  });

  test("an older message's run → not_latest", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await post(b.scope, v.token, "ثانية");
    const push = fakePush();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("not_latest");
    expect(push.calls).toHaveLength(0);
  });

  test("already read up to the message → already_read", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await markConversationRead(b.staff, v.conversationId, v.seq);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push: fakePush() })).toBe("already_read");
  });

  test("watched (markWatched) → watched; key TTL is 30 s; key gone → sent", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await markWatched(b.workspaceId, v.conversationId);
    const key = `watch:${b.workspaceId}:${v.conversationId}`;
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThanOrEqual(25);
    expect(ttl).toBeLessThanOrEqual(30);

    const push = fakePush();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("watched");
    expect(push.calls).toHaveLength(0);
    expect(await pendingOf(v.conversationId)).toBeNull();

    await redis.del(key); // the pane closed and the mark expired
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push })).toBe("sent");
  });

  test("Redis error in isWatched → treated as not watched", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await markWatched(b.workspaceId, v.conversationId);
    vi.spyOn(redis, "exists").mockRejectedValueOnce(new Error("redis down"));
    const warn = vi.spyOn(logger, "warn");
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { push: fakePush() })).toBe("sent");
    expect(warn).toHaveBeenCalled();
  });

  test("five messages, concurrent considerAlert → exactly one notify", async () => {
    const b = await business();
    const v = await visitor(b.scope, "1");
    const ids = [v.messageId];
    for (const body of ["2", "3", "4", "5"]) ids.push((await post(b.scope, v.token, body)).messageId);
    const latest = ids.at(-1)!;

    const push = fakePush();
    // Every message's run, plus overlapping runs for the latest one (several servers, retries).
    const decisions = await Promise.all(
      [...ids, latest, latest, latest].map((id) => considerAlert({ workspaceId: b.workspaceId, triggerMessageId: id }, { push })),
    );
    expect(decisions.filter((d) => d === "sent")).toHaveLength(1);
    expect(decisions.filter((d) => d === "not_latest")).toHaveLength(4);
    expect(push.calls).toHaveLength(1);
    expect(getMemoryOutbox()).toHaveLength(1);
  });

  test("read, staff reply and resume each clear the pending mark; next message alerts again", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const consider = (id: string) => considerAlert({ workspaceId: b.workspaceId, triggerMessageId: id }, { push: fakePush() });
    expect(await consider(v.messageId)).toBe("sent");
    const second = await post(b.scope, v.token);
    expect(await consider(second.messageId)).toBe("already_pending");

    await markConversationRead(b.staff, v.conversationId, second.seq, { attended: true });
    expect(await pendingOf(v.conversationId)).toBeNull();
    const third = await post(b.scope, v.token);
    expect(await consider(third.messageId)).toBe("sent");

    await sendStaffMessage(b.staff, v.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    expect(await pendingOf(v.conversationId)).toBeNull();
    const fourth = await post(b.scope, v.token);
    expect(await consider(fourth.messageId)).toBe("sent");

    await resumeAgent(b.staff, v.conversationId);
    expect(await pendingOf(v.conversationId)).toBeNull();
  });

  test("a read from an unattended pane (screen left open, nobody at it) keeps the pending mark: one alert, not one per message", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const consider = (id: string) => considerAlert({ workspaceId: b.workspaceId, triggerMessageId: id }, { push: fakePush() });
    expect(await consider(v.messageId)).toBe("sent");
    await markConversationRead(b.staff, v.conversationId, v.seq, { attended: false });
    expect(await pendingOf(v.conversationId)).toBeInstanceOf(Date);
    const second = await post(b.scope, v.token);
    expect(await consider(second.messageId)).toBe("already_pending");
    await markConversationRead(b.staff, v.conversationId, second.seq); // no flag: not attended
    expect(await pendingOf(v.conversationId)).toBeInstanceOf(Date);
    // Unread state (Part 4a) still follows the screen.
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: v.conversationId } })).unreadCount).toBe(0);
  });

  test("a read that does not move lastReadSeq keeps the pending mark", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await markConversationRead(b.staff, v.conversationId, v.seq, { attended: true });
    const second = await post(b.scope, v.token);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: second.messageId }, { push: fakePush() })).toBe("sent");
    await markConversationRead(b.staff, v.conversationId, v.seq, { attended: true }); // the same seq again: nobody saw the new message
    expect(await pendingOf(v.conversationId)).toBeInstanceOf(Date);
  });

  test("staffMessagesAfter with attended sets the mark; without it does not", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await staffMessagesAfter(b.staff, v.conversationId, 0);
    expect(await isWatched(b.workspaceId, v.conversationId)).toBe(false);
    await staffMessagesAfter(b.staff, v.conversationId, 0, { attended: true });
    expect(await isWatched(b.workspaceId, v.conversationId)).toBe(true);
  });

  test("Redis down while setting the mark → the poll still answers (and the conversation will alert)", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    vi.spyOn(redis, "set").mockRejectedValueOnce(new Error("redis down"));
    const page = await staffMessagesAfter(b.staff, v.conversationId, 0, { attended: true });
    expect(page.messages).toHaveLength(1);
    expect(await isWatched(b.workspaceId, v.conversationId)).toBe(false);
  });

  test("another workspace's message id → null, nothing sent", async () => {
    const a = await business("a");
    const other = await business("b");
    const v = await visitor(a.scope);
    const push = fakePush();
    expect(await considerAlert({ workspaceId: other.workspaceId, triggerMessageId: v.messageId }, { push })).toBeNull();
    expect(await considerAlert({ workspaceId: a.workspaceId, triggerMessageId: "no-such-message" }, { push })).toBeNull();
    expect(push.calls).toHaveLength(0);
    expect(getMemoryOutbox()).toHaveLength(0);
    expect(await pendingOf(v.conversationId)).toBeNull();
  });
});
