import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import { tryAgent } from "@/modules/agent/playground";
import { saveAgentProfile } from "@/modules/agent/settings";
import { fixedReply } from "@/modules/agent/replies";
import { runAgentTurn } from "@/modules/agent/turn";
import { answerUnanswered, countOpenUnanswered, dismissUnanswered, listOpenUnanswered } from "@/modules/agent/unanswered";
import { listContacts } from "@/modules/crm/contacts";
import { markConversationRead } from "@/modules/inbox/read-state";
import { getContactConversation, resumeAgent, sendStaffMessage, staffMessagesAfter } from "@/modules/messaging/staff";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, visitorMessages, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel, handoff, unknown } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";

const originalKey = env.OPENROUTER_API_KEY;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key";
});

afterEach(() => {
  env.OPENROUTER_API_KEY = originalKey;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await redis.quit();
});

/** A workspace with Web Chat on, a "تبييض 800" service, an owner and a staff member. The agent is on unless `enabled` is false. */
async function business(prefix = "a", enabled = true, template: "GENERAL" | "CLINIC" | "REAL_ESTATE" = "GENERAL") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  const whitening = await createKnowledgeItem(owner.headers, { kind: "SERVICE", title: "تبييض", price: { amount: "800" } });
  if (enabled) await enableAgent(owner.headers);
  return { owner: owner.headers, staff: staff.headers, staffUserId: staff.userId, workspaceId: ctx.workspaceId, scope, whiteningId: whitening.id };
}

async function visitor(scope: PublicChatScope, body = "كم التبييض؟", name = "سارة") {
  const { token, message } = await startVisitorChat(scope, {
    token: null,
    name,
    clientMessageId: randomUUID(),
    body,
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  const row = await prisma.message.findUniqueOrThrow({
    where: { id: message.id },
    select: { conversationId: true, conversation: { select: { contactId: true } } },
  });
  clearAfter();
  return { token, messageId: message.id, conversationId: row.conversationId, contactId: row.conversation.contactId };
}

const post = async (scope: PublicChatScope, token: string, body: string) => {
  const message = await postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body });
  clearAfter();
  return message;
};

const reply = (headers: Headers, conversationId: string, body = "أهلاً") =>
  sendStaffMessage(headers, conversationId, { clientMessageId: randomUUID(), body });

const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

/** Flags the conversation "needs human" the way a real UNKNOWN turn does. */
async function unknownTurn(b: Awaited<ReturnType<typeof business>>, v: Awaited<ReturnType<typeof visitor>>, question = "هل يوجد مواقف؟") {
  const model = fakeModel(() => unknown("خلني أتأكد لك من الفريق", question));
  expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model })).toBe("UNKNOWN");
}

/** Row counts of every table the agent could write to. */
async function rowCounts() {
  return {
    message: await prisma.message.count(),
    conversation: await prisma.conversation.count(),
    agentRun: await prisma.agentRun.count(),
    unanswered: await prisma.unansweredQuestion.count(),
    knowledge: await prisma.knowledgeItem.count(),
    settings: await prisma.agentSettings.count(),
    audit: await prisma.auditLog.count(),
    activity: await prisma.contactActivity.count(),
    contact: await prisma.contact.count(),
  };
}

