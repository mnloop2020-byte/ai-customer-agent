import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { closedText, type ClosedKind, type ClosedTextInput } from "@/modules/agent/closed";
import { composeReply, type AgentContext } from "@/modules/agent/compose";
import { EMPTY_HOURS, type Schedule } from "@/modules/agent/hours";
import { fixedReply } from "@/modules/agent/replies";
import { saveAgentProfile, setAgentEnabled } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { resumeAgent, sendStaffMessage } from "@/modules/messaging/staff";
import { markWatched } from "@/modules/notifications/watch";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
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
async function business(prefix = "a", template: "GENERAL" | "CLINIC" | "REAL_ESTATE" = "GENERAL") {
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

describe("after a hand-off the agent keeps answering what it knows", () => {
  type Reply = Parameters<typeof fakeModel>[0];
  const PARKING = unknown("سأتأكد من الفريق", "هل يوجد مواقف؟");
  const PERSON = handoff("سيكمل معك أحد من الفريق", "CUSTOMER_REQUEST");
  const failed: Reply = () => {
    throw new Error("provider down");
  };

  /** A conversation whose first message was handed off with `first`; `say` runs one more customer message. */
  async function handedOff(first: object, template: "GENERAL" | "CLINIC" = "GENERAL") {
    const b = await business("a", template);
    const v = await visitor(b.scope, "الرسالة الأولى");
    const run = async (messageId: string, respond: Reply) => {
      const model = fakeModel(respond);
      const outcome = await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: messageId }, { model });
      return { messageId, outcome, model, texts: (await aiMessages(v.conversationId)).map((m) => m.body), c: await conversationOf(v.conversationId) };
    };
    await run(v.messageId, () => first);
    const say = async (respond: Reply) => run((await post(b.scope, v.token, "رسالة أخرى")).id, respond);
    return { b, v, say };
  }

  test("a question it knows is answered; the conversation still needs a person", async () => {
    const { say } = await handedOff(PARKING);
    const r = await say(() => answer("التبييض بـ 800 ريال"));
    expect(r.outcome).toBe("ANSWERED");
    expect(r.texts).toEqual(["سأتأكد من الفريق", "التبييض بـ 800 ريال"]);
    expect([r.c.needsHuman, r.c.needsHumanReason, r.c.agentPaused, r.c.awaitingReply]).toEqual([true, "AGENT_UNKNOWN", false, false]);
  });

  test.each<[string, Reply, string, number]>([
    ["UNKNOWN", () => unknown("سأتأكد أيضاً", "هل يوجد واي فاي؟"), "UNKNOWN", 2],
    ["GUARD_BLOCKED", () => answer("بـ 999 ريال"), "GUARD_BLOCKED", 2],
    ["FAILED", failed, "FAILED", 1],
  ])("a second question it cannot answer (%s): no second promise, saved for the team", async (_, respond, outcome, questions) => {
    const { say } = await handedOff(PARKING);
    const r = await say(respond);
    expect(r.outcome).toBe(outcome);
    expect(r.texts).toEqual(["سأتأكد من الفريق"]);
    expect(await runOf(r.messageId)).toMatchObject({ outcome, replyMessageId: null });
    expect([r.c.needsHuman, r.c.needsHumanReason, r.c.awaitingReply]).toEqual([true, "AGENT_UNKNOWN", true]);
    expect(await prisma.unansweredQuestion.count({ where: { status: "OPEN" } })).toBe(questions);
  });

  test("asking for a person after an unknown question gets a reply and a new alert", async () => {
    const { b, v, say } = await handedOff(PARKING);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId })).toBe("sent");
    const r = await say(() => PERSON);
    expect(r.texts.at(-1)).toBe("سيكمل معك أحد من الفريق");
    expect([r.c.needsHumanReason, r.c.agentPaused, r.c.alertPendingSince]).toEqual(["CUSTOMER_REQUEST", false, null]);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: r.messageId })).toBe("sent");
  });

  test("a lesser reason never replaces a more serious one, and the summary stays", async () => {
    const { say } = await handedOff({ ...PERSON, summary: "يريد التحدث مع موظف." });
    const r = await say(() => PARKING);
    expect(r.texts).toHaveLength(1);
    expect([r.c.needsHumanReason, r.c.handoffSummary]).toEqual(["CUSTOMER_REQUEST", "يريد التحدث مع موظف."]);
  });

  test("asking for a person again: silent, and the team gets the newer summary", async () => {
    const { say } = await handedOff({ ...PERSON, summary: "يريد موظفاً." });
    const r = await say(() => ({ ...PERSON, summary: "يريد موظفاً بخصوص الفاتورة." }));
    expect(r.texts).toHaveLength(1);
    expect(r.c.handoffSummary).toBe("يريد موظفاً بخصوص الفاتورة.");
  });

  test("a medical question in a flagged conversation: the emergency line is sent and the agent stops", async () => {
    const { say } = await handedOff(PERSON, "CLINIC");
    const r = await say(() => handoff("سيساعدك الفريق", "MEDICAL"));
    expect(r.texts.at(-1)).toContain("توجّه إلى أقرب طوارئ فوراً");
    expect([r.c.needsHumanReason, r.c.agentPaused]).toEqual(["MEDICAL", true]);
  });

  test.each(["MEDICAL", "COMPLAINT"] as const)("after %s the agent stays silent", async (reason) => {
    const { say } = await handedOff(handoff("سيساعدك الفريق", reason), "CLINIC");
    const r = await say(() => answer("x"));
    expect(r.outcome).toBe("SKIPPED");
    expect(await runOf(r.messageId)).toMatchObject({ skipReason: "paused" });
    expect(r.model.calls).toHaveLength(0);
  });

  test("the model is told that the team already knows, only once the conversation is flagged", async () => {
    const { say } = await handedOff(PARKING);
    const r = await say(() => answer("أهلاً"));
    expect(r.model.calls[0][0].content).toContain("The team already knows");
  });

  test("two wordless messages hand off, then a written one is answered", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const run = async (type: MessageContentType, text: string) =>
      runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: (await wa.send(type, text)).messageId }, { model: fakeModel(() => answer("أهلاً")) });
    expect(await run("AUDIO", "")).toBe("ASKED_TO_WRITE");
    expect(await run("AUDIO", "")).toBe("HANDOFF");
    expect(await run("TEXT", "كم التبييض؟")).toBe("ANSWERED");
  });
});

