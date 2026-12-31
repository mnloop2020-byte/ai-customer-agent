import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import { reassure } from "@/modules/agent/reassure";
import { fixedReply } from "@/modules/agent/replies";
import { saveAgentProfile, setAgentEnabled } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { markConversationRead } from "@/modules/inbox/read-state";
import { resumeAgent, sendStaffMessage } from "@/modules/messaging/staff";
import { postVisitorMessage, resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { considerAlert } from "@/modules/notifications/consider";
import { markWatched } from "@/modules/notifications/watch";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { runSweep } from "@/modules/whatsapp/sweep";
import { flagUndeliveredAgentReplyInTx } from "@/modules/whatsapp/undelivered";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel, handoff, unknown } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { fakeWhatsApp, wamid } from "../helpers/whatsapp";

const originalKey = env.OPENROUTER_API_KEY;
const MIN = 60_000;
const STILL_WAITING = "ما زال ينتظر رداً";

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

async function business(prefix = "a", template: "GENERAL" | "CLINIC" = "GENERAL") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template });
  const { workspaceId } = await requireWorkspaceContext(owner.headers);
  const org = await prisma.organization.update({ where: { id: workspaceId }, data: { webChatEnabled: true } });
  await enableAgent(owner.headers);
  return { owner: owner.headers, workspaceId, slug: org.slug, scope: (await resolvePublicChat(org.slug)) as PublicChatScope };
}
type Business = Awaited<ReturnType<typeof business>>;

const PERSON = handoff("سيكمل معك أحد من الفريق", "CUSTOMER_REQUEST");
const turn = (b: Business, messageId: string, reply: object, now: Date) =>
  runAgentTurn({ workspaceId: b.workspaceId, triggerMessageId: messageId }, { model: fakeModel(() => reply), now: () => now });

/** A Web Chat customer handed off at `now`. */
async function handedOff(b: Business, over: { now?: Date; reply?: object; body?: string } = {}) {
  const now = over.now ?? new Date();
  const { token, message } = await startVisitorChat(b.scope, {
    token: null, name: "سارة", clientMessageId: randomUUID(), body: over.body ?? "أريد موظفاً", ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  clearAfter();
  const { conversationId } = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
  await turn(b, message.id, over.reply ?? PERSON, now);
  clearMemoryOutbox();
  return { token, messageId: message.id, conversationId, now, after: (minutes: number) => new Date(now.getTime() + minutes * MIN) };
}

async function whatsappHandedOff(b: Business, now = new Date()) {
  await linkWhatsAppNumber({ workspaceSlug: b.slug, phoneNumberId: "pn-1", wabaId: "waba-1", displayPhoneNumber: "+90 212 000 0000" });
  const scope = (await resolveWhatsAppNumber("pn-1")) as WhatsAppScope;
  const send = async (text: string) => {
    const received = await receiveMessage(scope, {
      kind: "message", phoneNumberId: "pn-1", wamid: wamid(), timestamp: now, bsuid: null, phone: "966500000001", profileName: "سارة", contentType: "TEXT", text, media: null,
    });
    clearAfter();
    return prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { id: true, conversationId: true } });
  };
  const first = await send("أريد موظفاً");
  await turn(b, first.id, PERSON, now);
  clearMemoryOutbox();
  return { conversationId: first.conversationId, send };
}

const sweep = (now: Date) => runSweep({ model: null, client: null, now: () => now });
const conversationOf = (id: string) => prisma.conversation.findUniqueOrThrow({ where: { id } });
const aiTexts = async (conversationId: string) =>
  (await prisma.message.findMany({ where: { conversationId, senderType: "AI" }, orderBy: { seq: "asc" } })).map((m) => m.body);
const TEXT = fixedReply("ar", "stillWaiting");