describe("staff controls", () => {
  test("staff reply clears needsHuman and pauses the agent only when it is enabled", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await unknownTurn(b, v);

    await reply(b.staff, v.conversationId);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([false, null, true]);

    // Agent off: a reply does not pause (turning the agent on later does not start with silent conversations).
    const off = await business("off", false);
    const w = await visitor(off.scope);
    await reply(off.staff, w.conversationId);
    expect((await conversationOf(w.conversationId)).agentPaused).toBe(false);
  });

  test("resume clears both flags and writes agent.resumed; the agent answers the next customer message, not older ones", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const complaint = fakeModel(() => handoff("نعتذر لك", "COMPLAINT")); // a hand-off that stops the agent
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model: complaint });
    const ignored = await post(b.scope, v.token, "طيب؟");
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: ignored.id }, { model })).toBe("SKIPPED");

    await resumeAgent(b.staff, v.conversationId);
    const c = await conversationOf(v.conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([false, null, false]);
    const audit = await prisma.auditLog.findMany({ where: { action: "agent.resumed" } });
    expect(audit).toEqual([expect.objectContaining({ entityType: "Conversation", entityId: v.conversationId })]);

    // Resuming answers nothing by itself; the older message keeps its SKIPPED run.
    expect(await prisma.message.count({ where: { conversationId: v.conversationId, senderType: "AI" } })).toBe(1);
    expect(model.calls).toHaveLength(0);

    const next = await post(b.scope, v.token, "كم التبييض؟");
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: next.id }, { model })).toBe("ANSWERED");
    expect(model.calls).toHaveLength(1);
  });

  test("\"handled, no reply needed\" also takes the conversation out of \"awaiting reply\", but never a message the team has not seen", async () => {
    const b = await business();
    /** An unknown question, then another that gets no second promise: flagged, not paused, awaiting a reply. */
    const waiting = async () => {
      const v = await visitor(b.scope);
      await unknownTurn(b, v);
      const second = await post(b.scope, v.token, "هل تقبلون العملات الرقمية؟");
      await unknownTurn(b, { ...v, messageId: second.id });
      const c = await conversationOf(v.conversationId);
      expect([c.needsHuman, c.agentPaused, c.awaitingReply]).toEqual([true, false, true]);
      return { v, lastSeq: c.lastSeq };
    };

    const seen = await waiting();
    await markConversationRead(b.staff, seen.v.conversationId, seen.lastSeq, { attended: true });
    await resumeAgent(b.staff, seen.v.conversationId);
    const handled = await conversationOf(seen.v.conversationId);
    expect([handled.needsHuman, handled.awaitingReply]).toEqual([false, false]);

    const unseen = await waiting();
    await markConversationRead(b.staff, unseen.v.conversationId, unseen.lastSeq - 1, { attended: true });
    await resumeAgent(b.staff, unseen.v.conversationId);
    const kept = await conversationOf(unseen.v.conversationId);
    expect([kept.needsHuman, kept.awaitingReply]).toEqual([false, true]);
  });

  test("resuming a paused agent keeps an unanswered message \"awaiting reply\": nobody has answered it", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await reply(b.staff, v.conversationId);
    await post(b.scope, v.token, "كم التبييض؟");
    const { lastSeq } = await conversationOf(v.conversationId);
    await markConversationRead(b.staff, v.conversationId, lastSeq, { attended: true });
    await resumeAgent(b.staff, v.conversationId);
    const c = await conversationOf(v.conversationId);
    expect([c.agentPaused, c.awaitingReply]).toEqual([false, true]);
  });

  test("AI messages show their source titles to staff; the visitor sees the workspace name and no sources", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    const model = fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId]));
    await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model });

    const conv = await getContactConversation(b.staff, v.contactId);
    const ai = conv!.messages.find((m) => m.senderType === "AI")!;
    expect(ai.sources).toEqual(["تبييض"]);
    expect(conv!.messages.find((m) => m.senderType === "CONTACT")!.sources).toBeUndefined();
    expect(conv!.agent).toEqual({ needsHuman: false, needsHumanReason: null, agentPaused: false, arrivedClosed: false, handoffSummary: null });

    // Archived items still name the source.
    await prisma.knowledgeItem.update({ where: { id: b.whiteningId }, data: { status: "ARCHIVED" } });
    const page = await staffMessagesAfter(b.staff, v.conversationId, 1);
    expect(page.messages.map((m) => m.sources)).toEqual([["تبييض"]]);
    expect(page.agent).toEqual({ needsHuman: false, needsHumanReason: null, agentPaused: false, arrivedClosed: false, handoffSummary: null });

    const seen = await visitorMessages(b.scope, v.token, 1);
    expect(seen.messages).toHaveLength(1);
    expect(seen.messages[0].senderName).toBe("منشأة a");
    expect(seen.messages[0]).not.toHaveProperty("sources");
  });

  test("the staff screen sees the needs-human state", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await unknownTurn(b, v);
    const conv = await getContactConversation(b.staff, v.contactId);
    expect(conv!.agent).toEqual({ needsHuman: true, needsHumanReason: "AGENT_UNKNOWN", agentPaused: false, arrivedClosed: false, handoffSummary: null });
  });

  test("a question left while closed shows as 'arrived after hours' until staff reply (Part 4c)", async () => {
    const b = await business();
    const day = { open: "09:00", close: "19:00" };
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: { ...EMPTY_HOURS, wed: [day], thu: [day] }, alwaysOpen: false });
    const v = await visitor(b.scope);
    const wedNight = new Date("2026-12-16T23:00:00+03:00");
    const model = fakeModel(() => unknown("خلني أتأكد", "هل يوجد مواقف؟"));
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: v.messageId }, { model, now: () => wedNight })).toBe("UNKNOWN");
    expect((await getContactConversation(b.staff, v.contactId))!.agent).toMatchObject({ needsHuman: true, arrivedClosed: true });

    await reply(b.staff, v.conversationId);
    expect((await getContactConversation(b.staff, v.contactId))!.agent.arrivedClosed).toBe(false);
  });

  test("staff reply clears handoffSummary", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await prisma.conversation.update({ where: { id: v.conversationId }, data: { needsHuman: true, handoffSummary: "يبغى موعد" } });

    await reply(b.staff, v.conversationId);
    expect((await conversationOf(v.conversationId)).handoffSummary).toBeNull();
  });

  test("resume clears handoffSummary", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await prisma.conversation.update({ where: { id: v.conversationId }, data: { needsHuman: true, handoffSummary: "يبغى موعد" } });

    await resumeAgent(b.staff, v.conversationId);
    expect((await conversationOf(v.conversationId)).handoffSummary).toBeNull();
  });

  test("agent state carries the summary only while needsHuman", async () => {
    const b = await business();
    const v = await visitor(b.scope);
    await prisma.conversation.update({ where: { id: v.conversationId }, data: { needsHuman: true, handoffSummary: "يبغى موعد" } });
    expect((await getContactConversation(b.staff, v.contactId))!.agent.handoffSummary).toBe("يبغى موعد");

    await prisma.conversation.update({ where: { id: v.conversationId }, data: { needsHuman: false } });
    expect((await getContactConversation(b.staff, v.contactId))!.agent.handoffSummary).toBeNull();
  });

  test("listContacts({ needsHuman: true }) and needsHumanCount/attentionCount", async () => {
    const b = await business();
    const flagged = await visitor(b.scope, "هل يوجد مواقف؟", "سارة");
    await unknownTurn(b, flagged); // answered by the agent (not awaiting) but needs a human
    await visitor(b.scope, "مرحبا", "نورة"); // awaiting a reply, not flagged
    const done = await visitor(b.scope, "شكراً", "ريم");
    await reply(b.staff, done.conversationId); // neither

    const all = await listContacts(b.staff, {});
    expect(all.needsHumanCount).toBe(1);
    expect(all.attentionCount).toBe(2);
    expect(Object.fromEntries(all.items.map((i) => [i.displayName, i.needsHuman]))).toEqual({ سارة: true, نورة: false, ريم: false });

    const only = await listContacts(b.staff, { needsHuman: true });
    expect(only.items.map((i) => i.displayName)).toEqual(["سارة"]);
    await expectAppError(listContacts(b.staff, { needsHuman: "yes" as unknown as boolean }), "VALIDATION");
  });
});

