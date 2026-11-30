import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { GET as staffGet } from "@/app/api/conversations/[conversationId]/messages/route";
import { GET as visitorGet, POST as visitorPost } from "@/app/api/public/chat/[slug]/messages/route";
import { POST as startPost } from "@/app/api/public/chat/[slug]/start/route";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

const ORIGIN = "http://localhost:3000";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function makeWorkspace(label: string, webChatEnabled = true) {
  const workspaceId = randomUUID();
  const slug = `${label}-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: `عيادة ${label}`, slug, webChatEnabled } });
  return { workspaceId, slug };
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

function post(url: string, body: unknown, init: { origin?: string | null; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ "content-type": "application/json", ...init.headers });
  if (init.origin !== null) headers.set("origin", init.origin ?? ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  return new Request(`${ORIGIN}${url}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
}

function get(url: string, cookie?: string) {
  return new Request(`${ORIGIN}${url}`, { headers: cookie ? { cookie } : {} });
}

const startBody = () => ({ name: "سارة", clientMessageId: randomUUID(), body: "أريد موعداً" });

async function startChat(slug: string) {
  const res = await startPost(post(`/api/public/chat/${slug}/start`, startBody()), params({ slug }));
  const setCookie = res.headers.get("set-cookie") ?? "";
  return { res, setCookie, cookie: setCookie.split(";")[0] };
}

function expectNoStore(res: Response) {
  expect(res.headers.get("cache-control")).toBe("private, no-store");
}

