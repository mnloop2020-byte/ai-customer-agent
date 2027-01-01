import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import {
  hasVisitorChat,
  postVisitorMessage,
  resolvePublicChat,
  startVisitorChat,
  visitorCookieName,
  visitorLatestMessages,
  visitorMessages,
  VISITOR_COOKIE_MAX_AGE,
  type PublicChatScope,
} from "@/modules/messaging/visitor";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { expectNoPii } from "../helpers/crm";
import { vanishingContact } from "../helpers/vanish";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
});

afterAll(async () => {
  await redis.quit();
});

const DAY = 24 * 60 * 60 * 1000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function makeWorkspace(label: string, webChatEnabled = true) {
  const workspaceId = randomUUID();
  const slug = `${label}-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: `عيادة ${label}`, slug, webChatEnabled } });
  return { workspaceId, slug };
}

async function scopeOf(label: string): Promise<PublicChatScope> {
  const { slug } = await makeWorkspace(label);
  const scope = await resolvePublicChat(slug);
  if (!scope) throw new Error("chat should be enabled");
  return scope;
}

function start(scope: PublicChatScope, over: Partial<Parameters<typeof startVisitorChat>[1]> = {}) {
  return startVisitorChat(scope, {
    token: null,
    name: "سارة",
    clientMessageId: randomUUID(),
    body: "أريد موعداً",
    ip: "203.0.113.7",
    ...over,
  });
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("web chat visitor", () => {
  test("resolvePublicChat: unknown slug and disabled chat both give null", async () => {
    const enabled = await makeWorkspace("on");
    const disabled = await makeWorkspace("off", false);
    expect(await resolvePublicChat("no-such-slug")).toBeNull();
    expect(await resolvePublicChat(disabled.slug)).toBeNull();
    expect(await resolvePublicChat(enabled.slug)).toEqual({
      kind: "public-chat",
      workspaceId: enabled.workspaceId,
      workspaceName: "عيادة on",
    });
  });

  test("start creates contact + WEB_VISITOR identity (token hash only) + the first message", async () => {
    const scope = await scopeOf("a");
    const result = await start(scope);

    expect(result.created).toBe(true);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
    expect(result.message).toMatchObject({ seq: 1, direction: "INBOUND", senderType: "CONTACT", body: "أريد موعداً", senderName: null });

    const contacts = await prisma.contact.findMany({ where: { workspaceId: scope.workspaceId } });
    expect(contacts).toHaveLength(1);
    expect(contacts[0].displayName).toBe("سارة");
    expect(contacts[0].searchText).not.toBe("");

    const identity = await prisma.contactIdentity.findFirstOrThrow({ where: { contactId: contacts[0].id } });
    expect(identity).toMatchObject({ kind: "WEB_VISITOR", source: "WEB_CHAT", verified: false });
    expect(identity.value).not.toBe(result.token);
    expect(identity.value).toBe(sha256(result.token));
    expect(identity.lastUsedAt).toBeInstanceOf(Date);

    const conv = await prisma.conversation.findFirstOrThrow({ where: { contactId: contacts[0].id } });
    expect(conv).toMatchObject({ channel: "WEB_CHAT", lastSeq: 1, awaitingReply: true });
    expect(await hasVisitorChat(scope, result.token)).toBe(true);
    expect(await hasVisitorChat(scope, null)).toBe(false);
    expect(await hasVisitorChat(scope, "forged")).toBe(false);
  });

  test("start with an invalid body creates nothing (no contact without a message)", async () => {
    const scope = await scopeOf("a");
    await expectAppError(start(scope, { body: "   " }), "VALIDATION");
    await expectAppError(start(scope, { name: "" }), "VALIDATION");
    await expectAppError(start(scope, { clientMessageId: "not-a-uuid" }), "VALIDATION");
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.contactIdentity.count()).toBe(0);
  });

  test("start with a valid token adds to the same conversation without a new contact", async () => {
    const scope = await scopeOf("a");
    const first = await start(scope);
    const second = await start(scope, { token: first.token, name: "اسم آخر", body: "رسالة ثانية" });

    expect(second.created).toBe(false);
    expect(second.token).toBe(first.token);
    expect(second.message.seq).toBe(2);
    expect(await prisma.contact.count()).toBe(1);
    expect((await prisma.contact.findFirstOrThrow()).displayName).toBe("سارة");

    // An unknown token starts a new visitor.
    const third = await start(scope, { token: "forged-token" });
    expect(third.created).toBe(true);
    expect(third.token).not.toBe("forged-token");
    expect(await prisma.contact.count()).toBe(2);
  });

  test("a token unused for 90 days → NOT_FOUND; lastUsedAt bumps at most daily", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const identity = () => prisma.contactIdentity.findFirstOrThrow({ where: { value: sha256(token) } });
    const setLastUsed = (d: Date) => prisma.contactIdentity.updateMany({ where: { value: sha256(token) }, data: { lastUsedAt: d } });

    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await setLastUsed(twoHoursAgo);
    await visitorMessages(scope, token, 0);
    expect((await identity()).lastUsedAt).toEqual(twoHoursAgo); // used within 24 h: no write

    await setLastUsed(new Date(Date.now() - 2 * DAY));
    await visitorMessages(scope, token, 0);
    expect(Date.now() - (await identity()).lastUsedAt!.getTime()).toBeLessThan(60_000); // bumped

    await setLastUsed(new Date(Date.now() - 91 * DAY));
    await expectAppError(visitorMessages(scope, token, 0), "NOT_FOUND");
    await expectAppError(postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: "x" }), "NOT_FOUND");
    expect(await hasVisitorChat(scope, token)).toBe(false);
  });

  test("the workspace daily cap writes one webchat.daily_limit_reached audit per day", async () => {
    const scope = await scopeOf("a");
    await redis.set(`rl:webchat:start-ws:${scope.workspaceId}`, "500", "EX", 86400); // 500 starts already today

    await expectAppError(start(scope, { ip: "198.51.100.1" }), "RATE_LIMITED");
    await expectAppError(start(scope, { ip: "198.51.100.2" }), "RATE_LIMITED");

    const audits = await prisma.auditLog.findMany({ where: { action: "webchat.daily_limit_reached" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ workspaceId: scope.workspaceId, actorType: "SYSTEM" });
    expect(await prisma.contact.count()).toBe(0);
  });

  test("workspace A's token on workspace B's scope → NOT_FOUND for post and read", async () => {
    const a = await scopeOf("a");
    const b = await scopeOf("b");
    const { token } = await start(a);

    await expectAppError(postVisitorMessage(b, token, { clientMessageId: randomUUID(), body: "x" }), "NOT_FOUND");
    await expectAppError(visitorMessages(b, token, 0), "NOT_FOUND");
    await expectAppError(visitorMessages(a, "forged", 0), "NOT_FOUND");
    expect(await hasVisitorChat(b, token)).toBe(false);
    expect(await prisma.message.count()).toBe(1);
  });

  test("visitor sees the workspace name on staff replies, never the staff name", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const conv = await prisma.conversation.findFirstOrThrow();
    await scopedDb(scope).$transaction((tx) =>
      appendMessageInTx(tx, conv.id, {
        direction: "OUTBOUND",
        senderType: "USER",
        senderUserId: "user-1",
        body: "أهلاً بك",
        status: "SENT",
      }),
    );

    const { messages, lastSeq } = await visitorMessages(scope, token, 0);
    expect(lastSeq).toBe(2);
    expect(messages.map((m) => [m.direction, m.senderName])).toEqual([
      ["INBOUND", null],
      ["OUTBOUND", "عيادة a"],
    ]);
    expect(JSON.stringify(messages)).not.toContain("user-1");
  });

  test("the 21st start from one IP within an hour → RATE_LIMITED with retry seconds", async () => {
    const scope = await scopeOf("a");
    for (let i = 0; i < 20; i++) await start(scope);
    const error = await start(scope).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("RATE_LIMITED");
    expect(Number((error as AppError).message)).toBeGreaterThan(0);
    expect(Number((error as AppError).message)).toBeLessThanOrEqual(3600);
    expect(await prisma.contact.count()).toBe(20);

    await start(scope, { ip: "203.0.113.99" }); // another IP is not affected
  });

  test("a rate-limit log carries the workspace id and limit name only (no IP, name, body or token)", async () => {
    const scope = await scopeOf("a");
    const name = "منيرة";
    const { token } = await start(scope, { name });
    const warn = vi.spyOn(logger, "warn");
    try {
      for (let i = 0; i < 21; i++) {
        await postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: `سر ${i}` }).catch(() => {});
      }
      expect(warn).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls[0]);
      expect(warn.mock.calls[0][0]).toEqual({ workspaceId: scope.workspaceId, limit: "sendPerVisitor" });
      for (const secret of [name, "سر", token, "203.0.113.7"]) expect(logged).not.toContain(secret);
    } finally {
      warn.mockRestore();
    }
  });

  test("the 21st message in a minute → RATE_LIMITED", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    for (let i = 0; i < 20; i++) await postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: `m${i}` });
    await expectAppError(postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: "x" }), "RATE_LIMITED");
    expect(await prisma.message.count()).toBe(21);
  });

  test("after the owner disables chat, resolvePublicChat returns null", async () => {
    const { workspaceId, slug } = await makeWorkspace("a");
    expect(await resolvePublicChat(slug)).not.toBeNull();
    await prisma.organization.update({ where: { id: workspaceId }, data: { webChatEnabled: false } });
    expect(await resolvePublicChat(slug)).toBeNull();
  });

  test("activity has no visitor name or body", async () => {
    const scope = await scopeOf("a");
    const name = "منيرة الفهد";
    const body = "رقمي 0551234567 وبريدي m@example.com";
    const { token } = await start(scope, { name, body });
    await postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: "رسالة سرية" });

    const activity = await prisma.contactActivity.findMany();
    expect(activity.map((a) => a.type).sort()).toEqual(["CONTACT_CREATED", "CONVERSATION_STARTED"]);
    expectNoPii(activity, [name, body, "رسالة سرية", token]);
  });

  test("cookie helpers: hashed name per workspace and a 90-day max age", () => {
    expect(VISITOR_COOKIE_MAX_AGE).toBe(7776000);
    const id = "ws-123";
    expect(visitorCookieName(id)).toBe(`wc_${sha256(id).slice(0, 12)}`);
    expect(visitorCookieName("other")).not.toBe(visitorCookieName(id));
  });

  test("a returning visitor with 150 messages gets the latest 100, and the cursor matches them", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const conv = await prisma.conversation.findFirstOrThrow();
    await prisma.message.createMany({
      data: Array.from({ length: 149 }, (_, i) => ({
        workspaceId: scope.workspaceId,
        conversationId: conv.id,
        seq: i + 2,
        direction: i % 2 ? ("OUTBOUND" as const) : ("INBOUND" as const),
        senderType: i % 2 ? ("USER" as const) : ("CONTACT" as const),
        body: `m${i + 2}`,
        status: i % 2 ? ("SENT" as const) : ("RECEIVED" as const),
      })),
    });
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastSeq: 150 } });

    const page = await visitorLatestMessages(scope, token);
    expect(page.lastSeq).toBe(150);
    expect(page.messages).toHaveLength(100);
    expect(page.messages[0].seq).toBe(51);
    expect(page.messages.at(-1)!.seq).toBe(150); // the newest reply is on screen
    expect(page.messages.find((m) => m.direction === "OUTBOUND")!.senderName).toBe("عيادة a");
    await expectAppError(visitorLatestMessages(scope, "forged"), "NOT_FOUND");
  });

  test("a start retried after a lost response (same clientMessageId, no cookie) returns the same customer and message", async () => {
    const scope = await scopeOf("a");
    const clientMessageId = randomUUID();
    const first = await start(scope, { clientMessageId });
    const retry = await start(scope, { clientMessageId }); // the browser never got the cookie

    expect(retry.created).toBe(false);
    expect(retry.message).toEqual(first.message);
    expect(retry.token).not.toBe(first.token); // a fresh token for the same visitor
    expect(await prisma.contact.count()).toBe(1);
    expect(await prisma.message.count()).toBe(1);
    expect((await visitorMessages(scope, retry.token, 0)).messages).toHaveLength(1);
    await expectAppError(visitorMessages(scope, first.token, 0), "NOT_FOUND"); // the lost token is retired
  });

  test("the start retry only matches a recent first message of this workspace", async () => {
    const a = await scopeOf("a");
    const b = await scopeOf("b");
    const clientMessageId = randomUUID();
    const first = await start(a, { clientMessageId });

    expect((await start(b, { clientMessageId })).created).toBe(true); // another workspace: unrelated

    await postVisitorMessage(a, first.token, { clientMessageId: (await randomUUID()), body: "ثانية" });
    const second = await prisma.message.findFirstOrThrow({ where: { seq: 2 } });
    expect((await start(a, { clientMessageId: second.clientMessageId! })).created).toBe(true); // not a first message

    await prisma.message.updateMany({ where: { clientMessageId }, data: { createdAt: new Date(Date.now() - 11 * 60 * 1000) } });
    expect((await start(a, { clientMessageId })).created).toBe(true); // older than 10 minutes
  });

  test("each side sees only its own clientMessageIds", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const conv = await prisma.conversation.findFirstOrThrow();
    await scopedDb(scope).$transaction((tx) =>
      appendMessageInTx(tx, conv.id, {
        direction: "OUTBOUND",
        senderType: "USER",
        senderUserId: "user-1",
        body: "رد",
        clientMessageId: randomUUID(),
        status: "SENT",
      }),
    );
    const seen = (await visitorMessages(scope, token, 0)).messages;
    expect(seen[0].clientMessageId).not.toBeNull(); // the visitor's own
    expect(seen[1].clientMessageId).toBeNull(); // the staff reply's id is not shown
  });

  test("with no known client IP (TRUST_PROXY off), one workspace's flood does not block another's chat", async () => {
    const a = await scopeOf("a");
    const b = await scopeOf("b");
    for (let i = 0; i < 20; i++) await start(a, { ip: "unknown" });
    await expectAppError(start(a, { ip: "unknown" }), "RATE_LIMITED");
    expect((await start(b, { ip: "unknown" })).created).toBe(true);
  });
});

describe("a visitor whose customer was deleted", () => {
  const idOf = async (scope: PublicChatScope) => (await prisma.contact.findFirstOrThrow({ where: { workspaceId: scope.workspaceId } })).id;

  test("the old cookie opens nothing; starting again makes a new customer with only the new message", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const old = await idOf(scope);
    await prisma.contact.delete({ where: { id: old } });

    expect(await hasVisitorChat(scope, token)).toBe(false);
    await expectAppError(visitorMessages(scope, token, 0), "NOT_FOUND");
    await expectAppError(postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: "مرحباً" }), "NOT_FOUND");

    const again = await start(scope, { token, body: "عدت من جديد" });
    expect(again.created).toBe(true);
    expect(again.token).not.toBe(token);
    expect(await idOf(scope)).not.toBe(old);
    expect((await visitorLatestMessages(scope, again.token)).messages.map((m) => m.body)).toEqual(["عدت من جديد"]);
  });

  test("a message sent during the deletion → NOT_FOUND, nothing stored", async () => {
    const scope = await scopeOf("a");
    const { token } = await start(scope);
    const { done } = await vanishingContact(await idOf(scope));
    await expectAppError(postVisitorMessage(scope, token, { clientMessageId: randomUUID(), body: "مرحباً" }), "NOT_FOUND");
    await done;
    expect(await prisma.message.count({ where: { workspaceId: scope.workspaceId } })).toBe(0);
  });
});