describe("the agent returns after a staff reply", () => {
  const HOUR = 3600_000;
  const hoursLater = (hours: number) => () => new Date(Date.now() + hours * HOUR + 1000);

  /** A conversation staff replied in just now, then a new customer message. */
  async function staffRepliedThenCustomer() {
    const b = await business();
    const v = await visitor(b.scope, "مرحبا");
    await sendStaffMessage(b.staff, v.conversationId, { clientMessageId: randomUUID(), body: "أهلاً، معك أحمد" });
    const next = await post(b.scope, v.token, "كم التبييض؟");
    return { b, v, next };
  }

  test("23 hours after the last staff message: still paused", async () => {
    const { b, v, next } = await staffRepliedThenCustomer();
    const model = fakeModel(() => answer("x"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model, now: hoursLater(23) })).toBe("SKIPPED");
    expect(await runOf(next.id)).toMatchObject({ skipReason: "paused" });
    expect(model.calls).toHaveLength(0);
    expect((await conversationOf(v.conversationId)).agentPaused).toBe(true);
  });

  test("24 hours after it: the agent answers and is no longer paused", async () => {
    const { b, v, next } = await staffRepliedThenCustomer();
    const model = fakeModel(() => answer("التبييض بـ 800 ريال"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model, now: hoursLater(24) })).toBe("ANSWERED");
    expect((await conversationOf(v.conversationId)).agentPaused).toBe(false);
  });

  test("the time counts from the last staff message, not the first", async () => {
    const { b, v, next } = await staffRepliedThenCustomer();
    const first = await prisma.message.findFirstOrThrow({ where: { conversationId: v.conversationId, senderType: "USER" } });
    await prisma.message.update({ where: { id: first.id }, data: { createdAt: new Date(Date.now() - 48 * HOUR) } });
    await sendStaffMessage(b.staff, v.conversationId, { clientMessageId: randomUUID(), body: "كيف أخدمك؟" });
    const last = await post(b.scope, v.token, "كم التبييض؟");
    expect(next.id).not.toBe(last.id);
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: last.id }, { model: fakeModel(() => answer("x")) })).toBe("SKIPPED");
  });

  test("a pause that waits for staff (medical, undelivered reply) never ends by itself", async () => {
    const { b, v, next } = await staffRepliedThenCustomer();
    for (const needsHumanReason of ["MEDICAL", "AGENT_ERROR"] as const) {
      await prisma.conversation.update({ where: { id: v.conversationId }, data: { agentPaused: true, needsHuman: true, needsHumanReason } });
      await prisma.agentRun.deleteMany({});
      expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model: fakeModel(() => answer("x")), now: hoursLater(48) })).toBe("SKIPPED");
    }
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
  });
});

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

  test("UNKNOWN → honest reply, needsHuman AGENT_UNKNOWN, one OPEN question", async () => {
    const b = await business();
    const v = await visitor(b.scope, "هل عندكم مواقف؟");
    const model = fakeModel(() => unknown("خلني أتأكد لك من الفريق", "هل يوجد مواقف سيارات؟"));

    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("UNKNOWN");
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual(["خلني أتأكد لك من الفريق"]);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_UNKNOWN", false]);
    const questions = await prisma.unansweredQuestion.findMany();
    expect(questions).toEqual([
      expect.objectContaining({ conversationId: v.conversationId, messageId: v.messageId, question: "هل يوجد مواقف سيارات؟", status: "OPEN" }),
    ]);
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
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_UNKNOWN", false]);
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
      expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "AGENT_ERROR", false]);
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

  test("second caption-less non-text in a row → nonTextHandoff, needsHuman NON_TEXT, considerAlert alerts", async () => {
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
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "NON_TEXT", false]);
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