describe("the reassurance after a hand-off", () => {
  test("nothing after 9 minutes; after 10 one message and an alert to the team; never a second one", async () => {
    const b = await business();
    const h = await handedOff(b);
    expect(await sweep(h.after(9))).toMatchObject({ reassured: 0 });
    expect(await sweep(h.after(10))).toMatchObject({ reassured: 1 });
    expect(await aiTexts(h.conversationId)).toEqual(["سيكمل معك أحد من الفريق", TEXT]);
    expect(getMemoryOutbox()).toHaveLength(1);
    expect(getMemoryOutbox()[0].text).toContain(STILL_WAITING);
    expect(await sweep(h.after(11))).toMatchObject({ reassured: 0 });
    expect(await sweep(h.after(60))).toMatchObject({ reassured: 0 });
    expect(await aiTexts(h.conversationId)).toHaveLength(2);
    const c = await conversationOf(h.conversationId);
    expect([c.needsHuman, c.agentPaused, c.reassureAt]).toEqual([true, false, null]);
  });

  test("the text has no number and no promised time", () => {
    for (const locale of ["ar", "en"] as const) expect(fixedReply(locale, "stillWaiting")).not.toMatch(/\d/);
  });

  test("a message nobody answered stays 'awaiting reply'", async () => {
    const b = await business();
    const h = await handedOff(b, { reply: unknown("سأتأكد من الفريق", "مواقف؟") });
    const again = await postVisitorMessage(b.scope, h.token, { clientMessageId: randomUUID(), body: "وعندكم واي فاي؟" });
    await turn(b, again.id, unknown("سأتأكد", "واي فاي؟"), h.now);
    await sweep(h.after(10));
    expect((await aiTexts(h.conversationId)).at(-1)).toBe(TEXT);
    expect((await conversationOf(h.conversationId)).awaitingReply).toBe(true);
  });

  test("the team is reminded although the first alert is pending or was already read", async () => {
    const b = await business();
    const pending = await handedOff(b);
    expect(await considerAlert({ workspaceId: b.workspaceId, triggerMessageId: pending.messageId })).toBe("sent");
    const read = await handedOff(b);
    await markConversationRead(b.owner, read.conversationId, (await conversationOf(read.conversationId)).lastSeq, { attended: true });
    clearMemoryOutbox();
    expect(await sweep(read.after(11))).toMatchObject({ reassured: 2 });
    expect(getMemoryOutbox()).toHaveLength(2);
  });

  test("staff replied or resumed first → nothing, also when that happens after the sweep found the row", async () => {
    const b = await business();
    const replied = await handedOff(b);
    await sendStaffMessage(b.owner, replied.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    const resumed = await handedOff(b);
    await resumeAgent(b.owner, resumed.conversationId);
    for (const h of [replied, resumed]) {
      expect(await reassure({ workspaceId: b.workspaceId, conversationId: h.conversationId }, { now: () => h.after(30) })).toBeNull();
      expect(await aiTexts(h.conversationId)).toHaveLength(1);
    }
    expect(getMemoryOutbox()).toHaveLength(0);
  });

  test("someone has the conversation open → waits; sent once nobody does", async () => {
    const b = await business();
    const h = await handedOff(b);
    await markWatched(b.workspaceId, h.conversationId);
    expect(await sweep(h.after(10))).toMatchObject({ reassured: 0 });
    await resetRedis();
    expect(await sweep(h.after(12))).toMatchObject({ reassured: 1 });
  });

  test("medical: sent too, and the agent stays paused", async () => {
    const b = await business("a", "CLINIC");
    const h = await handedOff(b, { reply: handoff("سيساعدك الفريق", "MEDICAL") });
    expect(await sweep(h.after(10))).toMatchObject({ reassured: 1 });
    expect((await conversationOf(h.conversationId)).agentPaused).toBe(true);
  });

  test("agent turned off → dropped", async () => {
    const b = await business();
    const h = await handedOff(b);
    await setAgentEnabled(b.owner, false);
    expect(await reassure({ workspaceId: b.workspaceId, conversationId: h.conversationId }, { now: () => h.after(10) })).toBe("dropped");
    expect((await conversationOf(h.conversationId)).reassureAt).toBeNull();
    expect(await aiTexts(h.conversationId)).toHaveLength(1);
  });

  test("an English customer gets the English text", async () => {
    const b = await business();
    const h = await handedOff(b, { body: "I want a person" });
    await sweep(h.after(10));
    expect((await aiTexts(h.conversationId)).at(-1)).toBe(fixedReply("en", "stillWaiting"));
  });

  test("only the workspace whose customer is waiting", async () => {
    const [a, b] = [await business("a"), await business("b")];
    const waiting = await handedOff(a);
    const answered = await handedOff(b, { reply: answer("أهلاً") });
    expect(await sweep(waiting.after(11))).toMatchObject({ reassured: 1 });
    expect(await aiTexts(answered.conversationId)).toEqual(["أهلاً"]);
    expect(await reassure({ workspaceId: b.workspaceId, conversationId: waiting.conversationId }, { now: () => waiting.after(11) })).toBeNull();
  });

  test("a more serious hand-off counts from its own time", async () => {
    const b = await business("a", "CLINIC");
    const h = await handedOff(b);
    const pain = await postVisitorMessage(b.scope, h.token, { clientMessageId: randomUUID(), body: "عندي ألم" });
    await turn(b, pain.id, handoff("سيساعدك الفريق", "MEDICAL"), h.after(5));
    expect(await sweep(h.after(10))).toMatchObject({ reassured: 0 });
    expect(await sweep(h.after(15))).toMatchObject({ reassured: 1 });
  });
});

describe("out of hours", () => {
  const at = (local: string) => new Date(`${local}:00+03:00`); // 2026-12-16 is a Wednesday
  const DAY = { open: "09:00", close: "19:00" };
  async function withHours() {
    const b = await business();
    await prisma.organization.update({ where: { id: b.workspaceId }, data: { timezone: "Asia/Riyadh" } });
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: { ...EMPTY_HOURS, wed: [DAY], thu: [DAY] }, alwaysOpen: false });
    return b;
  }

  test("a night hand-off: silent all night, sent one hour after opening", async () => {
    const b = await withHours();
    const h = await handedOff(b, { now: at("2026-12-16T23:00") });
    for (const time of ["2026-12-16T23:30", "2026-12-17T09:30"]) expect(await sweep(at(time))).toMatchObject({ reassured: 0 });
    expect(await sweep(at("2026-12-17T10:00"))).toMatchObject({ reassured: 1 });
    expect(await aiTexts(h.conversationId)).toHaveLength(2);
  });

  test("due when the business has just closed → moved to one hour after the next opening", async () => {
    const b = await withHours();
    const h = await handedOff(b, { now: at("2026-12-16T18:25") });
    expect(await sweep(at("2026-12-16T18:35"))).toMatchObject({ reassured: 0 });
    expect((await conversationOf(h.conversationId)).reassureAt).toEqual(at("2026-12-17T10:00"));
    expect(getMemoryOutbox()).toHaveLength(0);
  });
});

