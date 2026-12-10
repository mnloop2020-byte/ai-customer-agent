import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { fixedReply } from "@/modules/agent/replies";
import { setAgentEnabled } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { sendStaffMessage } from "@/modules/messaging/staff";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter, flushAfter, pendingAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel, handoff, unknown } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";
import { wamid } from "../helpers/whatsapp";
import type { MessageContentType } from "@/generated/prisma/enums";
import { considerAlert } from "@/modules/notifications/consider";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";

const originalKey = env.OPENROUTER_API_KEY;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key"; // lets the owner enable the agent; no OPENROUTER_MODEL, so no real client exists
});

afterEach(() => {
  env.OPENROUTER_API_KEY = originalKey;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await redis.quit();
});

/** A workspace with Web Chat and the agent on, a "تبييض 800" service, an owner and a staff member. */
async function business(prefix = "a", template: "GENERAL" | "CLINIC" = "GENERAL") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  const whitening = await createKnowledgeItem(owner.headers, { kind: "SERVICE", title: `تبييض ${prefix}`, price: { amount: "800" } });
  await enableAgent(owner.headers);
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId, scope, whiteningId: whitening.id };
}

async function visitor(scope: PublicChatScope, body = "كم التبييض؟") {
  const { token, message } = await startVisitorChat(scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body,
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
  clearAfter(); // tests run turns explicitly unless they test the scheduling itself
  return { token, messageId: message.id, conversationId: row.conversationId };
}

const post = (scope: PublicChatScope, token: string, body: string) =>
  postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body });

const aiMessages = (conversationId: string) =>
  prisma.message.findMany({ where: { conversationId, senderType: "AI" }, orderBy: { seq: "asc" } });

const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });
const runOf = (triggerMessageId: string) => prisma.agentRun.findUnique({ where: { triggerMessageId } });

