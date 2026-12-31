import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { POST } from "@/app/api/internal/sweep/route";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import { saveAgentProfile, setAgentEnabled } from "@/modules/agent/settings";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { sendStaffMessage } from "@/modules/messaging/staff";
import { resolvePublicChat, startVisitorChat, type PublicChatScope } from "@/modules/messaging/visitor";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { runSweep } from "@/modules/whatsapp/sweep";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { answer, enableAgent, fakeModel } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { fakeWhatsApp, wamid } from "../helpers/whatsapp";
import { fakeDownloader, fakeStt, tempStorage } from "../helpers/media";

const originalKey = env.OPENROUTER_API_KEY;
const originalCron = env.CRON_SECRET;
const SECRET = "sweep-secret-0123456789abcdef0123456789";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  clearAfter();
  env.OPENROUTER_API_KEY = "test-key"; // lets the owner enable the agent
});

afterEach(() => {
  env.OPENROUTER_API_KEY = originalKey;
  env.CRON_SECRET = originalCron;
});

afterAll(async () => {
  await redis.quit();
});

const MIN = 60e3;
/** The sweep's clock, `ms` after now: makes the stored messages that much older. */
const later = (ms: number) => () => new Date(Date.now() + ms);

/** A workspace with Web Chat and the agent on, an owner, and a linked WhatsApp number. */
async function business(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template: "GENERAL" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  await createKnowledgeItem(owner.headers, { kind: "SERVICE", title: `تبييض ${prefix}`, price: { amount: "800" } });
  await enableAgent(owner.headers);
  const phoneNumberId = `pn-${prefix}-${ctx.workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: org.slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const waScope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  return { owner: owner.headers, workspaceId: ctx.workspaceId, scope, waScope };
}

/** A visitor's first message, stored with its turn never run (as if the server died right after). */
async function webMessage(scope: PublicChatScope) {
  const { message } = await startVisitorChat(scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body: "كم التبييض؟",
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  clearAfter(); // the lost turn
  clearMemoryOutbox(); // sign-up emails; tests count alert emails only
  const row = await prisma.message.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
  return { messageId: message.id, conversationId: row.conversationId };
}

async function whatsappMessage(scope: WhatsAppScope, phone = "966500000001") {
  const received = await receiveMessage(scope, {
    kind: "message",
    phoneNumberId: scope.phoneNumberId,
    wamid: wamid(),
    timestamp: new Date(),
    bsuid: null,
    phone,
    profileName: "سارة",
    contentType: "TEXT",
    text: "كم التبييض؟",
    media: null,
  });
  clearAfter();
  const row = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { conversationId: true } });
  return { messageId: received!.messageId, conversationId: row.conversationId };
}

/** A caption-less voice note, stored with its turn never run. */
async function voiceNote(scope: WhatsAppScope, mediaId = "ogg-sweep") {
  const received = await receiveMessage(scope, {
    kind: "message",
    phoneNumberId: scope.phoneNumberId,
    wamid: wamid(),
    timestamp: new Date(),
    bsuid: null,
    phone: "966500000002",
    profileName: "سارة",
    contentType: "AUDIO",
    text: "",
    media: { kind: "AUDIO", id: mediaId, mimeType: "audio/ogg; codecs=opus", sha256: null },
  });
  clearAfter();
  const row = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { conversationId: true } });
  const media = await prisma.messageMedia.findFirstOrThrow({ where: { messageId: received!.messageId } });
  return { messageId: received!.messageId, conversationId: row.conversationId, mediaRowId: media.id };
}

const aiReplies = (conversationId: string) => prisma.message.findMany({ where: { conversationId, senderType: "AI" } });
const replyModel = () => fakeModel(() => answer("التبييض بـ 800 ريال"));

describe("runSweep: lost agent turns", () => {
  test("Web Chat message 3 min old with no run → answered once; a second sweep does nothing", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(3 * MIN) })).toMatchObject({ recovered: 1 });
    expect(await aiReplies(m.conversationId)).toHaveLength(1);
    expect(await runSweep({ model, client: null, now: later(4 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 0, media: 0, reassured: 0 });
    expect(await aiReplies(m.conversationId)).toHaveLength(1);
    expect(model.calls).toHaveLength(1);
  });

  test("WhatsApp message 3 min old with no run → answered and the reply sent", async () => {
    const b = await business();
    const m = await whatsappMessage(b.waScope);
    const client = fakeWhatsApp();

    expect(await runSweep({ model: replyModel(), client, now: later(3 * MIN) })).toMatchObject({ sent: 1, recovered: 1 });
    expect(client.sent.map((s) => s.body)).toEqual(["التبييض بـ 800 ريال"]);
    expect((await aiReplies(m.conversationId)).map((r) => r.status)).toEqual(["SENT"]);
  });

  test("message 20 min old, or 1 min old, → untouched", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(1 * MIN) })).toMatchObject({ recovered: 0 });
    expect(await runSweep({ model, client: null, now: later(20 * MIN) })).toMatchObject({ recovered: 0 });
    expect(model.calls).toHaveLength(0);
    expect(await aiReplies(m.conversationId)).toHaveLength(0);
    expect(await prisma.agentRun.count()).toBe(0);
  });

  test("latest message is a staff/AI reply, agent off or paused → untouched; flagged but not paused → answered", async () => {
    const replied = await business("a");
    const r = await webMessage(replied.scope);
    await sendStaffMessage(replied.owner, r.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    await prisma.conversation.update({ where: { id: r.conversationId }, data: { agentPaused: false } });

    const ai = await business("b");
    const a = await webMessage(ai.scope);
    await scopedDb({ workspaceId: ai.workspaceId }).$transaction((tx) =>
      appendMessageInTx(tx, a.conversationId, { direction: "OUTBOUND", senderType: "AI", body: "أهلاً", status: "SENT" }),
    );

    const off = await business("c");
    await webMessage(off.scope);
    await setAgentEnabled(off.owner, false);

    const paused = await business("d");
    const p = await webMessage(paused.scope);
    await prisma.conversation.update({ where: { id: p.conversationId }, data: { agentPaused: true } });

    const needs = await business("e");
    const n = await webMessage(needs.scope);
    await prisma.conversation.update({ where: { id: n.conversationId }, data: { needsHuman: true, needsHumanReason: "AGENT_UNKNOWN" } });

    const model = replyModel();
    expect(await runSweep({ model, client: null, now: later(3 * MIN) })).toMatchObject({ recovered: 1 });
    expect(model.calls).toHaveLength(1);
    expect((await prisma.agentRun.findMany()).map((r) => r.conversationId)).toEqual([n.conversationId]);
  });

  test("run with null outcome older than 5 min → considerAlert, no second reply", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    await prisma.agentRun.create({ data: { workspaceId: b.workspaceId, conversationId: m.conversationId, triggerMessageId: m.messageId } });
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(4 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 0, media: 0, reassured: 0 }); // still running
    expect(await runSweep({ model, client: null, now: later(6 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 1, media: 0, reassured: 0 });
    expect(model.calls).toHaveLength(0);
    expect(await aiReplies(m.conversationId)).toHaveLength(0);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId } })).alertPendingSince).not.toBeNull();
    expect(getMemoryOutbox()).toHaveLength(1); // the owner's alert email
    expect(await runSweep({ model, client: null, now: later(7 * MIN) })).toMatchObject({ alerted: 0 });
  });

  test("customer message 2 h old, no run, unread → one alert, no reply; next sweep → no second alert", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(120 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 1, media: 0, reassured: 0 });
    expect(model.calls).toHaveLength(0);
    expect(await aiReplies(m.conversationId)).toHaveLength(0);
    expect(getMemoryOutbox()).toHaveLength(1);
    expect(await runSweep({ model, client: null, now: later(121 * MIN) })).toMatchObject({ alerted: 0 });
    expect(getMemoryOutbox()).toHaveLength(1);
  });
});

describe("runSweep: lost turns out of hours (Part 4c)", () => {
  // Riyadh. 2026-12-16 is a Wednesday; open sun–thu 09:00–19:00.
  const DAY = { open: "09:00", close: "19:00" };
  const WEEK = { ...EMPTY_HOURS, sun: [DAY], mon: [DAY], tue: [DAY], wed: [DAY], thu: [DAY] };

  /** A lost turn on a paused conversation whose message is 3 minutes old at `now`. */
  async function lostPaused(prefix: string, now: Date) {
    const b = await business(prefix);
    await saveAgentProfile(b.owner, { businessDescription: "", openingHours: WEEK, alwaysOpen: false });
    const m = await webMessage(b.scope);
    await prisma.conversation.update({
      where: { id: m.conversationId },
      data: { agentPaused: true, lastMessageAt: new Date(now.getTime() - 3 * MIN) },
    });
    return { ...b, ...m };
  }

  test("at night: the paused conversation's lost turn sends one closedAck; the next sweep sends nothing", async () => {
    const night = new Date("2026-12-16T23:00:00+03:00");
    const p = await lostPaused("a", night);
    const model = replyModel();
    expect(await runSweep({ model, client: null, now: () => night })).toMatchObject({ recovered: 1 });
    expect(model.calls).toHaveLength(0);
    expect(await prisma.agentRun.findUnique({ where: { triggerMessageId: p.messageId } })).toMatchObject({ outcome: "CLOSED_ACK" });
    expect(await prisma.message.count({ where: { conversationId: p.conversationId, senderType: "AI" } })).toBe(1);
    expect(await runSweep({ model, client: null, now: () => new Date(night.getTime() + MIN) })).toMatchObject({ recovered: 0 });
    expect(await prisma.message.count({ where: { conversationId: p.conversationId, senderType: "AI" } })).toBe(1);
  });

  test("during opening hours: a paused conversation is left alone as before (no run)", async () => {
    const day = new Date("2026-12-16T10:00:00+03:00");
    await lostPaused("a", day);
    expect(await runSweep({ model: replyModel(), client: null, now: () => day })).toMatchObject({ recovered: 0 });
    expect(await prisma.agentRun.count()).toBe(0);
  });

  test("during opening hours: a staff pause older than 24 hours is over, so the lost turn is answered; a newer one is left alone", async () => {
    const day = new Date("2026-12-16T10:00:00+03:00");
    const old = await lostPaused("a", day);
    const recent = await lostPaused("b", day);
    for (const [p, hours] of [[old, 25], [recent, 23]] as const) {
      // Before the customer's message: seq 1 is theirs, so the staff message takes a free lower one.
      await prisma.message.create({
        data: {
          workspaceId: p.workspaceId, conversationId: p.conversationId, seq: 0, direction: "OUTBOUND", senderType: "USER",
          body: "أهلاً", status: "SENT", createdAt: new Date(day.getTime() - hours * 60 * MIN),
        },
      });
    }
    expect(await runSweep({ model: replyModel(), client: null, now: () => day })).toMatchObject({ recovered: 1 });
    expect(await aiReplies(old.conversationId)).toHaveLength(1);
    expect(await aiReplies(recent.conversationId)).toHaveLength(0);
  });
});

describe("runSweep: pending sends", () => {
  test("due PENDING messages of two workspaces are sent", async () => {
    const a = await business("a");
    const b = await business("b");
    const sent: string[] = [];
    for (const w of [a, b]) {
      const m = await whatsappMessage(w.waScope);
      await prisma.agentRun.create({ data: { workspaceId: w.workspaceId, conversationId: m.conversationId, triggerMessageId: m.messageId, outcome: "ANSWERED" } });
      const reply = await scopedDb({ workspaceId: w.workspaceId }).$transaction((tx) =>
        appendMessageInTx(tx, m.conversationId, { direction: "OUTBOUND", senderType: "AI", body: "رد", status: "PENDING" }),
      );
      sent.push(reply.id);
    }
    const client = fakeWhatsApp();

    expect(await runSweep({ model: null, client, now: later(1 * MIN) })).toEqual({ sent: 2, recovered: 0, alerted: 0, media: 0, reassured: 0 });
    expect(client.sent).toHaveLength(2);
    expect((await prisma.message.findMany({ where: { id: { in: sent } } })).map((m) => m.status)).toEqual(["SENT", "SENT"]);
  });
});

describe("runSweep: media (Part 3d)", () => {
  let store: Awaited<ReturnType<typeof tempStorage>>;
  beforeEach(async () => {
    store = await tempStorage();
  });
  afterEach(async () => {
    await store.cleanup();
  });

  test("sweep retries due media and never creates an agent_run or an AI message", async () => {
    const b = await business();
    const v = await voiceNote(b.waScope);
    // An earlier attempt failed; its retry time has come. The message is 20 min old: no lost-turn rerun.
    await prisma.messageMedia.update({ where: { id: v.mediaRowId }, data: { attempts: 1, failureCode: "http_500", nextAttemptAt: new Date() } });
    const downloader = fakeDownloader();
    const stt = fakeStt();
    const model = replyModel();

    const result = await runSweep({ model, client: null, downloader, stt, storage: store.storage, now: later(20 * MIN) });
    expect(result.media).toBe(1);
    expect(await prisma.messageMedia.findUniqueOrThrow({ where: { id: v.mediaRowId } })).toMatchObject({ status: "STORED", transcriptStatus: "DONE" });
    expect(await prisma.agentRun.count({ where: { conversationId: v.conversationId } })).toBe(0);
    expect(await aiReplies(v.conversationId)).toHaveLength(0);
    expect(model.calls).toHaveLength(0);
  });

  test("sweep picks up a never-tried row over 2 minutes old (its turn was lost before preparing)", async () => {
    const b = await business();
    await setAgentEnabled(b.owner, false); // no lost-turn rerun: only the media step acts
    const v = await voiceNote(b.waScope);
    const downloader = fakeDownloader();
    await runSweep({ model: replyModel(), client: null, downloader, stt: fakeStt(), storage: store.storage, now: later(1 * MIN) });
    expect(downloader.calls).toHaveLength(0);
    await runSweep({ model: replyModel(), client: null, downloader, stt: fakeStt(), storage: store.storage, now: later(3 * MIN) });
    expect(downloader.calls).toHaveLength(1);
    expect(await prisma.messageMedia.findUniqueOrThrow({ where: { id: v.mediaRowId } })).toMatchObject({ transcriptStatus: "DONE" });
  });

  test("sweep skips media of messages older than 7 days", async () => {
    const b = await business();
    const v = await voiceNote(b.waScope);
    await prisma.messageMedia.update({ where: { id: v.mediaRowId }, data: { attempts: 1, nextAttemptAt: new Date() } });
    const downloader = fakeDownloader();
    const result = await runSweep({ model: replyModel(), client: null, downloader, stt: fakeStt(), storage: store.storage, now: later(8 * 24 * 60 * MIN) });
    expect(result.media).toBe(0);
    expect(downloader.calls).toHaveLength(0);
  });

  test("lost turn in the sweep prepares media before the turn", async () => {
    const b = await business();
    const v = await voiceNote(b.waScope);
    const downloader = fakeDownloader();
    const stt = fakeStt();
    const result = await runSweep({ model: replyModel(), client: fakeWhatsApp(), downloader, stt, storage: store.storage, now: later(3 * MIN) });
    expect(result.recovered).toBe(1);
    expect(downloader.calls).toHaveLength(1);
    expect(stt.calls).toHaveLength(1);
    const run = await prisma.agentRun.findFirstOrThrow({ where: { triggerMessageId: v.messageId } });
    const media = await prisma.messageMedia.findUniqueOrThrow({ where: { id: v.mediaRowId } });
    expect(media.transcriptStatus).toBe("DONE");
    expect(media.updatedAt.getTime()).toBeLessThanOrEqual(run.createdAt.getTime());
  });
});

describe("POST /api/internal/sweep", () => {
  const call = (authorization?: string) =>
    POST(new Request("http://localhost/api/internal/sweep", { method: "POST", headers: authorization ? { authorization } : {} }));

  test("route: no CRON_SECRET → 404; wrong bearer → 401; right bearer → 200 with counts", async () => {
    env.CRON_SECRET = undefined;
    expect((await call(`Bearer ${SECRET}`)).status).toBe(404);

    env.CRON_SECRET = SECRET;
    expect((await call()).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    expect((await call(SECRET)).status).toBe(401);

    const ok = await call(`Bearer ${SECRET}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    expect(await ok.json()).toEqual({ sent: 0, recovered: 0, alerted: 0, media: 0, reassured: 0 });
  });
});