describe("WhatsApp and appointments", () => {
  test("sent through the outbox", async () => {
    const b = await business();
    const w = await whatsappHandedOff(b);
    const client = fakeWhatsApp();
    await runSweep({ model: null, client, now: () => new Date(Date.now() + 11 * MIN) });
    const last = await prisma.message.findFirstOrThrow({ where: { conversationId: w.conversationId }, orderBy: { seq: "desc" } });
    expect(last).toMatchObject({ body: TEXT, status: "SENT", senderType: "AI" });
  });

  test("the 24-hour window has closed → only the team is reminded", async () => {
    const b = await business();
    const w = await whatsappHandedOff(b);
    const input = { workspaceId: b.workspaceId, conversationId: w.conversationId };
    expect(await reassure(input, { now: () => new Date(Date.now() + 25 * 60 * MIN) })).toBe("alert_only");
    expect(await aiTexts(w.conversationId)).toHaveLength(1);
    expect(getMemoryOutbox()).toHaveLength(1);
    expect((await conversationOf(w.conversationId)).reassureAt).toBeNull();
  });

  test("an appointment waits for the customer's yes → only the team is reminded, and the yes is recorded", async () => {
    const b = await business("a", "CLINIC");
    const w = await whatsappHandedOff(b);
    const extras = { appointmentDraft: null, appointmentConfirmed: false, summary: null };
    const ask = await w.send("أبغى تنظيف الخميس العصر");
    await turn(b, ask.id, { ...answer("أسجل لك تنظيف الخميس العصر، موافق؟"), ...extras, appointmentDraft: { service: "تنظيف", preferredTime: "الخميس العصر", phone: null } }, new Date());
    const input = { workspaceId: b.workspaceId, conversationId: w.conversationId };
    expect(await reassure(input, { now: () => new Date(Date.now() + 11 * MIN) })).toBe("alert_only");
    const yes = await w.send("نعم");
    await turn(b, yes.id, { ...answer("تمام"), ...extras, appointmentConfirmed: true }, new Date());
    expect(await prisma.appointmentRequest.count({ where: { status: "PENDING", source: "AGENT" } })).toBe(1);
  });

  test("an undelivered agent reply cancels it", async () => {
    const b = await business();
    const w = await whatsappHandedOff(b);
    await scopedDb({ workspaceId: b.workspaceId }).$transaction((tx) => flagUndeliveredAgentReplyInTx(tx, b.workspaceId, w.conversationId));
    expect((await conversationOf(w.conversationId)).reassureAt).toBeNull();
  });
});