describe("unanswered questions", () => {
  test("list, count, dismiss", async () => {
    const b = await business();
    const v = await visitor(b.scope, "هل يوجد مواقف؟");
    await unknownTurn(b, v);

    expect(await countOpenUnanswered(b.staff)).toBe(1);
    const [q] = await listOpenUnanswered(b.staff);
    expect(q).toEqual({ id: expect.any(String), question: "هل يوجد مواقف؟", contactId: v.contactId, createdAt: expect.any(Date) });

    await dismissUnanswered(b.owner, q.id);
    expect(await countOpenUnanswered(b.staff)).toBe(0);
    expect(await listOpenUnanswered(b.staff)).toEqual([]);
    expect((await prisma.unansweredQuestion.findUniqueOrThrow({ where: { id: q.id } })).status).toBe("DISMISSED");
    await expectAppError(dismissUnanswered(b.owner, q.id), "CONFLICT");
    expect(await prisma.auditLog.count({ where: { action: "unanswered.dismissed", entityId: q.id } })).toBe(1);
  });

  test("answer → FAQ created + question ANSWERED in one step; answering twice → CONFLICT", async () => {
    const b = await business();
    const v = await visitor(b.scope, "هل يوجد مواقف؟");
    await unknownTurn(b, v);
    const [q] = await listOpenUnanswered(b.staff);

    const faq = await answerUnanswered(b.staff, q.id, { title: "هل يوجد مواقف؟", body: "نعم، مواقف مجانية أمام العيادة" });
    expect(faq).toMatchObject({ kind: "FAQ", title: "هل يوجد مواقف؟", status: "ACTIVE" });
    expect(await prisma.unansweredQuestion.findUniqueOrThrow({ where: { id: q.id } })).toMatchObject({
      status: "ANSWERED",
      knowledgeItemId: faq.id,
    });
    expect(await prisma.auditLog.count({ where: { action: "unanswered.answered", entityId: q.id } })).toBe(1);

    await expectAppError(answerUnanswered(b.staff, q.id, { title: "x", body: "y" }), "CONFLICT");
    expect(await prisma.knowledgeItem.count({ where: { kind: "FAQ" } })).toBe(1);

    // Invalid input leaves the question open and creates nothing.
    const w = await visitor(b.scope, "هل تقبلون التأمين؟", "نورة");
    await unknownTurn(b, w, "هل تقبلون التأمين؟");
    const [open] = await listOpenUnanswered(b.staff);
    await expectAppError(answerUnanswered(b.staff, open.id, { title: "", body: "نعم" }), "VALIDATION");
    expect((await prisma.unansweredQuestion.findUniqueOrThrow({ where: { id: open.id } })).status).toBe("OPEN");
    expect(await prisma.knowledgeItem.count({ where: { kind: "FAQ" } })).toBe(1);
  });

  test("after answer + resume, the same question is answered from the new FAQ (fake checks the prompt)", async () => {
    const b = await business();
    const v = await visitor(b.scope, "هل يوجد مواقف؟");
    await unknownTurn(b, v);
    const [q] = await listOpenUnanswered(b.staff);
    const faq = await answerUnanswered(b.staff, q.id, { title: "هل يوجد مواقف؟", body: "نعم، مواقف مجانية" });
    await resumeAgent(b.staff, v.conversationId);

    const again = await post(b.scope, v.token, "هل يوجد مواقف؟");
    const model = fakeModel((messages) => {
      const prompt = messages.map((m) => m.content).join("\n");
      return prompt.includes("مواقف مجانية") ? answer("نعم، مواقف مجانية", [faq.id]) : unknown("لا أعرف", "مواقف");
    });
    expect(await runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: again.id }, { model })).toBe("ANSWERED");
    expect((await prisma.agentRun.findUniqueOrThrow({ where: { triggerMessageId: again.id } })).sourceIds).toEqual([faq.id]);
  });
});

