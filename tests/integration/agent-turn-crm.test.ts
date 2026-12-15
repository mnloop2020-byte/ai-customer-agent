import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import type { MessageContentType } from "@/generated/prisma/enums";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import { closedText } from "@/modules/agent/closed";
import { saveAgentProfile } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { openLead, updateLeadDetails } from "@/modules/crm/leads";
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
  const { message } = await startVisitorChat(b.scope, { token: null, name: "سارة", clientMessageId: randomUUID(), body, ip: "203.0.113.7" });
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversation: { select: { id: true, contactId: true } } } });
  clearAfter();
  return { messageId: message.id, conversationId: row.conversation.id, contactId: row.conversation.contactId };
}

/** A WhatsApp customer; `voice` stores a caption-less voice note that already has a transcript. */
async function onWhatsApp(workspaceId: string) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId } });
  const phoneNumberId = `pn-${workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: org.slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const scope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  const send = async (contentType: MessageContentType, text: string) => {
    const received = await receiveMessage(scope, {
      kind: "message",
      phoneNumberId,
      wamid: wamid(),
      timestamp: new Date(),
      bsuid: null,
      phone: "966500000001",
      profileName: "سارة",
      contentType,
      text,
      media: null,
    });
    const row = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { conversation: { select: { id: true, contactId: true } } } });
    clearAfter();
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

  test("a GUARD_BLOCKED turn carrying facts → no lead", async () => {
    const b = await business();
    const v = await visitor(b, "أبي شقة للإيجار في الملقا");
    expect(await turn(b.workspaceId, v.messageId, { ...reWith(RENT_FACTS), reply: "الإيجار 999 ريال" })).toBe("GUARD_BLOCKED");
    expect(await leadsOf(v.contactId)).toEqual([]);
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
