import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { setAgentEnabled } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { getContactConversation, getConversationForStaff, staffMessagesAfter } from "@/modules/messaging/staff";
import { resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, fakeModel } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";

const originalKey = env.OPENROUTER_API_KEY;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key";
});

afterAll(async () => {
  env.OPENROUTER_API_KEY = originalKey;
  await redis.quit();
});

async function workspace(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}` });
  const ctx = await requireWorkspaceContext(owner.headers);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  return { headers: owner.headers, workspaceId: ctx.workspaceId, scope: (await resolvePublicChat(org.slug)) as PublicChatScope };
}

async function visitor(scope: PublicChatScope) {
  const { message } = await startVisitorChat(scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body: "كم التبييض؟",
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  clearAfter();
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true, conversation: { select: { contactId: true } } } });
  return { messageId: message.id, conversationId: row.conversationId, contactId: row.conversation.contactId };
}

describe("opening a conversation by id (staff)", () => {
  test("getConversationForStaff returns messages, agent flags and sources by conversation id", async () => {
    const w = await workspace();
    const item = await createKnowledgeItem(w.headers, { kind: "SERVICE", title: "تبييض", price: { amount: "800" } });
    await setAgentEnabled(w.headers, true);
    const v = await visitor(w.scope);
    await runAgentTurn({ workspaceId: w.workspaceId, triggerMessageId: v.messageId }, { model: fakeModel(() => answer("التبييض بـ 800 ريال", [item.id])) });

    const conv = await getConversationForStaff(w.headers, v.conversationId);
    expect(conv).toMatchObject({
      conversationId: v.conversationId,
      contactId: v.contactId,
      channel: "WEB_CHAT",
      lastSeq: 2,
      agent: { needsHuman: false, needsHumanReason: null, agentPaused: false },
    });
    expect(conv.messages.map((m) => [m.senderType, m.sources])).toEqual([
      ["CONTACT", undefined],
      ["AI", ["تبييض"]],
    ]);
    expect(conv.messages[0].senderName).toBe("سارة");
  });

  test("getConversationForStaff, getContactConversation and staffMessagesAfter never change lastReadSeq or unreadCount", async () => {
    const w = await workspace();
    const v = await visitor(w.scope);
    const before = await prisma.conversation.findUniqueOrThrow({ where: { id: v.conversationId } });
    await getConversationForStaff(w.headers, v.conversationId);
    await getContactConversation(w.headers, v.contactId);
    await staffMessagesAfter(w.headers, v.conversationId, 0);
    const after = await prisma.conversation.findUniqueOrThrow({ where: { id: v.conversationId } });
    expect([after.lastReadSeq, after.unreadCount]).toEqual([before.lastReadSeq, before.unreadCount]);
    expect(after.unreadCount).toBe(1);
  });

  test("another workspace's conversation id → NOT_FOUND", async () => {
    const a = await workspace("a");
    const b = await workspace("b");
    const v = await visitor(a.scope);
    await expect(getConversationForStaff(b.headers, v.conversationId)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
  });
});