describe("tryAgent (playground)", () => {
  test("'800' answer with sources; invented price → GUARD_BLOCKED + blockedNumber; no rows written in any table", async () => {
    const b = await business("a", false); // works with the agent off
    const before = await rowCounts();

    const ok = await tryAgent(b.staff, [{ role: "customer", body: "كم التبييض؟" }], {
      model: fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId])),
    });
    expect(ok).toEqual({ outcome: "ANSWERED", reply: "التبييض بـ 800 ريال", sources: ["تبييض"], closedNow: false });

    const blocked = await tryAgent(
      b.owner,
      [
        { role: "customer", body: "كم التبييض؟" },
        { role: "agent", body: "التبييض بـ 800 ريال" },
        { role: "customer", body: "والتنظيف؟" },
      ],
      { model: fakeModel(() => answer("التنظيف بـ 350 ريال")) },
    );
    expect(blocked).toEqual({ outcome: "GUARD_BLOCKED", reply: fixedReply("ar", "guardBlocked"), sources: [], blockedNumber: "350", closedNow: false });

    const failed = await tryAgent(b.owner, [{ role: "customer", body: "مرحبا" }], {
      model: fakeModel(() => {
        throw new Error("boom");
      }),
    });
    expect(failed).toEqual({ outcome: "FAILED", reply: fixedReply("ar", "failed"), sources: [], closedNow: false });

    expect(await rowCounts()).toEqual(before);
  });

  test("at night: what the customer would receive (closed text) and closedNow; nothing written (Part 4c)", async () => {
    const b = await business();
    const DAY = { open: "09:00", close: "19:00" };
    const week = { ...EMPTY_HOURS, sun: [DAY], mon: [DAY], tue: [DAY], wed: [DAY], thu: [DAY] };
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: week, alwaysOpen: false });
    const before = await rowCounts();
    const night = new Date("2026-12-16T23:00:00+03:00");
    const result = await tryAgent(b.owner, [{ role: "customer", body: "ابغى أكلم موظف" }], {
      model: fakeModel(() => handoff("بيكلمك أحد الحين", "CUSTOMER_REQUEST")),
      now: () => night,
    });
    expect(result).toEqual({
      outcome: "HANDOFF",
      reply: "وصل طلبك وسجّلناه للفريق. انتهى دوامنا الآن، وسيرد عليك أحد أعضاء الفريق غداً الساعة 9:00 صباحاً.",
      sources: [],
      closedNow: true,
    });
    const answered = await tryAgent(b.owner, [{ role: "customer", body: "كم التبييض؟" }], {
      model: fakeModel(() => answer("التبييض بـ 800 ريال", [b.whiteningId])),
      now: () => night,
    });
    expect(answered).toMatchObject({ reply: "التبييض بـ 800 ريال", closedNow: true });
    expect(await rowCounts()).toEqual(before);
  });

  test("11 messages, last message from the agent, bad bodies or no key → VALIDATION; 31st try in an hour → RATE_LIMITED", async () => {
    const b = await business();
    const model = fakeModel(() => answer("أهلاً"));
    const msg = (i: number) => ({ role: i % 2 === 0 ? ("customer" as const) : ("agent" as const), body: `رسالة ${i}` });

    await expectAppError(tryAgent(b.staff, Array.from({ length: 11 }, (_, i) => msg(i)), { model }), "VALIDATION");
    await expectAppError(tryAgent(b.staff, [msg(0), msg(1)], { model }), "VALIDATION");
    await expectAppError(tryAgent(b.staff, [], { model }), "VALIDATION");
    await expectAppError(tryAgent(b.staff, [{ role: "customer", body: "   " }], { model }), "VALIDATION");
    await expectAppError(tryAgent(b.staff, [{ role: "system" as "customer", body: "x" }], { model }), "VALIDATION");
    await expectAppError(tryAgent(b.staff, [{ role: "customer", body: "x" }], { model: null }), "VALIDATION");
    env.OPENROUTER_API_KEY = undefined as unknown as string;
    await expectAppError(tryAgent(b.staff, [{ role: "customer", body: "x" }], { model }), "VALIDATION");
    env.OPENROUTER_API_KEY = "test-key";
    expect(model.calls).toHaveLength(0);

    const nine = Array.from({ length: 9 }, (_, i) => msg(i)); // 9 messages, the last from the customer
    expect((await tryAgent(b.staff, nine, { model })).outcome).toBe("ANSWERED");
    for (let i = 1; i < 30; i++) await tryAgent(b.staff, [msg(0)], { model });
    await expectAppError(tryAgent(b.staff, [msg(0)], { model }), "RATE_LIMITED");
    expect(model.calls).toHaveLength(30);

    // The limit is per user: the owner can still try.
    expect((await tryAgent(b.owner, [msg(0)], { model })).outcome).toBe("ANSWERED");
  });

  test("the playground counts against the workspace's daily limit", async () => {
    const b = await business();
    await redis.set(`rl:agent:daily:${b.workspaceId}`, "500", "EX", 3600);
    const model = fakeModel(() => answer("أهلاً"));
    await expectAppError(tryAgent(b.staff, [{ role: "customer", body: "مرحبا" }], { model }), "RATE_LIMITED");
    expect(model.calls).toHaveLength(0);
  });
});

