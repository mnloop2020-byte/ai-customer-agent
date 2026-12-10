import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { linkWhatsAppNumber } from "@/modules/whatsapp/numbers";
import { drainConversation, drainDue, retryFailedMessage } from "@/modules/whatsapp/outbox";
import { processWebhook } from "@/modules/whatsapp/webhook";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter, pendingAfter } from "../helpers/after-queue";
import { signUpVerified } from "../helpers/auth";
import { fakeWhatsApp, signedText, TEST_APP_SECRET, type Sender } from "../helpers/whatsapp";

const ahmad: Sender = { phone: "966501234567", bsuid: "SA.ahmad0001", name: "أحمد" };

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearAfter();
  clearMemoryOutbox();
});

afterEach(() => clearAfter());

afterAll(async () => {
  await redis.quit();
});

/** A workspace with a linked number and one customer who wrote once (window open). */
async function chat(opts: { label?: string; phoneNumberId?: string; sender?: Sender; slug?: string; workspaceId?: string } = {}) {
  const phoneNumberId = opts.phoneNumberId ?? "1001";
  let workspaceId = opts.workspaceId;
  let slug = opts.slug;
  if (!workspaceId || !slug) {
    workspaceId = randomUUID();
    slug = `${opts.label ?? "a"}-${workspaceId.slice(0, 8)}`;
    await prisma.organization.create({ data: { id: workspaceId, name: "ws", slug } });
  }
  await linkWhatsAppNumber({ workspaceSlug: slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  await processWebhook(...signedText(phoneNumberId, opts.sender ?? ahmad, "مرحبا", { id: `wamid.IN.${phoneNumberId}.1` }), { appSecret: TEST_APP_SECRET });
  clearAfter(); // the agent turn the webhook scheduled is not part of these tests
  const conversation = await prisma.conversation.findFirstOrThrow({ where: { workspaceId } });
  return { workspaceId, conversationId: conversation.id, phoneNumberId, db: scopedDb({ workspaceId }) };
}

type Chat = Awaited<ReturnType<typeof chat>>;

async function queue(c: Chat, body: string, senderType: "AI" | "USER" = "AI") {
  return c.db.$transaction((tx) =>
    appendMessageInTx(tx, c.conversationId, {
      direction: "OUTBOUND",
      senderType,
      ...(senderType === "USER" ? { senderUserId: "user-1" } : {}),
      body,
      status: "PENDING",
    }),
  );
}

const row = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("WhatsApp outbox", () => {
  test("PENDING message → sent once, SENT with wamid, then markRead on the latest inbound wamid", async () => {
    const c = await chat();
    await processWebhook(...signedText("1001", ahmad, "ثانية", { id: "wamid.IN.1001.2" }), { appSecret: TEST_APP_SECRET });
    clearAfter();
    const reply = await queue(c, "الشقة متاحة");
    const wa = fakeWhatsApp([{ ok: true, wamid: "wamid.OUT.1" }]);

    expect(await drainConversation(c.workspaceId, c.conversationId, { client: wa })).toBe(1);
    expect(wa.sent).toEqual([{ phoneNumberId: "1001", to: { phone: "+966501234567" }, body: "الشقة متاحة" }]);
    expect(await row(reply.id)).toMatchObject({ status: "SENT", providerMessageId: "wamid.OUT.1", claimedUntil: null, nextAttemptAt: null, failureCode: null });
    expect(wa.reads).toEqual(["wamid.IN.1001.2"]);

    expect(await drainConversation(c.workspaceId, c.conversationId, { client: wa })).toBe(0); // nothing left
    expect(wa.sent).toHaveLength(1);
  });

  test("two concurrent drains of one conversation → each message sent once, in seq order", async () => {
    const c = await chat();
    for (const body of ["1", "2", "3"]) await queue(c, body);
    const wa = fakeWhatsApp();

    const counts = await Promise.all([
      drainConversation(c.workspaceId, c.conversationId, { client: wa }),
      drainConversation(c.workspaceId, c.conversationId, { client: wa }),
    ]);
    expect(counts[0] + counts[1]).toBe(3);
    expect(wa.sent.map((s) => s.body)).toEqual(["1", "2", "3"]);
    expect(await prisma.message.count({ where: { workspaceId: c.workspaceId, status: "SENT" } })).toBe(3);
  });

  test("a drain that runs while another is mid-send sends nothing (deterministic)", async () => {
    const c = await chat();
    for (const body of ["1", "2", "3"]) await queue(c, body);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const firstSendStarted = new Promise<void>((resolve) => (started = resolve));
    const wa = fakeWhatsApp([], {
      beforeFirstSend: async () => {
        started();
        await gate;
      },
    });

    const first = drainConversation(c.workspaceId, c.conversationId, { client: wa });
    await firstSendStarted; // message 1 is claimed and on its way
    expect(await drainConversation(c.workspaceId, c.conversationId, { client: wa })).toBe(0); // e.g. the sweep
    release();
    expect(await first).toBe(3);
    expect(wa.sent.map((s) => s.body)).toEqual(["1", "2", "3"]);
  });

  test("an earlier PENDING message blocks a later one until it is sent or FAILED", async () => {
    const c = await chat();
    const first = await queue(c, "أولى");
    const second = await queue(c, "ثانية", "USER");
    const t0 = new Date();
    const wa = fakeWhatsApp([{ ok: false, retryable: true, code: "network" }]);

    await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => t0 });
    expect(wa.sent.map((s) => s.body)).toEqual(["أولى"]);
    expect(await row(second.id)).toMatchObject({ status: "PENDING", sendAttempts: 0 });

    await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => new Date(t0.getTime() + 10_000) });
    expect(wa.sent).toHaveLength(1); // first not due yet, so second still waits

    await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => new Date(t0.getTime() + 31_000) });
    expect(wa.sent.map((s) => s.body)).toEqual(["أولى", "أولى", "ثانية"]);
    expect([(await row(first.id)).status, (await row(second.id)).status]).toEqual(["SENT", "SENT"]);

    // A permanent failure releases the queue at once.
    const third = await queue(c, "ثالثة");
    const fourth = await queue(c, "رابعة");
    const wa2 = fakeWhatsApp([{ ok: false, retryable: false, code: "131026" }]);
    await drainConversation(c.workspaceId, c.conversationId, { client: wa2 });
    expect([(await row(third.id)).status, (await row(fourth.id)).status]).toEqual(["FAILED", "SENT"]);
  });

  test("retryable failure → attempts 1, nextAttemptAt +30 s; fifth failure → FAILED RETRIES_EXHAUSTED", async () => {
    const c = await chat();
    const msg = await queue(c, "رد");
    const fail = { ok: false as const, retryable: true, code: "130429" };
    const wa = fakeWhatsApp([fail, fail, fail, fail, fail]);
    let now = new Date();

    const expectedBackoff = [30, 60, 120, 300];
    for (const [i, seconds] of expectedBackoff.entries()) {
      await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => now });
      const stored = await row(msg.id);
      expect(stored).toMatchObject({ status: "PENDING", sendAttempts: i + 1, claimedUntil: null, failureCode: "130429" });
      expect(stored.nextAttemptAt?.getTime()).toBe(now.getTime() + seconds * 1000);
      now = stored.nextAttemptAt as Date;
    }
    await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => now });
    expect(await row(msg.id)).toMatchObject({ status: "FAILED", sendAttempts: 5, failureCode: "RETRIES_EXHAUSTED", claimedUntil: null });
    expect(wa.sent).toHaveLength(5);
    expect(wa.reads).toEqual([]);
  });

  test("permanent failure → FAILED with its code, no markRead", async () => {
    const c = await chat();
    const msg = await queue(c, "رد");
    const wa = fakeWhatsApp([{ ok: false, retryable: false, code: "131030" }]);
    expect(await drainConversation(c.workspaceId, c.conversationId, { client: wa })).toBe(0);
    expect(await row(msg.id)).toMatchObject({ status: "FAILED", failureCode: "131030", sendAttempts: 1, claimedUntil: null });
    expect(wa.reads).toEqual([]);
  });

  test("window closed before send → FAILED WINDOW_CLOSED, client not called", async () => {
    const c = await chat();
    const msg = await queue(c, "متأخر");
    const wa = fakeWhatsApp();
    const later = new Date(Date.now() + 24 * 3600e3);
    await drainConversation(c.workspaceId, c.conversationId, { client: wa, now: () => later });
    expect(await row(msg.id)).toMatchObject({ status: "FAILED", failureCode: "WINDOW_CLOSED" });
    expect(wa.sent).toEqual([]);
  });

  test("BSUID-only contact → sent with { bsuid }", async () => {
    const c = await chat({ sender: { bsuid: "SA.hidden01", name: "مستخدم" } });
    await queue(c, "أهلاً");
    const wa = fakeWhatsApp();
    await drainConversation(c.workspaceId, c.conversationId, { client: wa });
    expect(wa.sent[0].to).toEqual({ bsuid: "SA.hidden01" });
  });

  test("customer changed number (same WhatsApp account) → the reply goes to the number they last wrote from", async () => {
    const c = await chat();
    await processWebhook(...signedText("1001", { ...ahmad, phone: "966509999999" }, "رقمي الجديد", { id: "wamid.IN.1001.new" }), {
      appSecret: TEST_APP_SECRET,
    });
    clearAfter();
    await queue(c, "أهلاً");
    const wa = fakeWhatsApp();
    await drainConversation(c.workspaceId, c.conversationId, { client: wa });
    expect(wa.sent[0].to).toEqual({ phone: "+966509999999" });
  });

  test("a phone staff typed on a contact who never wrote from it is not used; the WhatsApp account is", async () => {
    const c = await chat({ sender: { bsuid: "SA.hidden02", name: "مستخدم" } });
    const contactId = (await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } })).contactId;
    await prisma.contactIdentity.create({
      data: { workspaceId: c.workspaceId, contactId, kind: "PHONE", value: "+966507777777", source: "MANUAL" },
    });
    await queue(c, "أهلاً");
    const wa = fakeWhatsApp();
    await drainConversation(c.workspaceId, c.conversationId, { client: wa });
    expect(wa.sent[0].to).toEqual({ bsuid: "SA.hidden02" });
  });

  test("an agent reply that cannot be sent → the conversation awaits a reply, needs a person, agent paused, team alerted", async () => {
    const c = await chat();
    const msg = await queue(c, "رد الوكيل");
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } })).awaitingReply).toBe(false);
    const wa = fakeWhatsApp([{ ok: false, retryable: false, code: "190" }]); // e.g. the access token expired

    await drainConversation(c.workspaceId, c.conversationId, { client: wa });
    expect(await row(msg.id)).toMatchObject({ status: "FAILED", failureCode: "190" });
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect([conv.awaitingReply, conv.needsHuman, conv.needsHumanReason, conv.agentPaused]).toEqual([true, true, "AGENT_ERROR", true]);
    expect(conv.alertPendingSince).not.toBeNull();
    expect(conv.needsHumanWhileClosed).toBe(false); // no schedule: never "closed"
  });

  test("an undelivered agent reply while closed also marks «arrived after hours» (Part 4c)", async () => {
    const c = await chat();
    // A holiday around today, so "closed" holds whatever the real time is.
    const day = (offset: number) => new Date(Date.now() + offset * 24 * 3600_000).toISOString().slice(0, 10);
    await prisma.agentSettings.create({ data: { workspaceId: c.workspaceId, alwaysOpen: true } });
    await prisma.closure.create({
      data: { workspaceId: c.workspaceId, name: "إجازة", startDate: new Date(day(-2)), endDate: new Date(day(2)) },
    });
    await queue(c, "رد الوكيل");
    await drainConversation(c.workspaceId, c.conversationId, { client: fakeWhatsApp([{ ok: false, retryable: false, code: "190" }]) });
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect([conv.needsHuman, conv.agentPaused, conv.needsHumanWhileClosed]).toEqual([true, true, true]);
  });

  test("an agent reply failing on a closed window is flagged the same way; a failed staff reply changes no flags", async () => {
    const c = await chat();
    const ai = await queue(c, "رد الوكيل");
    const later = new Date(Date.now() + 25 * 3600_000);
    await drainConversation(c.workspaceId, c.conversationId, { client: fakeWhatsApp(), now: () => later });
    expect(await row(ai.id)).toMatchObject({ status: "FAILED", failureCode: "WINDOW_CLOSED" });
    let conv = await prisma.conversation.findUniqueOrThrow({ where: { id: c.conversationId } });
    expect([conv.awaitingReply, conv.needsHuman, conv.agentPaused]).toEqual([true, true, true]);

    const d = await chat({ label: "b", phoneNumberId: "2002" });
    const staff = await queue(d, "رد الموظف", "USER");
    await drainConversation(d.workspaceId, d.conversationId, { client: fakeWhatsApp([{ ok: false, retryable: false, code: "131026" }]) });
    expect(await row(staff.id)).toMatchObject({ status: "FAILED", failureCode: "131026" });
    conv = await prisma.conversation.findUniqueOrThrow({ where: { id: d.conversationId } });
    expect([conv.awaitingReply, conv.needsHuman, conv.agentPaused]).toEqual([false, false, false]);
  });

  test("client not configured → messages stay PENDING, nothing throws", async () => {
    const c = await chat();
    const msg = await queue(c, "رد");
    expect(await drainConversation(c.workspaceId, c.conversationId, { client: null })).toBe(0);
    expect(await drainConversation(c.workspaceId, c.conversationId)).toBe(0); // .env.test: not configured
    expect(await drainDue()).toBe(0);
    expect(await row(msg.id)).toMatchObject({ status: "PENDING", sendAttempts: 0, claimedUntil: null });
  });

  test("drainDue sends the due PENDING messages of every workspace, and skips ones not yet due", async () => {
    const a = await chat({ label: "a", phoneNumberId: "1001" });
    const b = await chat({ label: "b", phoneNumberId: "2002" });
    await queue(a, "إلى أ");
    await queue(b, "إلى ب");
    const later = await queue(b, "لاحقاً");
    await prisma.message.update({ where: { id: later.id }, data: { nextAttemptAt: new Date(Date.now() + 60_000) } });
    const wa = fakeWhatsApp();

    expect(await drainDue({ client: wa })).toBe(2);
    expect(wa.sent.map((s) => [s.phoneNumberId, s.body]).sort()).toEqual([["1001", "إلى أ"], ["2002", "إلى ب"]]);
    expect((await row(later.id)).status).toBe("PENDING");
  });
});