// ---------- Part 4c: out of hours ----------

describe("runAgentTurn out of hours (Part 4c)", () => {
  // Riyadh (UTC+3). 2026-12-16 is a Wednesday. Open sun–thu 09:00–19:00; Friday and Saturday closed.
  const at = (local: string) => new Date(`${local}:00+03:00`);
  const DAY = { open: "09:00", close: "19:00" };
  const WEEK = { ...EMPTY_HOURS, sun: [DAY], mon: [DAY], tue: [DAY], wed: [DAY], thu: [DAY] };
  const SCHEDULE: Schedule = { openingHours: WEEK, alwaysOpen: false, closures: [], timeZone: "Asia/Riyadh" };
  const WED_NIGHT = at("2026-12-16T23:00"); // next opening Thursday 09:00 («غداً»)
  const THU_09 = at("2026-12-17T09:00");
  const EMERGENCY = "إذا كانت حالة طارئة، فتوجّه إلى أقرب طوارئ فوراً.";

  async function withHours(prefix = "a", template: "GENERAL" | "CLINIC" = "GENERAL") {
    const b = await business(prefix, template);
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: WEEK, alwaysOpen: false });
    return b;
  }

  const closed = (kind: ClosedKind, over: Partial<ClosedTextInput> = {}) =>
    closedText({ kind, schedule: SCHEDULE, now: WED_NIGHT, locale: "ar", clinic: false, windowEndsAt: null, noticeActive: false, ...over })!.text;

  const turn = (workspaceId: string, triggerMessageId: string, now: Date, model: ReturnType<typeof fakeModel>) =>
    runAgentTurn({ workspaceId, triggerMessageId }, { model, now: () => now });

  /**
   * A WhatsApp message received at `when`. These tests run "in the future" (mid-December): receiving does not
   * move lastInboundAt past the real clock, so it is set here to the message's own time.
   */
  const waAt = async (wa: Awaited<ReturnType<typeof onWhatsApp>>, contentType: MessageContentType, text: string, when: Date) => {
    const m = await wa.send(contentType, text, when);
    await prisma.conversation.update({ where: { id: m.conversationId }, data: { lastInboundAt: when } });
    return m;
  };

  const failing = () =>
    fakeModel(() => {
      throw new Error("provider down");
    });

  const ROWS: Array<{
    name: string;
    model: () => ReturnType<typeof fakeModel>;
    outcome: string;
    kind: ClosedKind;
    reason: string;
    paused: boolean;
    question: boolean;
  }> = [
    { name: "HANDOFF / CUSTOMER_REQUEST", model: () => fakeModel(() => handoff("بيكلمك أحد الحين", "CUSTOMER_REQUEST")), outcome: "HANDOFF", kind: "handoff", reason: "CUSTOMER_REQUEST", paused: false, question: false },
    { name: "HANDOFF / MEDICAL", model: () => fakeModel(() => handoff("بيساعدك أحد", "MEDICAL")), outcome: "HANDOFF", kind: "medical", reason: "MEDICAL", paused: true, question: false },
    { name: "HANDOFF / COMPLAINT", model: () => fakeModel(() => handoff("نعتذر", "COMPLAINT")), outcome: "HANDOFF", kind: "complaint", reason: "COMPLAINT", paused: true, question: false },
    { name: "UNKNOWN", model: () => fakeModel(() => unknown("خلني أتأكد", "هل عندكم مواقف؟")), outcome: "UNKNOWN", kind: "unknown", reason: "AGENT_UNKNOWN", paused: false, question: true },
    { name: "GUARD_BLOCKED", model: () => fakeModel(() => answer("التبييض بـ 999 ريال")), outcome: "GUARD_BLOCKED", kind: "unknown", reason: "AGENT_UNKNOWN", paused: false, question: true },
    { name: "FAILED", model: failing, outcome: "FAILED", kind: "unknown", reason: "AGENT_ERROR", paused: false, question: false },
  ];

  for (const row of ROWS) {
    test(`closed, ${row.name}: fixed text with the next opening, flags (Web Chat and WhatsApp)`, async () => {
      const b = await withHours();
      const v = await visitor(b.scope);
      const wa = await onWhatsApp(b.workspaceId);
      const w = await waAt(wa, "TEXT", "كم التبييض؟", WED_NIGHT);

      for (const [m, status] of [[v, "SENT"], [w, "PENDING"]] as const) {
        expect(await turn(b.workspaceId, m.messageId, WED_NIGHT, row.model())).toBe(row.outcome);
        const [reply] = await aiMessages(m.conversationId);
        expect(reply).toMatchObject({ body: closed(row.kind), status });
        const c = await conversationOf(m.conversationId);
        expect([c.needsHuman, c.needsHumanReason, c.agentPaused, c.needsHumanWhileClosed]).toEqual([true, row.reason, row.paused, true]);
        expect(c.closedNoticeUntil).toEqual(THU_09);
        expect(await prisma.unansweredQuestion.count({ where: { conversationId: m.conversationId } })).toBe(row.question ? 1 : 0);
      }
      expect(closed(row.kind)).toContain("غداً الساعة 9:00 صباحاً");
    });
  }

  test("closed, ANSWERED: the model's reply is sent unchanged, no flags", async () => {
    const b = await withHours();
    const v = await visitor(b.scope);
    expect(await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId])))).toBe("ANSWERED");
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual(["التبييض بـ 800 ريال"]);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanWhileClosed, c.closedNoticeUntil]).toEqual([false, false, null]);
  });

  test("closed, wordless: first → askToWrite unchanged; second → closed handoff text, NON_TEXT", async () => {
    const b = await withHours();
    const wa = await onWhatsApp(b.workspaceId);
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));
    const first = await waAt(wa, "AUDIO", "", WED_NIGHT);
    expect(await turn(b.workspaceId, first.messageId, WED_NIGHT, model)).toBe("ASKED_TO_WRITE");
    const second = await waAt(wa, "IMAGE", "", WED_NIGHT);
    expect(await turn(b.workspaceId, second.messageId, WED_NIGHT, model)).toBe("HANDOFF");
    expect((await aiMessages(second.conversationId)).map((m) => m.body)).toEqual([fixedReply("ar", "askToWrite"), closed("handoff")]);
    const c = await conversationOf(second.conversationId);
    expect([c.needsHumanReason, c.agentPaused, c.needsHumanWhileClosed]).toEqual(["NON_TEXT", false, true]);
  });

  test("night UNKNOWN keeps the agent answering, also once the business is open", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "عندكم مواقف؟");
    expect(await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => unknown("خلني أتأكد", "مواقف؟")))).toBe("UNKNOWN");
    const known = await post(b.scope, v.token, "كم التبييض؟");
    expect(await turn(b.workspaceId, known.id, at("2026-12-16T23:05"), fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId])))).toBe("ANSWERED");

    const morning = await post(b.scope, v.token, "صباح الخير");
    expect(await turn(b.workspaceId, morning.id, at("2026-12-17T09:05"), fakeModel(() => answer("أهلاً")))).toBe("ANSWERED");
    expect((await conversationOf(v.conversationId)).needsHuman).toBe(true);
  });

  test("two UNKNOWN the same night → the second gets the short 'again' text", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "عندكم مواقف؟");
    const model = fakeModel(() => unknown("خلني أتأكد", "سؤال"));
    await turn(b.workspaceId, v.messageId, WED_NIGHT, model);
    const again = await post(b.scope, v.token, "وعندكم واي فاي؟");
    await turn(b.workspaceId, again.id, at("2026-12-16T23:30"), model);
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([closed("unknown"), "سجّلت هذا السؤال للفريق أيضاً."]);
    expect(await prisma.unansweredQuestion.count()).toBe(2);
  });

  test("asking for a person twice the same night → one closed text; the agent still answers what it knows", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "ابغى أكلم موظف");
    const person = fakeModel(() => handoff("بيكلمك أحد", "CUSTOMER_REQUEST"));
    await turn(b.workspaceId, v.messageId, WED_NIGHT, person);
    const again = await post(b.scope, v.token, "وين الموظف؟");
    expect(await turn(b.workspaceId, again.id, at("2026-12-16T23:05"), person)).toBe("HANDOFF");
    const known = await post(b.scope, v.token, "كم التبييض؟");
    await turn(b.workspaceId, known.id, at("2026-12-16T23:10"), fakeModel(() => answer("التبييض بـ 800 ريال")));
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([closed("handoff"), "التبييض بـ 800 ريال"]);
  });

  test("a daytime request asked again at night → the night text with the next opening, once", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "ابغى موظف");
    const person = fakeModel(() => handoff("بيكلمك أحد", "CUSTOMER_REQUEST"));
    await turn(b.workspaceId, v.messageId, at("2026-12-16T10:00"), person);
    for (const minute of ["00", "05"]) {
      const m = await post(b.scope, v.token, "ما أحد رد علي");
      await turn(b.workspaceId, m.id, at(`2026-12-16T23:${minute}`), person);
    }
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual(["بيكلمك أحد", closed("handoff")]);
    expect((await conversationOf(v.conversationId)).needsHumanWhileClosed).toBe(false); // it arrived during the day
  });

  test("two messages a second apart at night → one closed text", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "ابغى أكلم موظف");
    const second = await post(b.scope, v.token, "ضروري");
    const model = fakeModel(() => handoff("بيكلمك أحد", "CUSTOMER_REQUEST"));
    expect(await turn(b.workspaceId, v.messageId, WED_NIGHT, model)).toBe("SKIPPED");
    expect(await turn(b.workspaceId, second.id, new Date(WED_NIGHT.getTime() + 1000), model)).toBe("HANDOFF");
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([closed("handoff")]);
  });

  test("WhatsApp Thursday 22:00: the window closes before Sunday → 'expired' texts; Web Chat at the same time → normal", async () => {
    const b = await withHours();
    const THU_NIGHT = at("2026-12-17T22:00");
    const wa = await onWhatsApp(b.workspaceId);
    const w = await waAt(wa, "TEXT", "ابغى أكلم موظف", THU_NIGHT);
    const v = await visitor(b.scope, "ابغى أكلم موظف");
    const model = fakeModel(() => handoff("بيكلمك أحد", "CUSTOMER_REQUEST"));
    await turn(b.workspaceId, w.messageId, THU_NIGHT, model);
    await turn(b.workspaceId, v.messageId, THU_NIGHT, model);
    const expired = "انتهى دوامنا الآن. من فضلك راسلنا يوم الأحد الساعة 9:00 صباحاً وسيخدمك الفريق.";
    expect((await aiMessages(w.conversationId)).map((m) => m.body)).toEqual([expired]);
    expect((await aiMessages(v.conversationId))[0].body).toContain("وسيرد عليك أحد أعضاء الفريق يوم الأحد الساعة 9:00 صباحاً.");
  });

  test("a more serious reason at night clears the pending alert: a second alert says COMPLAINT", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "عندكم مواقف؟");
    await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => unknown("خلني أتأكد", "مواقف؟")));
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: v.messageId })).toBe("sent");
    expect((await conversationOf(v.conversationId)).alertPendingSince).not.toBeNull();

    const complaint = await post(b.scope, v.token, "خدمتكم سيئة جداً");
    await turn(b.workspaceId, complaint.id, at("2026-12-16T23:10"), fakeModel(() => handoff("نعتذر", "COMPLAINT")));
    const c = await conversationOf(v.conversationId);
    expect([c.needsHumanReason, c.agentPaused, c.alertPendingSince]).toEqual(["COMPLAINT", true, null]);
    clearMemoryOutbox();
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: complaint.id })).toBe("sent");
    expect(getMemoryOutbox().some((m) => m.text.includes("شكوى من العميل"))).toBe(true);
  });

  test("30-minute margin: 18:40 HANDOFF → closed text; 10:00 HANDOFF → the model's text", async () => {
    const b = await withHours();
    const model = fakeModel(() => handoff("بيكلمك أحد من الفريق الحين", "CUSTOMER_REQUEST"));
    const late = await visitor(b.scope, "ابغى موظف");
    await turn(b.workspaceId, late.messageId, at("2026-12-16T18:40"), model);
    expect((await aiMessages(late.conversationId))[0].body).toBe(closed("handoff", { now: at("2026-12-16T18:40") }));
    expect((await aiMessages(late.conversationId))[0].body).toContain("غداً الساعة 9:00 صباحاً");

    const day = await visitor(b.scope, "ابغى موظف");
    await turn(b.workspaceId, day.messageId, at("2026-12-16T10:00"), model);
    expect((await aiMessages(day.conversationId))[0].body).toBe("بيكلمك أحد من الفريق الحين");
    const c = await conversationOf(day.conversationId);
    expect([c.needsHuman, c.needsHumanWhileClosed, c.closedNoticeUntil]).toEqual([true, false, null]);
  });

  test("open, MEDICAL (clinic) → the model's reply plus the emergency line; COMPLAINT → paused", async () => {
    const b = await withHours("a", "CLINIC");
    const v = await visitor(b.scope, "عندي ألم في السن");
    await turn(b.workspaceId, v.messageId, at("2026-12-16T10:00"), fakeModel(() => handoff("بيساعدك أحد من الفريق", "MEDICAL")));
    expect((await aiMessages(v.conversationId))[0].body).toBe(`بيساعدك أحد من الفريق\n\n${EMERGENCY}`);

    const c2 = await visitor(b.scope, "تأخرتوا علي");
    await turn(b.workspaceId, c2.messageId, at("2026-12-16T10:00"), fakeModel(() => handoff("نعتذر لك", "COMPLAINT")));
    const c = await conversationOf(c2.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, "COMPLAINT", true]);
    expect((await aiMessages(c2.conversationId))[0].body).toBe("نعتذر لك"); // inside hours: the model's text
  });

  test("clinic, closed: every closed text ends with the emergency line", async () => {
    const b = await withHours("a", "CLINIC");
    const v = await visitor(b.scope, "عندكم مواقف؟");
    await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => unknown("خلني أتأكد", "مواقف؟")));
    expect((await aiMessages(v.conversationId))[0].body).toBe(closed("unknown", { clinic: true }));
    expect((await aiMessages(v.conversationId))[0].body.endsWith(EMERGENCY)).toBe(true);
  });

  test("English customer in an Arabic workspace → English closed text; English fixed texts inside hours too", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "I want to talk to someone");
    await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => handoff("Someone will help", "CUSTOMER_REQUEST")));
    expect((await aiMessages(v.conversationId))[0].body).toBe(closed("handoff", { locale: "en" }));

    const day = await visitor(b.scope, "How much is whitening?");
    await turn(b.workspaceId, day.messageId, at("2026-12-16T10:00"), failing());
    expect((await aiMessages(day.conversationId))[0].body).toBe(fixedReply("en", "failed"));

    const wa = await onWhatsApp(b.workspaceId);
    await waAt(wa, "TEXT", "hello", at("2026-12-16T10:00"));
    const voice = await waAt(wa, "AUDIO", "", at("2026-12-16T10:01"));
    await turn(b.workspaceId, voice.messageId, at("2026-12-16T10:01"), fakeModel(() => answer("x")));
    // A wordless message has no words: the workspace default language.
    expect((await aiMessages(voice.conversationId)).at(-1)?.body).toBe(fixedReply("ar", "askToWrite"));
  });

  // ----- the closed acknowledgement (Task 7) -----

  const staffReply = (b: { staff: Headers }, conversationId: string, when: Date) =>
    sendStaffMessage(b.staff, conversationId, { clientMessageId: randomUUID(), body: "أهلاً، معك أحمد" }, { now: () => when });

  test("paused (staff replied at noon): one closedAck at night, still awaiting a reply, alert sent; a second message gets nothing", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "مرحبا");
    await staffReply(b, v.conversationId, at("2026-12-16T12:00"));
    const night = await post(b.scope, v.token, "متى تفتحون بكرة؟");
    const model = fakeModel(() => answer("لا يجب أن يُستدعى"));

    expect(await turn(b.workspaceId, night.id, WED_NIGHT, model)).toBe("CLOSED_ACK");
    expect(model.calls).toHaveLength(0);
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([closed("ack")]);
    expect(await runOf(night.id)).toMatchObject({ outcome: "CLOSED_ACK", replyMessageId: (await aiMessages(v.conversationId))[0].id });
    let c = await conversationOf(v.conversationId);
    expect([c.awaitingReply, c.agentPaused, c.needsHuman, c.closedNoticeUntil]).toEqual([true, true, false, THU_09]);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: night.id })).toBe("sent");

    const again = await post(b.scope, v.token, "؟");
    expect(await turn(b.workspaceId, again.id, at("2026-12-16T23:10"), model)).toBe("SKIPPED");
    expect(await runOf(again.id)).toMatchObject({ skipReason: "paused" });
    expect(await aiMessages(v.conversationId)).toHaveLength(1);
    c = await conversationOf(v.conversationId);
    expect(c.awaitingReply).toBe(true);
  });

  test("a daytime complaint still pending: the night message gets closedAck; the agent stays paused", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "خدمتكم سيئة");
    await turn(b.workspaceId, v.messageId, at("2026-12-16T10:00"), fakeModel(() => handoff("بيكلمك أحد", "COMPLAINT")));
    const night = await post(b.scope, v.token, "ما أحد رد علي");
    expect(await turn(b.workspaceId, night.id, WED_NIGHT, fakeModel(() => answer("x")))).toBe("CLOSED_ACK");
    const c = await conversationOf(v.conversationId);
    expect([c.agentPaused, c.needsHuman, c.needsHumanReason, c.needsHumanWhileClosed, c.awaitingReply]).toEqual([true, true, "COMPLAINT", false, true]);
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual(["بيكلمك أحد", closed("ack")]);
  });

  test("daily limit reached at night → closedAck with no model call", async () => {
    const b = await withHours();
    await redis.set(`rl:agent:daily:${b.workspaceId}`, "500", "EX", 3600);
    const v = await visitor(b.scope);
    const model = fakeModel(() => answer("x"));
    expect(await turn(b.workspaceId, v.messageId, WED_NIGHT, model)).toBe("CLOSED_ACK");
    expect(model.calls).toHaveLength(0);
    expect((await aiMessages(v.conversationId)).map((m) => m.body)).toEqual([closed("ack")]);
  });

  test("staff talking at 23:00: the customer's 23:05 message gets no closedAck", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "مرحبا");
    await staffReply(b, v.conversationId, WED_NIGHT);
    expect((await conversationOf(v.conversationId)).closedNoticeUntil).toEqual(THU_09);
    const reply = await post(b.scope, v.token, "تمام، شكراً");
    expect(await turn(b.workspaceId, reply.id, at("2026-12-16T23:05"), fakeModel(() => answer("x")))).toBe("SKIPPED");
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
  });

  test("someone is watching the conversation → no closedAck", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "مرحبا");
    await staffReply(b, v.conversationId, at("2026-12-16T12:00"));
    const night = await post(b.scope, v.token, "موجودين؟");
    await markWatched(b.workspaceId, v.conversationId);
    expect(await turn(b.workspaceId, night.id, WED_NIGHT, fakeModel(() => answer("x")))).toBe("SKIPPED");
    expect(await aiMessages(v.conversationId)).toHaveLength(0);
  });

  test("agent off, or the WhatsApp window already closed → nothing is sent", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "مرحبا");
    await staffReply(b, v.conversationId, at("2026-12-16T12:00"));
    const night = await post(b.scope, v.token, "موجودين؟");
    await setAgentEnabled(b.owner, false);
    expect(await turn(b.workspaceId, night.id, WED_NIGHT, fakeModel(() => answer("x")))).toBeNull();
    expect(await aiMessages(v.conversationId)).toHaveLength(0);

    await setAgentEnabled(b.owner, true);
    const wa = await onWhatsApp(b.workspaceId);
    const m = await waAt(wa, "TEXT", "مرحبا", WED_NIGHT);
    await prisma.conversation.update({
      where: { id: m.conversationId },
      data: { agentPaused: true, lastInboundAt: new Date(WED_NIGHT.getTime() - 25 * 3600_000) },
    });
    expect(await turn(b.workspaceId, m.messageId, WED_NIGHT, fakeModel(() => answer("x")))).toBe("SKIPPED");
    expect(await aiMessages(m.conversationId)).toHaveLength(0);
  });

  test("WhatsApp closedAck is stored PENDING; expiring window → the 'expired' acknowledgement", async () => {
    const b = await withHours();
    const wa = await onWhatsApp(b.workspaceId);
    const THU_NIGHT = at("2026-12-17T22:00");
    const m = await waAt(wa, "TEXT", "مرحبا", THU_NIGHT);
    await prisma.conversation.update({ where: { id: m.conversationId }, data: { agentPaused: true } });
    expect(await turn(b.workspaceId, m.messageId, THU_NIGHT, fakeModel(() => answer("x")))).toBe("CLOSED_ACK");
    const [ack] = await aiMessages(m.conversationId);
    expect(ack).toMatchObject({
      status: "PENDING",
      body: "وصلت رسالتك. انتهى دوامنا الآن، من فضلك راسلنا يوم الأحد الساعة 9:00 صباحاً وسيخدمك الفريق.",
    });
  });

  test("a staff reply and resuming the agent clear «arrived after hours»", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "ابغى موظف");
    await turn(b.workspaceId, v.messageId, WED_NIGHT, fakeModel(() => handoff("x", "CUSTOMER_REQUEST")));
    expect((await conversationOf(v.conversationId)).needsHumanWhileClosed).toBe(true);
    await staffReply(b, v.conversationId, at("2026-12-17T09:30"));
    expect((await conversationOf(v.conversationId)).needsHumanWhileClosed).toBe(false);
    expect((await conversationOf(v.conversationId)).closedNoticeUntil).toEqual(THU_09); // open: not moved

    const w = await visitor(b.scope, "ابغى موظف");
    await turn(b.workspaceId, w.messageId, WED_NIGHT, fakeModel(() => handoff("x", "CUSTOMER_REQUEST")));
    await resumeAgent(b.owner, w.conversationId);
    expect((await conversationOf(w.conversationId)).needsHumanWhileClosed).toBe(false);
  });

  test("staff reply at night, then resume: the next unknown question still says when the team replies", async () => {
    const b = await withHours();
    const v = await visitor(b.scope, "مرحبا");
    await staffReply(b, v.conversationId, WED_NIGHT);
    expect((await conversationOf(v.conversationId)).closedNoticeUntil).toEqual(THU_09);
    await resumeAgent(b.owner, v.conversationId);

    const m = await post(b.scope, v.token, "هل يوجد مواقف؟");
    expect(await turn(b.workspaceId, m.id, WED_NIGHT, fakeModel(() => unknown("خلني أتأكد", "هل يوجد مواقف؟")))).toBe("UNKNOWN");
    expect((await aiMessages(v.conversationId)).map((x) => x.body)).toEqual([closed("unknown")]);
  });
});