describe("runAgentTurn", () => {
  test("'كم التبييض؟' with 'تبييض 800' → ANSWERED, AI message mentions 800, run has sourceIds", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("ANSWERED");

    const [reply] = await aiMessages(v.conversationId);
    expect(reply).toMatchObject({ direction: "OUTBOUND", senderType: "AI", status: "SENT", body: "التبييض بـ 800 ريال" });
    expect(await runOf(v.messageId)).toMatchObject({
      outcome: "ANSWERED",
      replyMessageId: reply.id,
      sourceIds: [b.whiteningId],
      model: "fake/model",
      inputTokens: 100,
      outputTokens: 20,
    });
    expect((await runOf(v.messageId))?.latencyMs).toBeGreaterThanOrEqual(0);
    const c = await conversationOf(v.conversationId);
    expect([c.awaitingReply, c.needsHuman, c.agentPaused]).toEqual([false, false, false]);
  });

  test("a visitor message schedules exactly one turn via after()", async () => {
    const b = await business();
    await startVisitorChat(b.scope, { token: null, name: "سارة", clientMessageId: randomUUID(), body: "مرحبا", ip: "203.0.113.9" });
    expect(pendingAfter()).toBe(1);
    // The scheduled turn uses the configured client; there is none in tests (no OPENROUTER_MODEL).
    await flushAfter();
    const [run] = await prisma.agentRun.findMany();
    expect(run).toMatchObject({ outcome: "SKIPPED", skipReason: "not_configured" });
    expect(await prisma.message.count({ where: { senderType: "AI" } })).toBe(0);
  });

  test("a further visitor message schedules a turn too", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await post(b.scope, v.token, "وكم التنظيف؟");
    expect(pendingAfter()).toBe(1);
  });

  test("UNKNOWN → honest reply, needsHuman AGENT_UNKNOWN, paused, one OPEN question; the next message gets no reply", async () => {
    const b = await business();
    const v = await visitor(b.scope, "هل عندكم مواقف؟");
    const model = fakeModel(() => unknown("خلني أتأكد لك من الفريق", "هل يوجد مواقف سيارات؟"));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("UNKNOWN");
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual(["خلني أتأكد لك من الفريق"]);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_UNKNOWN", true]);
    const questions = await prisma.unansweredQuestion.findMany();
    expect(questions).toEqual([
      expect.objectContaining({ conversationId: v.conversationId, messageId: v.messageId, question: "هل يوجد مواقف سيارات؟", status: "OPEN" }),
    ]);

    const next = await post(b.scope, v.token, "طيب؟");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model })).toBe("SKIPPED");
    expect(await runOf(next.id)).toMatchObject({ skipReason: "paused" });
    expect(await aiMessages(v.conversationId)).toHaveLength(1);
    expect(model.calls).toHaveLength(1);
  });

  test("UNKNOWN without a question falls back to the customer's message, cut to 300 characters", async () => {
    const b = await business();
    const long = "س".repeat(400);
    const v = await visitor(b.scope, long);
    const model = fakeModel(() => ({ ...unknown("خلني أتأكد", "x"), question: null }));
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model });
    const [q] = await prisma.unansweredQuestion.findMany();
    expect(q.question).toBe("س".repeat(300));
  });

  test("an invented price → the fixed text in the workspace language, flag and question", async () => {
    const b = await business();
    const v = await visitor(b.scope, "كم الحشوة؟");
    const model = fakeModel(() => answer("الحشوة بـ 350 ريال", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("GUARD_BLOCKED");
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([fixedReply("ar", "guardBlocked")]);
    expect(fixedReply("ar", "guardBlocked")).not.toMatch(/\d/);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_UNKNOWN", true]);
    expect((await prisma.unansweredQuestion.findFirstOrThrow()).question).toBe("كم الحشوة؟");
    expect(await runOf(v.messageId)).toMatchObject({ outcome: "GUARD_BLOCKED", sourceIds: [] });
  });

  test("an English workspace gets the English fixed text", async () => {
    const b = await business();
    await prisma.organization.update({ where: { id: b.workspaceId }, data: { defaultLocale: "en" } });
    const v = await visitor(b.scope, "price?");
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: fakeModel(() => answer("It is 999")) });
    expect((await aiMessages(v.conversationId))[0].body).toBe(fixedReply("en", "guardBlocked"));
  });

  test("the model throws or returns bad JSON → the fixed failed text, AGENT_ERROR; runAgentTurn does not throw", async () => {
    const b = await business();
    for (const respond of [
      () => {
        throw new Error("provider down");
      },
      () => "not an object",
    ]) {
      const v = await visitor(b.scope, "مرحبا");
      await prisma.conversation.update({ where: { id: v.conversationId }, data: { needsHuman: false, agentPaused: false } });
      const fresh = await post(b.scope, v.token, "هل أنتم موجودين؟");
      expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: fresh.id }, { model: fakeModel(respond) })).toBe("FAILED");
      expect((await aiMessages(v.conversationId)).at(-1)?.body).toBe(fixedReply("ar", "failed"));
      const c = await conversationOf(v.conversationId);
      expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_ERROR", true]);
    }
    expect(await prisma.unansweredQuestion.count()).toBe(0);
  });

  test("HANDOFF MEDICAL in a CLINIC → the handoff reply, reason MEDICAL, no question", async () => {
    const b = await business("c", "CLINIC");
    const v = await visitor(b.scope, "عندي ألم في ضرسي، وش آخذ؟");
    const model = fakeModel(() => handoff("بيتواصل معك أحد من الفريق", "MEDICAL"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("HANDOFF");
    expect(model.calls[0][0].content).toMatch(/MEDICAL/);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "MEDICAL", true]);
    expect(await prisma.unansweredQuestion.count()).toBe(0);
  });

  test("HANDOFF without a reason counts as a customer request", async () => {
    const b = await business();
    const v = await visitor(b.scope, "أبي أكلم موظف");
    await runAgentTurn(
      { workspaceId: b.workspaceId, triggerMessageId: v.messageId },
      { model: fakeModel(() => ({ ...handoff("أبشر", "CUSTOMER_REQUEST"), handoffReason: null })) },
    );
    expect((await conversationOf(v.conversationId)).needsHumanReason).toBe("CUSTOMER_REQUEST");
  });

  test("agent disabled → no run row and no reply; no model → SKIPPED not_configured", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await setAgentEnabled(b.owner, false);
    const model = fakeModel(() => answer("التبييض بـ 800"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBeNull();
    expect(await prisma.agentRun.count()).toBe(0);

    await setAgentEnabled(b.owner, true);
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: null })).toBe("SKIPPED");
    expect(await runOf(v.messageId)).toMatchObject({ skipReason: "not_configured" });
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
    expect(model.calls).toHaveLength(0);
  });

  test("the same trigger twice (also concurrently) → one run, one reply", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(() => answer("التبييض بـ 800", [b.whiteningId]));
    const input = { workspaceId: b.workspaceId, triggerMessageId: v.messageId };
    const outcomes = await Promise.all([runAgentTurn(input, { model }), runAgentTurn(input, { model })]);
    expect(outcomes.sort()).toEqual(["ANSWERED", null]);
    expect(await runAgentTurn(input, { model })).toBeNull();
    expect(await prisma.agentRun.count()).toBe(1);
    expect(await aiMessages(v.conversationId)).toHaveLength(1);
  });

  test("two quick customer messages → the first run is SKIPPED superseded, the second answers both", async () => {
    const b = await business();
    const v = await visitor(b.scope, "السلام عليكم");
    const second = await post(b.scope, v.token, "كم التبييض؟");
    const model = fakeModel(() => answer("وعليكم السلام، التبييض بـ 800", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("SKIPPED");
    expect(await runOf(v.messageId)).toMatchObject({ skipReason: "superseded" });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: second.id }, { model })).toBe("ANSWERED");
    expect(await aiMessages(v.conversationId)).toHaveLength(1);
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].filter((m) => m.role === "user").map((m) => m.content)).toEqual(["السلام عليكم", "كم التبييض؟"]);
  });

  test("the customer writes while the model is thinking → SKIPPED superseded, no reply", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(async () => {
      await post(b.scope, v.token, "وكم التنظيف؟");
      return answer("التبييض بـ 800", [b.whiteningId]);
    });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("SKIPPED");
    expect(await runOf(v.messageId)).toMatchObject({ skipReason: "superseded" });
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
  });

  test("staff reply while the model is thinking → SKIPPED staff_replied, no reply", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(async () => {
      await sendStaffMessage(b.staff, v.conversationId, { clientMessageId: randomUUID(), body: "أهلاً، التبييض بـ 800" });
      return answer("التبييض بـ 800", [b.whiteningId]);
    });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("SKIPPED");
    expect(await runOf(v.messageId)).toMatchObject({ skipReason: "staff_replied" });
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
  });

  test("the owner turns the agent off while the model is thinking → SKIPPED disabled", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(async () => {
      await setAgentEnabled(b.owner, false);
      return answer("التبييض بـ 800", [b.whiteningId]);
    });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("SKIPPED");
    expect(await runOf(v.messageId)).toMatchObject({ skipReason: "disabled" });
  });

  test("over the daily limit → SKIPPED daily_limit, one audit entry and a warning", async () => {
    const b = await business();
    await redis.set(`rl:agent:daily:${b.workspaceId}`, "500", "EX", 3600);
    const warn = vi.spyOn(logger, "warn");
    const model = fakeModel(() => answer("التبييض بـ 800", [b.whiteningId]));

    const v = await visitor(b.scope);
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("SKIPPED");
    const next = await post(b.scope, v.token, "؟");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model })).toBe("SKIPPED");

    expect(await runOf(next.id)).toMatchObject({ skipReason: "daily_limit" });
    expect(await prisma.auditLog.count({ where: { action: "agent.daily_limit_reached" } })).toBe(1);
    expect(warn).toHaveBeenCalled();
    expect(model.calls).toHaveLength(0);
  });

  test("skipped runs do not use up the daily quota", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: null });
    expect(await redis.get(`rl:agent:daily:${b.workspaceId}`)).toBeNull();
  });

  test("the prompt contains only this workspace's items", async () => {
    const a = await business("a");
    await business("b");
    const v = await visitor(a.scope);
    const model = fakeModel(() => answer("التبييض بـ 800", [a.whiteningId]));
    await runAgentTurn({ workspaceId: a.workspaceId, triggerMessageId: v.messageId }, { model });
    const system = model.calls[0][0].content;
    expect(system).toContain("تبييض a");
    expect(system).not.toContain("تبييض b");
  });

  test("a trigger from another workspace or a non-customer message → null, nothing written", async () => {
    const a = await business("a");
    const b = await business("b");
    const v = await visitor(a.scope);
    const model = fakeModel(() => answer("التبييض بـ 800"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBeNull();
    const staffMessage = await sendStaffMessage(a.staff, v.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    expect(await runAgentTurn({ workspaceId: a.workspaceId, triggerMessageId: staffMessage.id }, { model })).toBeNull();
    expect(await prisma.agentRun.count()).toBe(0);
  });

  test("runs, audit and logs carry no message or catalog text", async () => {
    const b = await business();
    const info = vi.spyOn(logger, "info");
    const v = await visitor(b.scope, "كم التبييض؟ رقمي 0551234567");
    await runAgentTurn(
      { workspaceId: b.workspaceId, triggerMessageId: v.messageId },
      { model: fakeModel(() => unknown("خلني أتأكد لك", "سؤال سري")) },
    );
    const runs = await prisma.agentRun.findMany();
    const audits = await prisma.auditLog.findMany({ where: { workspaceId: b.workspaceId } });
    const forbidden = ["كم التبييض", "خلني أتأكد", "سؤال سري", "تبييض a"];
    expectNoPii(runs.map((r) => ({ data: r })), forbidden);
    expectNoPii(audits.map((r) => ({ data: r.metadata })), forbidden);
    expectNoPii(info.mock.calls.map((call) => ({ data: call })), forbidden);
    expect(info).toHaveBeenCalled();
  });
});

/** Links a WhatsApp number to the business; `send` stores a customer's WhatsApp message (no turn is run). */
async function onWhatsApp(workspaceId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId } });
  const phoneNumberId = `pn-${workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: org.slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const scope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  const send = async (contentType: MessageContentType, text: string, timestamp = new Date()) => {
    const received = await receiveMessage(scope, {
      kind: "message",
      phoneNumberId,
      wamid: wamid(),
      timestamp,
      bsuid: null,
      phone: "966500000001",
      profileName: "سارة",
      contentType,
      text,
      media: null,
    });
    const row = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { conversationId: true } });
    clearAfter();
    return { messageId: received!.messageId, conversationId: row.conversationId };
  };
  /** A caption-less voice note whose media row already has this transcript state (as prepareMedia leaves it). */
  const voice = async (transcriptStatus: "DONE" | "FAILED" | "OFF", transcript: string | null = null) => {
    const m = await send("AUDIO", "");
    await prisma.messageMedia.create({
      data: { workspaceId, messageId: m.messageId, kind: "AUDIO", providerMediaId: `media-${m.messageId}`, status: "STORED", transcriptStatus, transcript },
    });
    return m;
  };
  return { send, voice };
}

describe("runAgentTurn on WhatsApp", () => {
  test("WhatsApp turn: AI reply stored PENDING and a drain is scheduled; Web Chat stays SENT", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.send("TEXT", "كم التبييض؟");
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model })).toBe("ANSWERED");
    expect((await aiMessages(m.conversationId)).map((r) => r.status)).toEqual(["PENDING"]);
    expect(pendingAfter()).toBe(1); // the drain; it sends nothing here (no WhatsApp client in tests)
    await flushAfter();
    expect((await aiMessages(m.conversationId)).map((r) => r.status)).toEqual(["PENDING"]);

    clearAfter();
    const v = await visitor(b.scope);
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model });
    expect((await aiMessages(v.conversationId)).map((r) => r.status)).toEqual(["SENT"]);
    expect(pendingAfter()).toBe(0);
  });

  test("voice note → askToWrite, no model call, outcome ASKED_TO_WRITE, no needsHuman", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.send("AUDIO", "");
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model })).toBe("ASKED_TO_WRITE");
    expect(model.calls).toHaveLength(0);
    const [reply] = await aiMessages(m.conversationId);
    expect(reply).toMatchObject({ body: fixedReply("ar", "askToWrite"), status: "PENDING", senderType: "AI" });
    expect(await runOf(m.messageId)).toMatchObject({ outcome: "ASKED_TO_WRITE", replyMessageId: reply.id });
    const c = await conversationOf(m.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([false, null, false]);
    expect(await redis.keys(`*agent:daily:${b.workspaceId}*`)).toEqual([]); // fixed replies do not use the daily quota
    expect(pendingAfter()).toBe(1);
  });

  test("second caption-less non-text in a row → nonTextHandoff, needsHuman NON_TEXT, paused, considerAlert alerts", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));
    const first = await wa.send("AUDIO", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: first.messageId }, { model })).toBe("ASKED_TO_WRITE");
    const second = await wa.send("IMAGE", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: second.messageId }, { model })).toBe("HANDOFF");

    expect(model.calls).toHaveLength(0);
    expect((await aiMessages(second.conversationId)).map((r) => r.body)).toEqual([fixedReply("ar", "askToWrite"), fixedReply("ar", "nonTextHandoff")]);
    const c = await conversationOf(second.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "NON_TEXT", true]);
    expect(await prisma.unansweredQuestion.count()).toBe(0);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: second.messageId })).toBe("sent");
  });

  test("text between two voice notes → second one is askToWrite again", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("أهلاً"));
    const turn = async (contentType: MessageContentType, text: string) => {
      const m = await wa.send(contentType, text);
      return runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model });
    };
    expect(await turn("AUDIO", "")).toBe("ASKED_TO_WRITE");
    expect(await turn("TEXT", "مرحبا")).toBe("ANSWERED");
    expect(await turn("AUDIO", "")).toBe("ASKED_TO_WRITE");
  });

  test("two photos sent together (the first superseded) → the second asks to write, no handoff", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));
    const first = await wa.send("IMAGE", "");
    const second = await wa.send("IMAGE", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: first.messageId }, { model })).toBe("SKIPPED");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: second.messageId }, { model })).toBe("ASKED_TO_WRITE");
    const c = await conversationOf(second.conversationId);
    expect([c.needsHuman, c.agentPaused]).toEqual([false, false]);
  });

  test("a wordless message that arrived while paused does not count: after resuming, the next one asks to write", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));
    const first = await wa.send("AUDIO", "");
    await prisma.conversation.update({ where: { id: first.conversationId }, data: { agentPaused: true } });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: first.messageId }, { model })).toBe("SKIPPED");
    await prisma.conversation.update({ where: { id: first.conversationId }, data: { agentPaused: false } });
    const second = await wa.send("AUDIO", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: second.messageId }, { model })).toBe("ASKED_TO_WRITE");
  });

  test("a WhatsApp message whose 24-hour window has already closed → SKIPPED window_closed, no model call, no reply", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.send("TEXT", "كم التبييض؟", new Date(Date.now() - 25 * 3600_000)); // Meta delivered it a day late
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model })).toBe("SKIPPED");
    expect(model.calls).toHaveLength(0);
    expect(await runOf(m.messageId)).toMatchObject({ outcome: "SKIPPED", skipReason: "window_closed" });
    expect(await aiMessages(m.conversationId)).toEqual([]);
    expect((await conversationOf(m.conversationId)).awaitingReply).toBe(true); // the alert after the turn tells the team
  });

  test("image with caption → model called; prompt shows the attachment marker and the caption", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.send("IMAGE", "هل هذي متوفرة؟");
    const model = fakeModel(() => answer("ممكن تكتب اسم المنتج؟"));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model })).toBe("ANSWERED");
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].at(-1)).toEqual({ role: "user", content: "[image attached — not visible to you] هل هذي متوفرة؟" });
  });

describe("runAgentTurn on voice notes (Part 3d)", () => {
  test("turn: voice note with transcript → model called, history body = transcript, ANSWERED reply stored", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.voice("DONE", "كم التبييض؟");
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model })).toBe("ANSWERED");
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0].at(-1)).toEqual({ role: "user", content: "[voice note — automatic transcript, may contain errors] كم التبييض؟" });
    expect((await aiMessages(m.conversationId)).map((r) => r.body)).toEqual(["التبييض بـ 800 ريال"]);
  });

  test("turn: a number only heard in the voice note must come back as a question", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const asked = await wa.voice("DONE", "رقمي 0501234567 أبي موعد");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: asked.messageId }, { model: fakeModel(() => answer("رقمك 0501234567، صح؟")) })).toBe("ANSWERED");

    const b2 = await business("z");
    const wa2 = await onWhatsApp(b2.workspaceId);
    const stated = await wa2.voice("DONE", "رقمي 0501234567 أبي موعد");
    expect(await runAgentTurn({ workspaceId: b2.workspaceId, triggerMessageId: stated.messageId }, { model: fakeModel(() => answer("تمام، بنتصل على 0501234567")) })).toBe("GUARD_BLOCKED");
  });

  test("turn: voice note with FAILED/OFF transcript → askToWrite (no model call); a second one → NON_TEXT handoff", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));
    const first = await wa.voice("FAILED");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: first.messageId }, { model })).toBe("ASKED_TO_WRITE");
    const second = await wa.voice("OFF");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: second.messageId }, { model })).toBe("HANDOFF");
    expect(model.calls).toHaveLength(0);
    expect((await conversationOf(first.conversationId)).needsHumanReason).toBe("NON_TEXT");
  });

  test("turn: an empty transcript counts as wordless", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.voice("DONE", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model: fakeModel(() => answer("x")) })).toBe("ASKED_TO_WRITE");
  });

  test("turn: transcribed voice note, then a wordless image → askToWrite (the voice note counted as words)", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));
    const askedBefore = await wa.send("AUDIO", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: askedBefore.messageId }, { model })).toBe("ASKED_TO_WRITE");
    const spoken = await wa.voice("DONE", "كم التبييض؟");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: spoken.messageId }, { model })).toBe("ANSWERED");
    const photo = await wa.send("IMAGE", "");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: photo.messageId }, { model })).toBe("ASKED_TO_WRITE");
  });

  test("turn: UNKNOWN on a voice note → unanswered question text = transcript when the model gives none", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.voice("DONE", "عندكم فلل للإيجار بالملقا؟");
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: m.messageId }, { model: fakeModel(() => answer("خلني أتأكد لك", [])) });
    expect(await prisma.unansweredQuestion.count()).toBe(0);

    const b2 = await business("q");
    const wa2 = await onWhatsApp(b2.workspaceId);
    const n = await wa2.voice("DONE", "عندكم فلل للإيجار بالملقا؟");
    await runAgentTurn({ workspaceId: b2.workspaceId, triggerMessageId: n.messageId }, { model: fakeModel(() => ({ outcome: "UNKNOWN", reply: "خلني أتأكد لك", sourceIds: [], question: null, handoffReason: null })) });
    expect((await prisma.unansweredQuestion.findFirstOrThrow({ where: { workspaceId: b2.workspaceId } })).question).toBe("عندكم فلل للإيجار بالملقا؟");
  });
});
});

