import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import type { MessageContentType } from "@/generated/prisma/enums";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import { closedText } from "@/modules/agent/closed";
import { saveAgentProfile } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { createAppointmentRequest } from "@/modules/crm/appointments";
import { openLead, updateLeadDetails } from "@/modules/crm/leads";
import { sendStaffMessage, resumeAgent } from "@/modules/messaging/staff";
import { postVisitorMessage } from "@/modules/messaging/visitor";
import { resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel, handoff } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";
import { wamid } from "../helpers/whatsapp";

// The agent writes customer facts and a handoff summary (agent writes to the CRM, Task 6).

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
});

afterAll(async () => {
  await redis.quit();
});

type Template = "GENERAL" | "CLINIC" | "REAL_ESTATE";

async function business(template: Template = "REAL_ESTATE") {
  const owner = await signUpVerified("owner@crm.test", undefined, "المالكة");
  await createWorkspace(owner.headers, { name: "منشأة", template });
  const ctx = await requireWorkspaceContext(owner.headers);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  await enableAgent(owner.headers);
  return { owner: owner.headers, workspaceId: ctx.workspaceId, scope };
}

async function visitor(b: Awaited<ReturnType<typeof business>>, body: string) {
  const { message, token } = await startVisitorChat(b.scope, { token: null, name: "سارة", clientMessageId: randomUUID(), body, ip: "203.0.113.7" });
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversation: { select: { id: true, contactId: true } } } });
  clearAfter();
  return { messageId: message.id, conversationId: row.conversation.id, contactId: row.conversation.contactId, token };
}

