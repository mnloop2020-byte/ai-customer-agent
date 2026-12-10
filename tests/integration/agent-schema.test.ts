import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/shared/db/client";
import { resetDatabase } from "../setup/db";

// Database-level guarantees of the agent catalog schema. Uses raw `prisma` on purpose:
// these rules must hold even when application code is wrong.

beforeEach(async () => {
  await resetDatabase();
});

/** A workspace with one contact, its web chat conversation and one inbound message. */
async function makeWorkspace(label: string) {
  const workspaceId = randomUUID();
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug: `${label}-${workspaceId}` } });
  const contact = await prisma.contact.create({ data: { workspaceId, displayName: "نورة" } });
  const conversation = await prisma.conversation.create({ data: { workspaceId, contactId: contact.id, channel: "WEB_CHAT" } });
  const message = await prisma.message.create({
    data: {
      workspaceId,
      conversationId: conversation.id,
      seq: 1,
      direction: "INBOUND",
      senderType: "CONTACT",
      body: "كم التبييض؟",
      status: "RECEIVED",
    },
  });
  return { workspaceId, contactId: contact.id, conversationId: conversation.id, messageId: message.id };
}

function run(w: { workspaceId: string; conversationId: string; messageId: string }) {
  return prisma.agentRun.create({
    data: { workspaceId: w.workspaceId, conversationId: w.conversationId, triggerMessageId: w.messageId },
  });
}

function question(
  w: { workspaceId: string },
  conversationId: string,
  messageId: string,
  knowledgeItemId?: string,
) {
  return prisma.unansweredQuestion.create({
    data: { workspaceId: w.workspaceId, conversationId, messageId, question: "هل عندكم مواقف؟", knowledgeItemId },
  });
}

describe("agent catalog schema guarantees", () => {
  test("agent_settings: one row per workspace, enabled defaults to false", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const settings = await prisma.agentSettings.create({ data: { workspaceId } });
    expect(settings.enabled).toBe(false);
    expect(settings.businessDescription).toBe("");
    expect(settings.openingHours).toEqual({ sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] });
    await expect(prisma.agentSettings.create({ data: { workspaceId } })).rejects.toThrow();
  });

  test("knowledge items default to ACTIVE, SAR and not 'from'", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const item = await prisma.knowledgeItem.create({
      data: { workspaceId, kind: "SERVICE", title: "تبييض", priceAmount: "800.00" },
    });
    expect([item.status, item.priceCurrency, item.priceFrom, item.priceAmount?.toString()]).toEqual(["ACTIVE", "SAR", false, "800"]);
  });

  test("agent_run.triggerMessageId is unique", async () => {
    const w = await makeWorkspace("a");
    const created = await run(w);
    expect(created.outcome).toBeNull();
    expect(created.sourceIds).toEqual([]);
    await expect(run(w)).rejects.toThrow();
    expect(await prisma.agentRun.count()).toBe(1);
  });

  test("unanswered_question cannot point at another workspace's conversation or message", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await expect(question(a, b.conversationId, a.messageId)).rejects.toThrow();
    await expect(question(a, a.conversationId, b.messageId)).rejects.toThrow();
    const itemInB = await prisma.knowledgeItem.create({ data: { workspaceId: b.workspaceId, kind: "FAQ", title: "س", body: "ج" } });
    await expect(question(a, a.conversationId, a.messageId, itemInB.id)).rejects.toThrow();
    expect(await prisma.unansweredQuestion.count()).toBe(0);
  });

  test("agent_run cannot point at another workspace's conversation or message", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await expect(run({ workspaceId: a.workspaceId, conversationId: b.conversationId, messageId: a.messageId })).rejects.toThrow();
    await expect(run({ workspaceId: a.workspaceId, conversationId: a.conversationId, messageId: b.messageId })).rejects.toThrow();
    expect(await prisma.agentRun.count()).toBe(0);
  });

  test("conversation.needsHuman and agentPaused default to false", async () => {
    const { conversationId } = await makeWorkspace("a");
    const c = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([false, null, false]);
  });

  test("deleting a workspace removes its catalog, questions and runs", async () => {
    const w = await makeWorkspace("a");
    await prisma.agentSettings.create({ data: { workspaceId: w.workspaceId } });
    const item = await prisma.knowledgeItem.create({ data: { workspaceId: w.workspaceId, kind: "FAQ", title: "س", body: "ج" } });
    await question(w, w.conversationId, w.messageId, item.id);
    await run(w);
    await prisma.organization.delete({ where: { id: w.workspaceId } });
    expect([
      await prisma.agentSettings.count(),
      await prisma.knowledgeItem.count(),
      await prisma.unansweredQuestion.count(),
      await prisma.agentRun.count(),
    ]).toEqual([0, 0, 0, 0]);
  });

  test("deleting a contact removes its conversation's runs and questions", async () => {
    const w = await makeWorkspace("a");
    await question(w, w.conversationId, w.messageId);
    await run(w);
    await prisma.contact.delete({ where: { id: w.contactId } });
    expect([await prisma.unansweredQuestion.count(), await prisma.agentRun.count()]).toEqual([0, 0]);
  });

  test("Part 4c: alwaysOpen, conversation closed-flags, COMPLAINT, CLOSED_ACK and the closure table", async () => {
    const w = await makeWorkspace("a");
    const settings = await prisma.agentSettings.create({ data: { workspaceId: w.workspaceId } });
    expect(settings.alwaysOpen).toBe(false);

    const c = await prisma.conversation.findUniqueOrThrow({ where: { id: w.conversationId } });
    expect([c.needsHumanWhileClosed, c.closedNoticeUntil]).toEqual([false, null]);
    await prisma.conversation.update({ where: { id: w.conversationId }, data: { needsHumanReason: "COMPLAINT" } });
    await prisma.agentRun.create({
      data: { workspaceId: w.workspaceId, conversationId: w.conversationId, triggerMessageId: w.messageId, outcome: "CLOSED_ACK" },
    });

    const closure = await prisma.closure.create({
      data: { workspaceId: w.workspaceId, name: "إجازة", startDate: new Date("2026-12-19"), endDate: new Date("2026-12-20") },
    });
    expect([closure.note, closure.startDate.toISOString().slice(0, 10)]).toEqual([null, "2026-12-19"]);
    await prisma.organization.delete({ where: { id: w.workspaceId } });
    expect(await prisma.closure.count()).toBe(0);
  });
});