describe("public web chat routes", () => {
  test("start sets an HttpOnly visitor cookie and returns only the message", async () => {
    const ws = await makeWorkspace("a");
    const { res, setCookie, cookie } = await startChat(ws.slug);

    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Max-Age=7776000/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Secure/i); // only in production

    const [name, token] = cookie.split("=");
    expect(name).toBe(`wc_${sha256(ws.workspaceId).slice(0, 12)}`);
    expect(setCookie).not.toContain(ws.workspaceId);
    expect((await prisma.contactIdentity.findFirstOrThrow()).value).toBe(sha256(token));

    const json = await res.json();
    expect(Object.keys(json)).toEqual(["message"]);
    expect(json.message).toMatchObject({ seq: 1, body: "أريد موعداً", direction: "INBOUND" });
    const text = JSON.stringify(json);
    const contact = await prisma.contact.findFirstOrThrow();
    const conv = await prisma.conversation.findFirstOrThrow();
    for (const id of [ws.workspaceId, contact.id, conv.id, token]) expect(text).not.toContain(id);
  });

  test("cookie round-trip: post then read", async () => {
    const ws = await makeWorkspace("a");
    const { cookie } = await startChat(ws.slug);
    const url = `/api/public/chat/${ws.slug}/messages`;

    const sent = await visitorPost(post(url, { clientMessageId: randomUUID(), body: "سؤال ثانٍ" }, { cookie }), params({ slug: ws.slug }));
    expect(sent.status).toBe(200);
    expectNoStore(sent);
    expect((await sent.json()).message).toMatchObject({ seq: 2, body: "سؤال ثانٍ" });

    const read = await visitorGet(get(`${url}?after=1`, cookie), params({ slug: ws.slug }));
    expect(read.status).toBe(200);
    expectNoStore(read);
    const json = await read.json();
    expect(json.lastSeq).toBe(2);
    expect(json.messages.map((m: { seq: number }) => m.seq)).toEqual([2]);
    // Each successful read re-sends the cookie, so an active visitor's 90 days start again.
    expect(read.headers.get("set-cookie")).toMatch(new RegExp(`^${cookie}; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax$`));

    const noCookie = await visitorGet(get(`${url}?after=0`), params({ slug: ws.slug }));
    expect(noCookie.status).toBe(404);
    expect(noCookie.headers.get("set-cookie")).toBeNull();
    expectNoStore(noCookie);

    for (const bad of ["-1", "abc", "1.5", ""]) {
      const res = await visitorGet(get(`${url}?after=${bad}`, cookie), params({ slug: ws.slug }));
      expect(res.status, `after=${bad}`).toBe(422);
      expectNoStore(res);
    }
  });

  test("a 17 KB body → 413 before parsing, with or without Content-Length", async () => {
    const ws = await makeWorkspace("a");
    const big = JSON.stringify({ ...startBody(), body: "x".repeat(17 * 1024) });

    const declared = await startPost(
      post(`/api/public/chat/${ws.slug}/start`, big, { headers: { "content-length": String(big.length) } }),
      params({ slug: ws.slug }),
    );
    expect(declared.status).toBe(413);
    expectNoStore(declared);

    const streamed = await startPost(post(`/api/public/chat/${ws.slug}/start`, big), params({ slug: ws.slug }));
    expect(streamed.status).toBe(413);

    const broken = await startPost(post(`/api/public/chat/${ws.slug}/start`, "{not json"), params({ slug: ws.slug }));
    expect(broken.status).toBe(422);
    expect(await prisma.contact.count()).toBe(0);
  });

  test("POST without or with a foreign Origin → 403", async () => {
    const ws = await makeWorkspace("a");
    const url = `/api/public/chat/${ws.slug}/start`;
    for (const origin of [null, "https://evil.example"]) {
      const res = await startPost(post(url, startBody(), { origin }), params({ slug: ws.slug }));
      expect(res.status).toBe(403);
      expectNoStore(res);
    }
    const { cookie } = await startChat(ws.slug);
    const res = await visitorPost(
      post(`/api/public/chat/${ws.slug}/messages`, { clientMessageId: randomUUID(), body: "x" }, { origin: "https://evil.example", cookie }),
      params({ slug: ws.slug }),
    );
    expect(res.status).toBe(403);
    expect(await prisma.message.count()).toBe(1);
  });

  test("disabled and unknown slug → identical 404 bodies", async () => {
    const off = await makeWorkspace("off", false);
    const responses = [
      await startPost(post(`/api/public/chat/${off.slug}/start`, startBody()), params({ slug: off.slug })),
      await startPost(post(`/api/public/chat/nope/start`, startBody()), params({ slug: "nope" })),
      await visitorGet(get(`/api/public/chat/${off.slug}/messages?after=0`), params({ slug: off.slug })),
      await visitorGet(get(`/api/public/chat/nope/messages?after=0`), params({ slug: "nope" })),
    ];
    const bodies = await Promise.all(responses.map((r) => r.text()));
    expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 404]);
    expect(new Set(bodies)).toEqual(new Set([JSON.stringify({ error: "NOT_FOUND" })]));
    for (const r of responses) expectNoStore(r);
  });

  test("a visitor's cookie stops working once chat is disabled", async () => {
    const ws = await makeWorkspace("a");
    const { cookie } = await startChat(ws.slug);
    await prisma.organization.update({ where: { id: ws.workspaceId }, data: { webChatEnabled: false } });
    const res = await visitorGet(get(`/api/public/chat/${ws.slug}/messages?after=0`, cookie), params({ slug: ws.slug }));
    expect(res.status).toBe(404);
  });

  test("429 carries Retry-After", async () => {
    const ws = await makeWorkspace("a");
    const { cookie } = await startChat(ws.slug);
    const url = `/api/public/chat/${ws.slug}/messages`;
    for (let i = 0; i < 20; i++) {
      const ok = await visitorPost(post(url, { clientMessageId: randomUUID(), body: `m${i}` }, { cookie }), params({ slug: ws.slug }));
      expect(ok.status).toBe(200);
    }
    const res = await visitorPost(post(url, { clientMessageId: randomUUID(), body: "x" }, { cookie }), params({ slug: ws.slug }));
    expect(res.status).toBe(429);
    expectNoStore(res);
    const retry = Number(res.headers.get("retry-after"));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(60);
  });
});

describe("staff conversation route", () => {
  test("without a session → 401; with one → the messages", async () => {
    const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
    await createWorkspace(owner.headers, { name: "عيادة", template: "CLINIC" });
    const ctx = await requireWorkspaceContext(owner.headers);
    const { slug } = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
    await startChat(slug);
    const conv = await prisma.conversation.findFirstOrThrow();
    const url = `/api/conversations/${conv.id}/messages?after=0`;

    const anonymous = await staffGet(get(url), params({ conversationId: conv.id }));
    expect(anonymous.status).toBe(401);
    expectNoStore(anonymous);

    const res = await staffGet(
      new Request(`${ORIGIN}${url}`, { headers: owner.headers }),
      params({ conversationId: conv.id }),
    );
    expect(res.status).toBe(200);
    expectNoStore(res);
    const json = await res.json();
    expect(json.lastSeq).toBe(1);
    expect(json.messages[0]).toMatchObject({ senderName: "سارة", body: "أريد موعداً" });

    const bad = await staffGet(new Request(`${ORIGIN}/api/conversations/${conv.id}/messages?after=x`, { headers: owner.headers }), params({ conversationId: conv.id }));
    expect(bad.status).toBe(422);
  });
});
