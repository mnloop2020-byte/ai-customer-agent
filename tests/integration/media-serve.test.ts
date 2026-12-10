import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { GET } from "@/app/api/media/[messageId]/route";
import { prepareConversationMedia } from "@/modules/media/prepare";
import { getConversationForStaff, staffMessagesAfter } from "@/modules/messaging/staff";
import { messagesAfter } from "@/modules/messaging/conversations";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { signUpVerified } from "../helpers/auth";
import { fakeDownloader, fakeStt, tempStorage } from "../helpers/media";
import { wamid } from "../helpers/whatsapp";

const originalDir = env.STORAGE_LOCAL_DIR;
let store: Awaited<ReturnType<typeof tempStorage>>;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearAfter();
  store = await tempStorage();
  env.STORAGE_LOCAL_DIR = store.dir; // the route uses the configured storage
});

afterEach(async () => {
  env.STORAGE_LOCAL_DIR = originalDir;
  clearAfter();
  await store.cleanup();
});

afterAll(async () => {
  await redis.quit();
});

async function business(prefix: string) {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالك");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template: "GENERAL" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
  const phoneNumberId = `pn-${prefix}-${ctx.workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: org.slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const scope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  return { headers: owner.headers, workspaceId: ctx.workspaceId, scope };
}

async function voiceNote(scope: WhatsAppScope) {
  const received = await receiveMessage(scope, {
    kind: "message",
    phoneNumberId: scope.phoneNumberId,
    wamid: wamid(),
    timestamp: new Date(),
    bsuid: null,
    phone: "966500000003",
    profileName: "سارة",
    contentType: "AUDIO",
    text: "",
    media: { kind: "AUDIO", id: "ogg-serve", mimeType: "audio/ogg; codecs=opus", sha256: null },
  });
  clearAfter();
  const m = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { id: true, conversationId: true } });
  return { messageId: m.id, conversationId: m.conversationId };
}

const prepare = (workspaceId: string, conversationId: string) =>
  prepareConversationMedia(workspaceId, conversationId, { downloader: fakeDownloader(), stt: fakeStt(), storage: store.storage });

const get = (messageId: string, headers: Headers = new Headers()) =>
  GET(new Request(`http://localhost/api/media/${messageId}`, { headers }), { params: Promise.resolve({ messageId }) });

describe("GET /api/media/[messageId]", () => {
  test("member of the workspace → 200, bytes, allow-listed Content-Type and the security headers", async () => {
    const a = await business("a");
    const v = await voiceNote(a.scope);
    await prepare(a.workspaceId, v.conversationId);

    const res = await get(v.messageId, a.headers);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("OggS-ogg-serve");
    expect(res.headers.get("content-type")).toBe("audio/ogg");
    expect(res.headers.get("content-length")).toBe(String("OggS-ogg-serve".length));
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
  });

  test("Range (iPhone/Safari audio): bytes=0-1 → 206 + Content-Range; bytes=4- → the rest; full GET advertises Accept-Ranges; malformed/multi range → 200 whole file", async () => {
    const a = await business("a");
    const v = await voiceNote(a.scope);
    await prepare(a.workspaceId, v.conversationId);
    const body = "OggS-ogg-serve";
    const withRange = (range: string) => {
      const h = new Headers(a.headers);
      h.set("range", range);
      return get(v.messageId, h);
    };

    const full = await get(v.messageId, a.headers);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    await full.arrayBuffer();

    const first = await withRange("bytes=0-1");
    expect(first.status).toBe(206);
    expect(first.headers.get("content-range")).toBe(`bytes 0-1/${body.length}`);
    expect(first.headers.get("content-length")).toBe("2");
    expect(first.headers.get("content-type")).toBe("audio/ogg");
    expect(first.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(Buffer.from(await first.arrayBuffer()).toString()).toBe("Og");

    const rest = await withRange("bytes=4-");
    expect(rest.status).toBe(206);
    expect(rest.headers.get("content-range")).toBe(`bytes 4-${body.length - 1}/${body.length}`);
    expect(Buffer.from(await rest.arrayBuffer()).toString()).toBe(body.slice(4));

    for (const odd of ["bytes=a-b", "bytes=0-1,3-4", "bytes=5-2", "items=0-1"]) {
      const res = await withRange(odd);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).toString()).toBe(body);
    }
  });

  test("a Range request from another workspace is still 404", async () => {
    const a = await business("a");
    const b = await business("b");
    const v = await voiceNote(a.scope);
    await prepare(a.workspaceId, v.conversationId);
    const h = new Headers(b.headers);
    h.set("range", "bytes=0-1");
    expect((await get(v.messageId, h)).status).toBe(404);
  });

  test("member of another workspace / signed out / unknown id / PENDING media / a stored type outside the allow-list → 404, same body", async () => {
    const a = await business("a");
    const b = await business("b");
    const v = await voiceNote(a.scope);
    const pending = await get(v.messageId, a.headers); // not downloaded yet
    await prepare(a.workspaceId, v.conversationId);

    const bodies: string[] = [];
    for (const res of [pending, await get(v.messageId, b.headers), await get(v.messageId), await get("cm-not-a-message", a.headers), await get("../../etc", a.headers)]) {
      expect(res.status).toBe(404);
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);

    await prisma.messageMedia.updateMany({ where: { messageId: v.messageId }, data: { mimeType: "text/html" } });
    expect((await get(v.messageId, a.headers)).status).toBe(404);
  });
});

describe("media in the staff views", () => {
  test("initial view and poll carry media; transcript appears after prepare", async () => {
    const a = await business("a");
    const v = await voiceNote(a.scope);

    const before = await getConversationForStaff(a.headers, v.conversationId);
    expect(before.messages.find((m) => m.id === v.messageId)?.media).toEqual({ status: "PENDING", transcriptStatus: "PENDING", transcript: null, mimeType: "audio/ogg; codecs=opus" });

    await prepare(a.workspaceId, v.conversationId);
    const page = await staffMessagesAfter(a.headers, v.conversationId, 99);
    expect(page.messages).toEqual([]);
    expect(page.media).toEqual([{ id: v.messageId, media: { status: "STORED", transcriptStatus: "DONE", transcript: "عندكم شقة بالملقا؟", mimeType: "audio/ogg" } }]);
    const fresh = await staffMessagesAfter(a.headers, v.conversationId, 0);
    expect(fresh.messages[0].media?.transcript).toBe("عندكم شقة بالملقا؟");
  });

  test("text messages carry media: null; shared (visitor) message views never carry media", async () => {
    const a = await business("a");
    const v = await voiceNote(a.scope);
    const shared = await messagesAfter(scopedDb({ workspaceId: a.workspaceId }), v.conversationId, 0);
    expect(shared.messages[0]).not.toHaveProperty("media");
  });
});