/** A WhatsApp customer; `voice` stores a caption-less voice note that already has a transcript. */
async function onWhatsApp(workspaceId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId } });
  const phoneNumberId = `pn-${workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: org.slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const scope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  /** `when`: a message "in the future" also moves lastInboundAt there (receiving never passes the real clock). */
  const send = async (contentType: MessageContentType, text: string, when?: Date) => {
    const received = await receiveMessage(scope, {
      kind: "message",
      phoneNumberId,
      wamid: wamid(),
      timestamp: when ?? new Date(),
      bsuid: null,
      phone: "966500000001",
      profileName: "سارة",
      contentType,
      text,
      media: null,
    });
    const row = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { conversation: { select: { id: true, contactId: true } } } });
    clearAfter();
    if (when) await prisma.conversation.update({ where: { id: row.conversation.id }, data: { lastInboundAt: when } });
    return { messageId: received!.messageId, conversationId: row.conversation.id, contactId: row.conversation.contactId };
  };
  const voice = async (transcriptStatus: "DONE" | "FAILED", transcript: string | null) => {
    const m = await send("AUDIO", "");
    await prisma.messageMedia.create({
      data: { workspaceId, messageId: m.messageId, kind: "AUDIO", providerMediaId: `media-${m.messageId}`, status: "STORED", transcriptStatus, transcript },
    });
    return m;
  };
  return { send, voice };
}

const turn = (workspaceId: string, messageId: string, reply: unknown, now?: Date) =>
  runAgentTurn({ workspaceId, triggerMessageId: messageId }, { model: fakeModel(() => reply), ...(now ? { now: () => now } : {}) });

const leadsOf = (contactId: string) => prisma.lead.findMany({ where: { contactId }, orderBy: { createdAt: "asc" } });
const runOf = (messageId: string) => prisma.agentRun.findUniqueOrThrow({ where: { triggerMessageId: messageId } });
const crmActivities = (contactId: string) =>
  prisma.contactActivity.findMany({ where: { contactId, type: { in: ["LEAD_OPENED", "DETAILS_UPDATED"] } }, orderBy: { createdAt: "asc" } });

const NO_FACTS = { propertyType: null, dealType: null, area: null, budget: null, timeline: null };
const RENT_FACTS = { propertyType: "apartment", dealType: "rent", area: "الملقا", budget: 60000, timeline: null };
const reWith = (facts: Record<string, unknown>, summary: string | null = null) => ({ ...answer("أبشر، سجلت طلبك"), facts: { ...NO_FACTS, ...facts }, summary });

describe("the turn records customer facts", () => {
  test("REAL_ESTATE: a lead titled from the facts, 4 AGENT facts with ref = runId, LEAD_OPENED + DETAILS_UPDATED by AI", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا ميزانيتي 60 ألف");
    expect(await turn(b.workspaceId, v.messageId, reWith(RENT_FACTS))).toBe("ANSWERED");

    const run = await runOf(v.messageId);
    const [lead] = await leadsOf(v.contactId);
    expect(lead).toMatchObject({ title: "شقة للإيجار – الملقا", status: "NEW" });
    const details = lead.details as Record<string, { value: unknown; source: string; ref?: string }>;
    expect(Object.keys(details).sort()).toEqual(["area", "budget", "dealType", "propertyType"]);
    for (const fact of Object.values(details)) expect(fact).toMatchObject({ source: "AGENT", ref: run.id });
    expect(details.budget.value).toBe(60000);

    const activities = await crmActivities(v.contactId);
    expect(activities.map((a) => [a.type, a.actorType])).toEqual([
      ["LEAD_OPENED", "AI"],
      ["DETAILS_UPDATED", "AI"],
    ]);
    expectNoPii(activities, ["الملقا", "60000"]);
  });

  test("a budget the customer never said is dropped; the other facts are stored", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا ميزانيتي 60 ألف");
    await turn(b.workspaceId, v.messageId, reWith({ ...RENT_FACTS, budget: 70000 }));
    const [lead] = await leadsOf(v.contactId);
    expect(Object.keys(lead.details as object).sort()).toEqual(["area", "dealType", "propertyType"]);
  });

  test("only a money fact, and not one the customer said → no lead at all", async () => {
    const b = await business();
    const v = await visitor(b, "عندي ميزانية");
    await turn(b.workspaceId, v.messageId, reWith({ budget: 70000 }));
    expect(await leadsOf(v.contactId)).toEqual([]);
  });

  test("a STAFF fact is kept; the agent's other facts go to the same open lead", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا");
    const { leadId } = await openLead(b.owner, v.contactId, { title: "شقة" });
    await updateLeadDetails(b.owner, leadId, { area: "النرجس" }, { type: "STAFF" });
    await turn(b.workspaceId, v.messageId, reWith({ propertyType: "apartment", area: "الملقا" }));

    const leads = await leadsOf(v.contactId);
    expect(leads).toHaveLength(1);
    const details = leads[0].details as Record<string, { value: unknown; source: string }>;
    expect(details.area).toMatchObject({ value: "النرجس", source: "STAFF" });
    expect(details.propertyType).toMatchObject({ value: "apartment", source: "AGENT" });
  });

  test("a budget said only in a voice note (transcript '60 ألف') is stored (Review Focus 4)", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const m = await wa.voice("DONE", "ميزانيتي 60 ألف");
    expect(await turn(b.workspaceId, m.messageId, reWith({ budget: 60000 }))).toBe("ANSWERED");
    const [lead] = await leadsOf(m.contactId);
    expect((lead.details as Record<string, { value: unknown }>).budget.value).toBe(60000);
  });

  test("a GUARD_BLOCKED turn keeps the facts the customer said (owner acceptance A-5: the budget repeated as a price)", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا ميزانيتي 30000");
    const facts = { ...RENT_FACTS, budget: 30000 };
    expect(await turn(b.workspaceId, v.messageId, { ...reWith(facts), reply: "ميزانيتك 30000 ريال" })).toBe("GUARD_BLOCKED");
    const [lead] = await leadsOf(v.contactId);
    const details = lead.details as Record<string, { value: unknown }>;
    expect(Object.fromEntries(Object.entries(details).map(([k, f]) => [k, f.value]))).toEqual({
      propertyType: "apartment",
      dealType: "rent",
      area: "الملقا",
      budget: 30000,
    });
  });

  test("a GUARD_BLOCKED turn: a budget the customer never said is still dropped", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا");
    expect(await turn(b.workspaceId, v.messageId, { ...reWith(RENT_FACTS), reply: "الإيجار 999 ريال" })).toBe("GUARD_BLOCKED");
    const details = (await leadsOf(v.contactId))[0].details as Record<string, unknown>;
    expect(Object.keys(details).sort()).toEqual(["area", "dealType", "propertyType"]);
  });

  test("a CLINIC whose model sends facts → no lead", async () => {
    const b = await business("CLINIC");
    const v = await visitor(b, "أبغى تنظيف أسنان");
    const reply = { ...answer("أبشر"), facts: { need: "تنظيف" }, appointmentDraft: null, appointmentConfirmed: false, summary: null };
    expect(await turn(b.workspaceId, v.messageId, reply)).toBe("ANSWERED");
    expect(await leadsOf(v.contactId)).toEqual([]);
  });

  test("GENERAL: the lead title is the need, cut to 60", async () => {
    const b = await business("GENERAL");
    const need = "أبغى تصميم موقع إلكتروني لمتجر ملابس نسائية مع ربط بوابة الدفع وشركة الشحن والفواتير";
    const v = await visitor(b, need);
    await turn(b.workspaceId, v.messageId, { ...answer("أبشر"), facts: { need, preferredTime: null }, summary: null });
    const [lead] = await leadsOf(v.contactId);
    expect(lead.title).toBe(need.slice(0, 60).trim());
    expect((lead.details as Record<string, { value: unknown }>).need.value).toBe(need);
  });
});

describe("the turn records the handoff summary", () => {
  const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });
  const withSummary = (base: object, summary: string) => ({ ...base, facts: NO_FACTS, summary });

  test("HANDOFF with a summary → stored on the conversation, cut to 300", async () => {
    const b = await business();
    const v = await visitor(b, "أبي أكلم موظف");
    const long = `يبي يكلم موظف عن شقة ${"ت".repeat(400)}`;
    expect(await turn(b.workspaceId, v.messageId, withSummary(handoff("أبشر، بيتواصل معك الفريق", "CUSTOMER_REQUEST"), long))).toBe("HANDOFF");
    const c = await conversationOf(v.conversationId);
    expect(c.needsHuman).toBe(true);
    expect(Array.from(c.handoffSummary ?? "")).toHaveLength(300);
    expect(c.handoffSummary?.startsWith("يبي يكلم موظف عن شقة")).toBe(true);
  });

  test("ANSWERED with a summary → not stored", async () => {
    const b = await business();
    const v = await visitor(b, "عندكم شقق؟");
    await turn(b.workspaceId, v.messageId, withSummary(answer("نعم عندنا"), "يسأل عن الشقق"));
    expect((await conversationOf(v.conversationId)).handoffSummary).toBeNull();
  });

  test("a closed-hours HANDOFF → the closed text is sent and the summary stored", async () => {
    const b = await business();
    const day = { open: "09:00", close: "19:00" };
    const week = { ...EMPTY_HOURS, sun: [day], mon: [day], tue: [day], wed: [day], thu: [day] };
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: week, alwaysOpen: false });
    const night = new Date("2026-12-16T23:00:00+03:00"); // Wednesday night → Thursday 09:00
    const v = await visitor(b, "أبي أكلم موظف");
    expect(await turn(b.workspaceId, v.messageId, withSummary(handoff("أبشر", "CUSTOMER_REQUEST"), "يبي يكلم موظف"), night)).toBe("HANDOFF");

    const expected = closedText({
      kind: "handoff",
      schedule: { openingHours: week, alwaysOpen: false, closures: [], timeZone: "Asia/Riyadh" },
      now: night,
      locale: "ar",
      clinic: false,
      windowEndsAt: null,
      noticeActive: false,
    })!.text;
    const [reply] = await prisma.message.findMany({ where: { conversationId: v.conversationId, senderType: "AI" } });
    expect(reply.body).toBe(expected);
    expect((await conversationOf(v.conversationId)).handoffSummary).toBe("يبي يكلم موظف");
  });

  test("a NON_TEXT handoff (two wordless voice notes) → no summary", async () => {
    const b = await business();
    const wa = await onWhatsApp(b.workspaceId);
    const first = await wa.voice("FAILED", null);
    expect(await turn(b.workspaceId, first.messageId, answer("x"))).toBe("ASKED_TO_WRITE");
    const second = await wa.voice("FAILED", null);
    expect(await turn(b.workspaceId, second.messageId, answer("x"))).toBe("HANDOFF");
    const c = await conversationOf(second.conversationId);
    expect([c.needsHumanReason, c.handoffSummary]).toEqual(["NON_TEXT", null]);
  });
});

describe("the turn records clinic appointment requests (draft → checked yes)", () => {
  const CLEANING = { service: "تنظيف", preferredTime: "الخميس العصر", phone: null };
  const OPEN_LINE = "وسيتواصل معك الفريق لتأكيد الموعد.";
  const NOT_RECORDED = "لم أستطع تسجيل الطلب، وسيتواصل معك الفريق.";
  const EMERGENCY = "إذا كانت حالة طارئة، فتوجّه إلى أقرب طوارئ فوراً.";
  const PHONE_UNCLEAR = "لم أستطع قراءة رقم الجوال. من فضلك اكتبه كاملاً مرة أخرى مع رمز الدولة (مثل ‎+90…).";
  const clinicReply = (reply: object, x: { draft?: object | null; confirmed?: boolean } = {}) => ({
    ...reply,
    appointmentDraft: x.draft ?? null,
    appointmentConfirmed: x.confirmed ?? false,
    summary: null,
  });
  const readBack = (draft: object = CLEANING) => clinicReply(answer("أسجل لك طلب تنظيف الخميس العصر، موافق؟"), { draft });
  const yes = clinicReply(answer("تمام"), { confirmed: true });

  const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });
  const requestsOf = (contactId: string) => prisma.appointmentRequest.findMany({ where: { contactId }, orderBy: { createdAt: "asc" } });
  const lastAi = async (conversationId: string) =>
    (await prisma.message.findFirstOrThrow({ where: { conversationId, senderType: "AI" }, orderBy: { seq: "desc" } }));
  const appointmentActivities = (contactId: string) =>
    prisma.contactActivity.findMany({ where: { contactId, type: "APPOINTMENT_REQUESTED" }, orderBy: { createdAt: "asc" } });

  /** A clinic and a WhatsApp customer who asked for a cleaning; `ask` runs the read-back turn. */
  async function clinicOnWhatsApp() {
    const b = await business("CLINIC");
    const wa = await onWhatsApp(b.workspaceId);
    const ask = async (reply: unknown = readBack(), when?: Date) => {
      const m = await wa.send("TEXT", "أبغى موعد تنظيف الخميس العصر", when);
      expect(await turn(b.workspaceId, m.messageId, reply, when)).toBe("ANSWERED");
      return m;
    };
    const say = async (text: string, reply: unknown, when?: Date) => {
      const m = await wa.send("TEXT", text, when);
      return { ...m, outcome: await turn(b.workspaceId, m.messageId, reply, when) };
    };
    return { b, wa, ask, say };
  }

  const expectNotRecordedHandoff = async (conversationId: string, summary: string) => {
    const c = await conversationOf(conversationId);
    expect([c.needsHuman, c.needsHumanReason, c.agentPaused, c.handoffSummary]).toEqual([true, "CUSTOMER_REQUEST", false, summary]);
    expect((await lastAi(conversationId)).body).toBe(NOT_RECORDED);
    expect(c.appointmentDraft).toBeNull();
  };

  test("the read-back stores the draft with the AI reply's id; no request yet", async () => {
    const t = await clinicOnWhatsApp();
    const m = await t.ask();
    const c = await conversationOf(m.conversationId);
    expect(c.appointmentDraft).toEqual({ ...CLEANING, messageId: (await lastAi(m.conversationId)).id });
    expect(await requestsOf(m.contactId)).toEqual([]);
  });

  test("'إيه' after the read-back → one PENDING AGENT request, the open line appended, draft cleared, no flag", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    const y = await t.say("إيه", yes);
    expect(y.outcome).toBe("ANSWERED");

    const requests = await requestsOf(y.contactId);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ status: "PENDING", source: "AGENT", service: "تنظيف", preferredTimeText: "الخميس العصر", windowExpired: false });
    expect((await lastAi(y.conversationId)).body).toBe(`تمام\n${OPEN_LINE}`);
    const c = await conversationOf(y.conversationId);
    // The draft is replaced by the marker of the reply that recorded it (only an immediate second yes is ignored).
    expect(c.appointmentDraft).toEqual({ recordedMessageId: (await lastAi(y.conversationId)).id });
    expect([c.needsHuman, c.agentPaused, c.closedNoticeUntil, c.handoffSummary]).toEqual([false, false, null, null]);
    const activities = await appointmentActivities(y.contactId);
    expect(activities.map((a) => a.actorType)).toEqual(["AI"]);
    expectNoPii(activities, ["+966501234567", "تنظيف"]);
  });

  test("a yes with no draft → the fixed 'couldn't record' reply, CUSTOMER_REQUEST, code summary, run HANDOFF", async () => {
    const t = await clinicOnWhatsApp();
    const y = await t.say("إيه سجل لي", yes);
    expect(y.outcome).toBe("HANDOFF");
    await expectNotRecordedHandoff(y.conversationId, "طلب موعداً ولم يكتمل تسجيله.");
    expect(await requestsOf(y.contactId)).toEqual([]);
  });

  test("a yes that cannot be recorded is always answered, also in a conversation already handed off", async () => {
    const t = await clinicOnWhatsApp();
    await t.say("أبغى موظف", clinicReply(handoff("سيكمل معك أحد", "CUSTOMER_REQUEST"), {}));
    const y = await t.say("إيه سجل لي", yes);
    await expectNotRecordedHandoff(y.conversationId, "طلب موعداً ولم يكتمل تسجيله.");
  });

  test("a staff message between the read-back and the yes → not recorded", async () => {
    const t = await clinicOnWhatsApp();
    const m = await t.ask();
    await sendStaffMessage(t.b.owner, m.conversationId, { clientMessageId: randomUUID(), body: "أهلاً، معك أحمد" });
    await resumeAgent(t.b.owner, m.conversationId);
    const y = await t.say("إيه", yes);
    expect(y.outcome).toBe("HANDOFF");
    expect(await requestsOf(y.contactId)).toEqual([]);
  });

  test("draft and yes in one reply, with no earlier draft → not recorded (Review Focus 2)", async () => {
    const t = await clinicOnWhatsApp();
    const y = await t.say("أبغى تنظيف الخميس العصر", clinicReply(answer("تمام"), { draft: CLEANING, confirmed: true }));
    expect(y.outcome).toBe("HANDOFF");
    expect(await requestsOf(y.contactId)).toEqual([]);
    expect((await conversationOf(y.conversationId)).appointmentDraft).toBeNull();
  });

  test("a second yes after recording → still one request, no handoff, no line (Review Focus 3)", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    await t.say("إيه", yes);
    const again = await t.say("تمام شكراً", clinicReply(answer("العفو"), { confirmed: true }));
    expect(again.outcome).toBe("ANSWERED");
    expect(await requestsOf(again.contactId)).toHaveLength(1);
    expect((await lastAi(again.conversationId)).body).toBe("العفو");
    expect((await conversationOf(again.conversationId)).needsHuman).toBe(false);
  });

  test("changing the time with a new read-back and yes → the same request, updated; activity changed: true", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    await t.say("إيه", yes);
    await t.say("أبغى أغيره للأحد الصبح", readBack({ ...CLEANING, preferredTime: "الأحد الصبح" }));
    const y = await t.say("إيه", yes);
    expect(y.outcome).toBe("ANSWERED");
    const requests = await requestsOf(y.contactId);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ status: "PENDING", preferredTimeText: "الأحد الصبح" });
    expect((await appointmentActivities(y.contactId)).map((a) => a.data)).toEqual([
      { appointmentId: requests[0].id },
      { appointmentId: requests[0].id, changed: true },
    ]);
  });

  test("a MANUAL pending request is never changed: read-back + yes → unchanged, 'wants to change' summary", async () => {
    const t = await clinicOnWhatsApp();
    const m = await t.ask();
    const manual = await createAppointmentRequest(t.b.owner, m.contactId, { service: "حشوة", preferredTimeText: "الاثنين" });
    // The read-back above came before the manual request; read back again so the draft is the latest AI message.
    await t.say("أبغى تنظيف بدالها", readBack());
    const y = await t.say("إيه", yes);
    expect(y.outcome).toBe("HANDOFF");
    await expectNotRecordedHandoff(y.conversationId, "يريد تعديل طلب موعد.");
    const requests = await requestsOf(y.contactId);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ id: manual.requestId, service: "حشوة", preferredTimeText: "الاثنين", source: "MANUAL" });
  });

  test("a draft, then the customer asks something else (no extras) → the draft is cleared", async () => {
    const t = await clinicOnWhatsApp();
    const m = await t.ask();
    await t.say("كم سعر التبييض؟", clinicReply(answer("أبشر، أسأل لك")));
    expect((await conversationOf(m.conversationId)).appointmentDraft).toBeNull();
  });

  test("Web Chat visitor: no phone → asked again, no draft; a typed phone (Arabic-Indic, spaces) → E.164 draft and callbackPhone", async () => {
    const b = await business("CLINIC");
    const v = await visitor(b, "أبغى موعد تنظيف الخميس العصر");
    await turn(b.workspaceId, v.messageId, readBack());
    expect((await conversationOf(v.conversationId)).appointmentDraft).toEqual({ phoneAsks: 1 });
    expect((await lastAi(v.conversationId)).body).toBe(PHONE_UNCLEAR);

    const typed = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "رقمي ٠٥٠ ١٢٣ ٤٥٦٧" });
    await turn(b.workspaceId, typed.id, readBack({ ...CLEANING, phone: "0501234567" }));
    expect((await conversationOf(v.conversationId)).appointmentDraft).toMatchObject({ phone: "+966501234567" });

    const ok = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "إيه" });
    expect(await turn(b.workspaceId, ok.id, yes)).toBe("ANSWERED");
    const [request] = await requestsOf(v.contactId);
    expect(request.callbackPhone).toBe("+966501234567");
    expectNoPii(await appointmentActivities(v.contactId), ["+966501234567", "0501234567", "تنظيف"]);
  });

  describe("owner acceptance A-3: a phone the code cannot use is asked again, not guessed", () => {
    const readBackOn = (phone: string) =>
      clinicReply(answer(`أسجل لك طلب تنظيف الخميس العصر على الرقم ${phone}، موافق؟`), { draft: { ...CLEANING, phone } });

    test("an unreadable number → the code asks for it again (no draft, no flag); a clear one is then read back and recorded", async () => {
      const b = await business("CLINIC");
      const v = await visitor(b, "أبغى موعد تنظيف الخميس العصر");
      const bad = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "5346092441" });
      expect(await turn(b.workspaceId, bad.id, readBackOn("5346092441"))).toBe("ANSWERED");
      const c = await conversationOf(v.conversationId);
      expect([c.needsHuman, c.agentPaused, c.appointmentDraft]).toEqual([false, false, { phoneAsks: 1 }]);
      expect((await lastAi(v.conversationId)).body).toBe(PHONE_UNCLEAR);

      const good = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "+90 534 609 24 41" });
      expect(await turn(b.workspaceId, good.id, readBackOn("+905346092441"))).toBe("ANSWERED");
      expect((await conversationOf(v.conversationId)).appointmentDraft).toMatchObject({ phone: "+905346092441" });

      const ok = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "إيه" });
      expect(await turn(b.workspaceId, ok.id, yes)).toBe("ANSWERED");
      expect((await requestsOf(v.contactId)).map((r) => r.callbackPhone)).toEqual(["+905346092441"]);
    });

    test("a number the customer never typed (only in the draft field; in the reply the guard would block it) → asked again", async () => {
      const b = await business("CLINIC");
      const v = await visitor(b, "أبغى موعد تنظيف الخميس العصر");
      await turn(b.workspaceId, v.messageId, readBack({ ...CLEANING, phone: "0559876543" }));
      expect((await conversationOf(v.conversationId)).appointmentDraft).toEqual({ phoneAsks: 1 });
      expect((await lastAi(v.conversationId)).body).toBe(PHONE_UNCLEAR);
    });

    test("a second unusable number in a row → the 'couldn't record' handoff, no request", async () => {
      const b = await business("CLINIC");
      const v = await visitor(b, "أبغى موعد تنظيف الخميس العصر، رقمي 5346092441");
      await turn(b.workspaceId, v.messageId, readBackOn("5346092441"));
      const again = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "قلت لك 5346092441" });
      expect(await turn(b.workspaceId, again.id, readBackOn("5346092441"))).toBe("HANDOFF");
      await expectNotRecordedHandoff(v.conversationId, "طلب موعداً ولم يكتمل تسجيله.");
      expect(await requestsOf(v.contactId)).toEqual([]);
    });

    test("WhatsApp customer (has a phone) → never asked: the draft is stored with no callback phone", async () => {
      const { ask } = await clinicOnWhatsApp();
      const m = await ask();
      expect((await conversationOf(m.conversationId)).appointmentDraft).toMatchObject({ service: "تنظيف", phone: null });
    });
  });

  test("final review I-1: a phone typed with spaces in Arabic-Indic digits can be read back as 0501234567 (not GUARD_BLOCKED)", async () => {
    const b = await business("CLINIC");
    const v = await visitor(b, "أبغى موعد تنظيف الخميس العصر، رقمي ٠٥٠ ١٢٣ ٤٥٦٧");
    const reply = clinicReply(answer("أسجل لك طلب تنظيف الخميس العصر على الرقم 0501234567، موافق؟"), { draft: { ...CLEANING, phone: "0501234567" } });
    expect(await turn(b.workspaceId, v.messageId, reply)).toBe("ANSWERED");
    expect((await conversationOf(v.conversationId)).appointmentDraft).toMatchObject({ phone: "+966501234567" });
  });

  test("final review I-2: a yes long after a recorded request (no read-back) → not recorded, 'wants to change' handoff, request unchanged", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    await t.say("إيه", yes);
    await t.say("كم سعر التبييض؟", clinicReply(answer("أبشر، أسأل لك")));
    const change = await t.say("غيّره للأحد", clinicReply(answer("تمام، عدّلت طلبك للأحد"), { confirmed: true }));
    expect(change.outcome).toBe("HANDOFF");
    await expectNotRecordedHandoff(change.conversationId, "يريد تعديل طلب موعد.");
    const [request] = await requestsOf(change.contactId);
    expect(request.preferredTimeText).toBe("الخميس العصر");
  });

  test("final review I-3: 'yes, but change the time' (a different draft with the yes) → not recorded", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    const changed = await t.say(
      "إيه بس خلها الأحد الصبح",
      clinicReply(answer("تمام سجلت طلبك الأحد الصبح"), { draft: { ...CLEANING, preferredTime: "الأحد الصبح" }, confirmed: true }),
    );
    expect(changed.outcome).toBe("HANDOFF");
    expect(await requestsOf(changed.contactId)).toEqual([]);
  });

  test("final review I-3: the same draft repeated with the yes (spacing aside) → recorded", async () => {
    const u = await clinicOnWhatsApp();
    await u.ask();
    const same = await u.say("إيه", clinicReply(answer("تمام"), { draft: { ...CLEANING, preferredTime: " الخميس  العصر " }, confirmed: true }));
    expect(same.outcome).toBe("ANSWERED");
    expect(await requestsOf(same.contactId)).toHaveLength(1);
  });

  describe("out of hours", () => {
    const day = { open: "09:00", close: "19:00" };
    const week = { ...EMPTY_HOURS, sun: [day], mon: [day], tue: [day], wed: [day], thu: [day] };
    const at = (local: string) => new Date(`${local}:00+03:00`);

    test("Web Chat, Saturday 23:00 (opening Sunday 09:00) → the line says tomorrow; no notice, no flag", async () => {
      const b = await business("CLINIC");
      await saveAgentProfile(b.owner, { businessDescription: "", openingHours: week, alwaysOpen: false });
      const night = at("2026-12-19T23:00");
      const v = await visitor(b, "أبغى موعد تنظيف، رقمي 0501234567");
      await turn(b.workspaceId, v.messageId, readBack({ ...CLEANING, phone: "0501234567" }), night);
      const ok = await postVisitorMessage(b.scope, v.token, { clientMessageId: randomUUID(), body: "إيه" });
      expect(await turn(b.workspaceId, ok.id, yes, new Date(night.getTime() + 60_000))).toBe("ANSWERED");

      expect((await lastAi(v.conversationId)).body).toBe("تمام\nوسيتواصل معك الفريق لتأكيد الموعد غداً الساعة 9:00 صباحاً.");
      const c = await conversationOf(v.conversationId);
      expect([c.closedNoticeUntil, c.needsHuman]).toEqual([null, false]);
      expect(await requestsOf(v.contactId)).toHaveLength(1);
    });

    test("WhatsApp, Thursday 23:00: the window closes before Sunday's opening → the expired line, windowExpired", async () => {
      const t = await clinicOnWhatsApp();
      await saveAgentProfile(t.b.owner, { businessDescription: "", openingHours: week, alwaysOpen: false });
      const night = at("2026-12-17T23:00");
      await t.ask(readBack(), night);
      const y = await t.say("إيه", yes, new Date(night.getTime() + 60_000));
      expect(y.outcome).toBe("ANSWERED");
      expect((await lastAi(y.conversationId)).body).toBe("تمام\nإذا لم يصلك تأكيد، فراسلنا يوم الأحد الساعة 9:00 صباحاً.");
      const [request] = await requestsOf(y.contactId);
      expect(request.windowExpired).toBe(true);
    });
  });

  test("a yes with a HANDOFF MEDICAL outcome → recorded; the handoff text + emergency line, no appointment line", async () => {
    const t = await clinicOnWhatsApp();
    await t.ask();
    const y = await t.say("إيه، وعندي ألم شديد", clinicReply(handoff("بيتواصل معك أحد من الفريق", "MEDICAL"), { confirmed: true }));
    expect(y.outcome).toBe("HANDOFF");
    expect(await requestsOf(y.contactId)).toHaveLength(1);
    expect((await lastAi(y.conversationId)).body).toBe(`بيتواصل معك أحد من الفريق\n\n${EMERGENCY}`);
    expect((await conversationOf(y.conversationId)).needsHumanReason).toBe("MEDICAL");
  });

  test("a yes with no draft inside a MEDICAL handoff → the medical reply and emergency line stay; the code summary", async () => {
    const t = await clinicOnWhatsApp();
    const y = await t.say("إيه، وعندي ألم شديد", clinicReply(handoff("بيتواصل معك أحد من الفريق", "MEDICAL"), { confirmed: true }));
    expect(y.outcome).toBe("HANDOFF");
    expect(await requestsOf(y.contactId)).toEqual([]);
    expect((await lastAi(y.conversationId)).body).toBe(`بيتواصل معك أحد من الفريق\n\n${EMERGENCY}`);
    const c = await conversationOf(y.conversationId);
    expect([c.needsHumanReason, c.agentPaused, c.handoffSummary]).toEqual(["MEDICAL", true, "طلب موعداً ولم يكتمل تسجيله."]);
  });

  test("a GENERAL workspace whose model sends appointmentConfirmed → nothing", async () => {
    const b = await business("GENERAL");
    const v = await visitor(b, "إيه");
    expect(await turn(b.workspaceId, v.messageId, { ...answer("تمام"), facts: { need: null, preferredTime: null }, summary: null, appointmentConfirmed: true })).toBe("ANSWERED");
    expect(await requestsOf(v.contactId)).toEqual([]);
    expect((await lastAi(v.conversationId)).body).toBe("تمام");
    expect((await conversationOf(v.conversationId)).needsHuman).toBe(false);
  });
});