describe("composeReply extras (agent writes to the CRM)", () => {
  const ALWAYS_OPEN: Schedule = { openingHours: EMPTY_HOURS, alwaysOpen: true, closures: [], timeZone: "Asia/Riyadh" };
  const context = (template: "GENERAL" | "CLINIC" | "REAL_ESTATE"): AgentContext => ({
    workspace: { name: "منشأة", template, timeZone: "Asia/Riyadh", defaultLocale: "ar" },
    businessDescription: "",
    openingHours: EMPTY_HOURS,
    schedule: ALWAYS_OPEN,
    items: [],
  });
  const withExtras = {
    ...answer("أبشر"),
    facts: { propertyType: "villa", dealType: "lease", area: null, budget: 60000, timeline: null },
    summary: "  يبحث عن فيلا  ",
  };

  test("an invalid facts.dealType is dropped by name; the valid extras are kept; the run is ANSWERED", async () => {
    const history = [{ role: "customer" as const, body: "أبغى فيلا بميزانية 60000" }];
    const result = await composeReply(context("REAL_ESTATE"), history, fakeModel(() => withExtras), new Date());
    expect(result.outcome).toBe("ANSWERED");
    expect(result.extras).toEqual({ facts: { propertyType: "villa", budget: 60000 }, summary: "يبحث عن فيلا" });
    expect(result.droppedExtras).toEqual(["facts.dealType"]);

    const b = await business("re", "REAL_ESTATE");
    const v = await visitor(b.scope, "أبغى فيلا بميزانية 60000");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: fakeModel(() => withExtras) })).toBe("ANSWERED");
  });

  test("GUARD_BLOCKED keeps only the facts (no summary or draft); FAILED has no extras (owner acceptance A-5)", async () => {
    const history = [{ role: "customer" as const, body: "كم السعر؟" }];
    const blocked = await composeReply(context("REAL_ESTATE"), history, fakeModel(() => ({ ...withExtras, reply: "السعر 999" })), new Date());
    expect([blocked.outcome, blocked.extras, blocked.droppedExtras]).toEqual(["GUARD_BLOCKED", { facts: { propertyType: "villa", budget: 60000 } }, ["facts.dealType"]]);
    const failed = await composeReply(context("CLINIC"), history, fakeModel(() => { throw new Error("down"); }), new Date());
    expect([failed.outcome, failed.extras, failed.droppedExtras]).toEqual(["FAILED", {}, []]);
  });
});
