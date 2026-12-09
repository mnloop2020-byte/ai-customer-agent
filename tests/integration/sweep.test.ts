import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { POST } from "@/app/api/internal/sweep/route";
import { createKnowledgeItem } from "@/modules/agent/knowledge";
import { setAgentEnabled } from "@/modules/agent/settings";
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
import { answer, fakeModel } from "../helpers/agent";
import { signUpVerified } from "../helpers/auth";
import { fakeWhatsApp, wamid } from "../helpers/whatsapp";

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
  await setAgentEnabled(owner.headers, true);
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

const aiReplies = (conversationId: string) => prisma.message.findMany({ where: { conversationId, senderType: "AI" } });
const replyModel = () => fakeModel(() => answer("التبييض بـ 800 ريال"));

describe("runSweep: lost agent turns", () => {
  test("Web Chat message 3 min old with no run → answered once; a second sweep does nothing", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(3 * MIN) })).toMatchObject({ recovered: 1 });
    expect(await aiReplies(m.conversationId)).toHaveLength(1);
    expect(await runSweep({ model, client: null, now: later(4 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 0 });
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

  test("latest message is a staff/AI reply, agent off, paused or needsHuman → untouched", async () => {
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
    expect(await runSweep({ model, client: null, now: later(3 * MIN) })).toMatchObject({ recovered: 0 });
    expect(model.calls).toHaveLength(0);
    expect(await prisma.agentRun.count()).toBe(0);
  });

  test("run with null outcome older than 5 min → considerAlert, no second reply", async () => {
    const b = await business();
    const m = await webMessage(b.scope);
    await prisma.agentRun.create({ data: { workspaceId: b.workspaceId, conversationId: m.conversationId, triggerMessageId: m.messageId } });
    const model = replyModel();

    expect(await runSweep({ model, client: null, now: later(4 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 0 }); // still running
    expect(await runSweep({ model, client: null, now: later(6 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 1 });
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

    expect(await runSweep({ model, client: null, now: later(120 * MIN) })).toEqual({ sent: 0, recovered: 0, alerted: 1 });
    expect(model.calls).toHaveLength(0);
    expect(await aiReplies(m.conversationId)).toHaveLength(0);
    expect(getMemoryOutbox()).toHaveLength(1);
    expect(await runSweep({ model, client: null, now: later(121 * MIN) })).toMatchObject({ alerted: 0 });
    expect(getMemoryOutbox()).toHaveLength(1);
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

    expect(await runSweep({ model: null, client, now: later(1 * MIN) })).toEqual({ sent: 2, recovered: 0, alerted: 0 });
    expect(client.sent).toHaveLength(2);
    expect((await prisma.message.findMany({ where: { id: { in: sent } } })).map((m) => m.status)).toEqual(["SENT", "SENT"]);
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
    expect(await ok.json()).toEqual({ sent: 0, recovered: 0, alerted: 0 });
  });
});