describe("staff retry of a failed message", () => {
  async function staffChat() {
    const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
    await createWorkspace(owner.headers, { name: "دار السكن", template: "GENERAL" });
    const ctx = await requireWorkspaceContext(owner.headers);
    const { slug } = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
    const c = await chat({ workspaceId: ctx.workspaceId, slug });
    return { ...c, headers: owner.headers, userId: ctx.userId };
  }

  test("retryFailedMessage: staff FAILED → PENDING and sent; agent message or closed window → VALIDATION; other workspace → NOT_FOUND", async () => {
    const c = await staffChat();
    const staffMsg = await queue(c, "رد الموظف", "USER");
    const agentMsg = await queue(c, "رد الوكيل", "AI");
    await drainConversation(c.workspaceId, c.conversationId, {
      client: fakeWhatsApp([
        { ok: false, retryable: false, code: "131000x" },
        { ok: false, retryable: false, code: "131000x" },
      ]),
    });
    expect([(await row(staffMsg.id)).status, (await row(agentMsg.id)).status]).toEqual(["FAILED", "FAILED"]);

    await expectAppError(retryFailedMessage(c.headers, agentMsg.id), "VALIDATION");

    await retryFailedMessage(c.headers, staffMsg.id);
    expect(await row(staffMsg.id)).toMatchObject({ status: "PENDING", sendAttempts: 0, failureCode: null, nextAttemptAt: null });
    expect(pendingAfter()).toBe(1); // a drain is scheduled
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: c.workspaceId, action: "message.retried" } });
    expect(audit).toMatchObject({ actorType: "USER", actorId: c.userId, entityType: "Message", entityId: staffMsg.id });

    const wa = fakeWhatsApp();
    await drainConversation(c.workspaceId, c.conversationId, { client: wa });
    expect(wa.sent.map((s) => s.body)).toEqual(["رد الموظف"]);
    expect((await row(staffMsg.id)).status).toBe("SENT");

    await expectAppError(retryFailedMessage(c.headers, staffMsg.id), "VALIDATION"); // not FAILED any more

    // Window closed → VALIDATION, nothing changes.
    const again = await queue(c, "مرة أخرى", "USER");
    await drainConversation(c.workspaceId, c.conversationId, { client: fakeWhatsApp([{ ok: false, retryable: false, code: "131026" }]) });
    await prisma.conversation.update({ where: { id: c.conversationId }, data: { lastInboundAt: new Date(Date.now() - 25 * 3600e3) } });
    await expectAppError(retryFailedMessage(c.headers, again.id), "VALIDATION");
    expect((await row(again.id)).status).toBe("FAILED");

    // Another workspace's staff → NOT_FOUND.
    const other = await signUpVerified("other@b.test", undefined, "آخر");
    await createWorkspace(other.headers, { name: "محل آخر", template: "GENERAL" });
    await expectAppError(retryFailedMessage(other.headers, again.id), "NOT_FOUND");
    await expectAppError(retryFailedMessage(c.headers, "not-an-id"), "NOT_FOUND");
  });
});