describe("tryAgent: what the agent would record (nothing is written)", () => {
  const NO_RE_FACTS = { propertyType: null, dealType: null, area: null, budget: null, timeline: null };
  const crmCounts = async () => ({ lead: await prisma.lead.count(), appointment: await prisma.appointmentRequest.count(), ...(await rowCounts()) });

  test("REAL_ESTATE facts → wouldRecord.facts (an unsaid budget left out); no lead", async () => {
    const b = await business("re", false, "REAL_ESTATE");
    const before = await crmCounts();
    const result = await tryAgent(b.owner, [{ role: "customer", body: "أبي شقة للإيجار في الملقا ميزانيتي 60 ألف" }], {
      model: fakeModel(() => ({ ...answer("أبشر"), facts: { ...NO_RE_FACTS, propertyType: "apartment", area: "الملقا", budget: 70000 }, summary: null })),
    });
    expect(result.wouldRecord).toEqual({ facts: { propertyType: "apartment", area: "الملقا" } });
    expect(await crmCounts()).toEqual(before);
  });

  test("CLINIC confirm → wouldRecord.appointmentConfirmed; a read-back shows the draft with its typed phone; no request", async () => {
    const b = await business("cl", false, "CLINIC");
    const before = await crmCounts();
    const clinic = (x: object) => ({ ...answer("تمام"), appointmentDraft: null, appointmentConfirmed: false, summary: null, ...x });
    const confirmed = await tryAgent(b.owner, [{ role: "customer", body: "إيه" }], { model: fakeModel(() => clinic({ appointmentConfirmed: true })) });
    expect(confirmed.wouldRecord).toEqual({ appointmentConfirmed: true });

    const draft = { service: "تنظيف", preferredTime: "الخميس العصر", phone: "0501234567" };
    const readBack = await tryAgent(b.owner, [{ role: "customer", body: "أبغى تنظيف الخميس العصر، رقمي 0501234567" }], {
      model: fakeModel(() => clinic({ appointmentDraft: draft })),
    });
    expect(readBack.wouldRecord).toEqual({ appointmentDraft: { ...draft, phone: "+966501234567" } });
    // Like a new website visitor: a number the customer never typed means nothing would be stored.
    const untyped = await tryAgent(b.owner, [{ role: "customer", body: "أبغى تنظيف الخميس العصر" }], {
      model: fakeModel(() => clinic({ appointmentDraft: draft })),
    });
    expect(untyped.wouldRecord).toBeUndefined();
    expect(await crmCounts()).toEqual(before);
  });

  test("HANDOFF → wouldRecord.summary; GUARD_BLOCKED → the facts only, as the live turn (owner acceptance A-5)", async () => {
    const b = await business("ho", false, "REAL_ESTATE");
    const handed = await tryAgent(b.owner, [{ role: "customer", body: "أبي أكلم موظف" }], {
      model: fakeModel(() => ({ ...handoff("أبشر", "CUSTOMER_REQUEST"), facts: NO_RE_FACTS, summary: "يبي يكلم موظف" })),
    });
    expect(handed.wouldRecord).toEqual({ summary: "يبي يكلم موظف" });

    const blocked = await tryAgent(b.owner, [{ role: "customer", body: "أبي شقة في الملقا" }], {
      model: fakeModel(() => ({ ...answer("الإيجار 999 ريال"), facts: { ...NO_RE_FACTS, area: "الملقا" }, summary: "x" })),
    });
    expect(blocked.outcome).toBe("GUARD_BLOCKED");
    expect(blocked.wouldRecord).toEqual({ facts: { area: "الملقا" } });
  });
});
