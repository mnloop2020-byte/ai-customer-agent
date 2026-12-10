import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { prepareConversationMedia, prepareOne, retryDueMedia, type PrepareDeps } from "@/modules/media/prepare";
import { receiveMessage } from "@/modules/whatsapp/inbound";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import type { InboundMedia } from "@/modules/whatsapp/payload";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";
import { expectNoPii } from "../helpers/crm";
import { fakeDownloader, fakeStt, tempStorage } from "../helpers/media";
import { wamid } from "../helpers/whatsapp";

let store: Awaited<ReturnType<typeof tempStorage>>;
let logs: unknown[][] = [];

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearAfter();
  store = await tempStorage();
  logs = [];
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      logs.push(args);
    }) as never);
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  clearAfter();
  await store.cleanup();
});

afterAll(async () => {
  await redis.quit();
});

const MIN = 60e3;

async function whatsappWorkspace() {
  const workspaceId = randomUUID();
  const slug = `m-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: "m", slug } });
  const phoneNumberId = `pn-${workspaceId.slice(0, 8)}`;
  await linkWhatsAppNumber({ workspaceSlug: slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  return (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
}

/** A customer message (text, or media without caption) as the webhook stores it; returns ids. */
async function receive(scope: WhatsAppScope, content: { text: string } | { media: InboundMedia }) {
  const media = "media" in content ? content.media : null;
  const received = await receiveMessage(scope, {
    kind: "message",
    phoneNumberId: scope.phoneNumberId,
    wamid: wamid(),
    timestamp: new Date(),
    bsuid: null,
    phone: "966500000009",
    profileName: "سارة",
    contentType: media ? media.kind : "TEXT",
    text: "text" in content ? content.text : "",
    media,
  });
  clearAfter();
  const message = await prisma.message.findUniqueOrThrow({ where: { id: received!.messageId }, select: { id: true, conversationId: true } });
  const row = await prisma.messageMedia.findFirst({ where: { messageId: message.id } });
  return { messageId: message.id, conversationId: message.conversationId, mediaId: row?.id ?? null };
}

const voice = (id = "ogg-1"): { media: InboundMedia } => ({ media: { kind: "AUDIO", id, mimeType: "audio/ogg; codecs=opus", sha256: null } });
const photo = (id = "img-1"): { media: InboundMedia } => ({ media: { kind: "IMAGE", id, mimeType: "image/jpeg", sha256: null } });
const rowOf = (id: string | null) => prisma.messageMedia.findUniqueOrThrow({ where: { id: id as string } });

async function bytesOf(key: string | null): Promise<string | null> {
  const file = await store.storage.get(key as string);
  if (!file) return null;
  return Buffer.from(await new Response(file.stream).arrayBuffer()).toString();
}

describe("prepareConversationMedia", () => {
  test("voice note: prepare stores the file and the transcript (DONE, seconds, model)", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const downloader = fakeDownloader();
    const stt = fakeStt();

    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader, stt, storage: store.storage });

    const row = await rowOf(m.mediaId);
    expect(row).toMatchObject({
      status: "STORED",
      mimeType: "audio/ogg",
      storageKey: `${scope.workspaceId}/${m.messageId}`,
      transcriptStatus: "DONE",
      transcript: "عندكم شقة بالملقا؟",
      transcriptModel: "fake-stt",
      audioSeconds: 4.2,
      claimedUntil: null,
      failureCode: null,
    });
    expect(await bytesOf(row.storageKey)).toBe("OggS-ogg-1");
    expect(downloader.calls).toEqual([{ mediaId: "ogg-1", maxBytes: 16_777_216 }]);
    expect(stt.calls.map((c) => [c.bytes.toString(), c.mimeType])).toEqual([["OggS-ogg-1", "audio/ogg"]]);
  });

  test("image: stored, transcriptStatus stays NONE, 5 MB limit asked", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, photo());
    const downloader = fakeDownloader({ "img-1": { ok: true, bytes: Buffer.from("JPEG"), mimeType: "image/jpeg", sizeBytes: 4 } });
    const stt = fakeStt();
    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader, stt, storage: store.storage });
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "STORED", mimeType: "image/jpeg", sizeBytes: 4, transcriptStatus: "NONE" });
    expect(downloader.calls[0].maxBytes).toBe(5_242_880);
    expect(stt.calls).toHaveLength(0);
  });

  test("STT not configured → transcriptStatus OFF, file still stored", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt: null, storage: store.storage });
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "STORED", transcriptStatus: "OFF", transcript: null });
  });

  test("voice note then '؟': preparing the '؟' conversation transcribes the earlier voice note", async () => {
    const scope = await whatsappWorkspace();
    const v = await receive(scope, voice());
    await receive(scope, { text: "؟" });
    await prepareConversationMedia(scope.workspaceId, v.conversationId, { downloader: fakeDownloader(), stt: fakeStt(), storage: store.storage });
    expect(await rowOf(v.mediaId)).toMatchObject({ transcriptStatus: "DONE" });
  });

  test("only customer messages after the latest agent/staff reply are prepared", async () => {
    const scope = await whatsappWorkspace();
    const old = await receive(scope, voice("ogg-old"));
    await scopedDb({ workspaceId: scope.workspaceId }).$transaction((tx) =>
      appendMessageInTx(tx, old.conversationId, { direction: "OUTBOUND", senderType: "AI", body: "تم", status: "SENT" }),
    );
    const fresh = await receive(scope, voice("ogg-new"));
    const downloader = fakeDownloader();
    await prepareConversationMedia(scope.workspaceId, fresh.conversationId, { downloader, stt: fakeStt(), storage: store.storage });
    expect(downloader.calls.map((c) => c.mediaId)).toEqual(["ogg-new"]);
    expect(await rowOf(old.mediaId)).toMatchObject({ status: "PENDING" });
  });

  test("two prepares at once on one voice note → downloader.calls === 1, stt.calls === 1", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const downloader = fakeDownloader();
    const stt = fakeStt();
    const deps: PrepareDeps = { downloader, stt, storage: store.storage, waitMs: 5_000 };
    await Promise.all([prepareConversationMedia(scope.workspaceId, m.conversationId, deps), prepareConversationMedia(scope.workspaceId, m.conversationId, deps)]);
    expect(downloader.calls).toHaveLength(1);
    expect(stt.calls).toHaveLength(1);
    expect(await rowOf(m.mediaId)).toMatchObject({ transcriptStatus: "DONE", attempts: 1 });
  });

  test("a prepare in another workspace's scope touches nothing", async () => {
    const a = await whatsappWorkspace();
    const b = await whatsappWorkspace();
    const m = await receive(a, voice());
    const downloader = fakeDownloader();
    await prepareConversationMedia(b.workspaceId, m.conversationId, { downloader, stt: fakeStt(), storage: store.storage });
    await prepareOne(b.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage });
    expect(downloader.calls).toHaveLength(0);
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "PENDING", attempts: 0 });
  });
});

describe("prepare failures", () => {
  test("download retryable failure → attempts 1, nextAttemptAt = now + 1 min; 5th failure → FAILED", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const downloader = fakeDownloader({ "ogg-1": { ok: false, retryable: true, code: "http_500" } });
    const t0 = new Date();
    await prepareOne(scope.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage, now: () => t0 });
    let row = await rowOf(m.mediaId);
    expect(row).toMatchObject({ status: "PENDING", transcriptStatus: "PENDING", attempts: 1, failureCode: "http_500", claimedUntil: null });
    expect(row.nextAttemptAt?.getTime()).toBe(t0.getTime() + 1 * MIN);

    // not due yet → nothing happens
    await prepareOne(scope.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage, now: () => t0 });
    expect(downloader.calls).toHaveLength(1);

    const delays = [5, 15, 60];
    let clock = t0.getTime() + MIN;
    for (const delay of delays) {
      await prepareOne(scope.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage, now: () => new Date(clock) });
      row = await rowOf(m.mediaId);
      expect(row.nextAttemptAt?.getTime()).toBe(clock + delay * MIN);
      clock += delay * MIN;
    }
    await prepareOne(scope.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage, now: () => new Date(clock) });
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "FAILED", transcriptStatus: "FAILED", attempts: 5, nextAttemptAt: null, failureCode: "http_500" });
    expect(downloader.calls).toHaveLength(5);
  });

  test("too_large → TOO_LARGE, no retry; bad_mime → FAILED 'bad_mime'", async () => {
    const scope = await whatsappWorkspace();
    const big = await receive(scope, voice("ogg-big"));
    await receive(scope, { text: "x" }); // a new conversation turn would still find both: same conversation
    const svg = await receive(scope, photo("img-svg"));
    const downloader = fakeDownloader({
      "ogg-big": { ok: false, retryable: false, code: "too_large" },
      "img-svg": { ok: false, retryable: false, code: "bad_mime" },
    });
    await prepareConversationMedia(scope.workspaceId, big.conversationId, { downloader, stt: fakeStt(), storage: store.storage });
    expect(await rowOf(big.mediaId)).toMatchObject({ status: "TOO_LARGE", transcriptStatus: "FAILED", failureCode: "too_large", nextAttemptAt: null });
    expect(await rowOf(svg.mediaId)).toMatchObject({ status: "FAILED", failureCode: "bad_mime", nextAttemptAt: null });
  });

  test("STT returns retryable → retried once at once; still failing → prepare does not throw; transcript PENDING with nextAttemptAt", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const stt = fakeStt({ ok: false, retryable: true, code: "http_429" });
    const t0 = new Date();
    await expect(prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt, storage: store.storage, now: () => t0 })).resolves.toBeUndefined();
    expect(stt.calls).toHaveLength(2);
    const row = await rowOf(m.mediaId);
    expect(row).toMatchObject({ status: "STORED", transcriptStatus: "PENDING", failureCode: "http_429", attempts: 1 });
    expect(row.nextAttemptAt?.getTime()).toBe(t0.getTime() + MIN);

    // the retry uses the stored file, not Meta
    const downloader = fakeDownloader();
    await prepareOne(scope.workspaceId, m.mediaId as string, { downloader, stt: fakeStt(), storage: store.storage, now: () => new Date(t0.getTime() + MIN) });
    expect(downloader.calls).toHaveLength(0);
    expect(await rowOf(m.mediaId)).toMatchObject({ transcriptStatus: "DONE", failureCode: null, nextAttemptAt: null });
  });

  test("STT retryable once then ok → DONE in the same prepare", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const stt = fakeStt((n) => (n === 1 ? { ok: false, retryable: true, code: "http_503" } : { ok: true, text: "تمام", seconds: 1, model: "fake-stt" }));
    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt, storage: store.storage });
    expect(await rowOf(m.mediaId)).toMatchObject({ transcriptStatus: "DONE", transcript: "تمام" });
  });

  test("STT permanent failure → transcript FAILED, file kept", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt: fakeStt({ ok: false, retryable: false, code: "http_401" }), storage: store.storage });
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "STORED", transcriptStatus: "FAILED", failureCode: "http_401" });
  });

  test("storage error → retryable, never throws; WhatsApp not configured → retryable 'not_configured'", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice());
    const broken = { ...store.storage, put: async () => Promise.reject(new Error("disk full")) };
    await expect(prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt: fakeStt(), storage: broken })).resolves.toBeUndefined();
    expect(await rowOf(m.mediaId)).toMatchObject({ status: "PENDING", attempts: 1, failureCode: "storage_error" });

    const n = await receive(scope, voice("ogg-2"));
    await prepareOne(scope.workspaceId, n.mediaId as string, { downloader: null, stt: fakeStt(), storage: store.storage });
    expect(await rowOf(n.mediaId)).toMatchObject({ status: "PENDING", failureCode: "not_configured" });
  });

  test("logs carry no transcript, media id or storage path", async () => {
    const scope = await whatsappWorkspace();
    const m = await receive(scope, voice("secret-media-id"));
    const broken = { ...store.storage, put: async () => Promise.reject(new Error(`EACCES ${store.dir}`)) };
    await prepareConversationMedia(scope.workspaceId, m.conversationId, { downloader: fakeDownloader(), stt: fakeStt(), storage: broken });
    await prepareOne(scope.workspaceId, m.mediaId as string, { downloader: fakeDownloader(), stt: fakeStt(), storage: store.storage, now: () => new Date(Date.now() + 2 * MIN) });
    expect(logs.length).toBeGreaterThan(0);
    expectNoPii(logs.map((args) => ({ data: args })), ["secret-media-id", "عندكم شقة", store.dir, "OggS"]);
  });
});

describe("retryDueMedia (final review)", () => {
  test("media step stops starting new rows once its time budget is spent (always at least one)", async () => {
    const scope = await whatsappWorkspace();
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push((await receive(scope, voice(`ogg-b${n}`))).mediaId as string);
    const due = new Date(Date.now() - MIN);
    await prisma.messageMedia.updateMany({ where: { id: { in: ids } }, data: { attempts: 1, nextAttemptAt: due } });
    const downloader = fakeDownloader();
    const tried = await retryDueMedia({ downloader, stt: fakeStt(), storage: store.storage }, 100, 0);
    expect(tried).toBe(1);
    expect(downloader.calls).toHaveLength(1);
    const rows = await prisma.messageMedia.findMany({ where: { id: { in: ids } } });
    expect(rows.filter((r) => r.attempts === 1 && r.status === "PENDING")).toHaveLength(2); // left for the next sweep
  });

  test("a row left PENDING after its last attempt (or past Meta's 7 days) becomes FAILED, not 'loading' forever", async () => {
    const scope = await whatsappWorkspace();
    const now = new Date();
    const exhausted = (await receive(scope, voice("ogg-x1"))).mediaId as string;
    const transcriptOnly = (await receive(scope, voice("ogg-x2"))).mediaId as string;
    const stillRunning = (await receive(scope, voice("ogg-x3"))).mediaId as string;
    const tooOld = await receive(scope, voice("ogg-x4"));
    await prisma.messageMedia.update({ where: { id: exhausted }, data: { attempts: 5, claimedUntil: new Date(now.getTime() - MIN), failureCode: "network" } });
    await prisma.messageMedia.update({ where: { id: transcriptOnly }, data: { attempts: 5, status: "STORED", storageKey: "k" } });
    await prisma.messageMedia.update({ where: { id: stillRunning }, data: { attempts: 5, claimedUntil: new Date(now.getTime() + MIN) } });
    await prisma.messageMedia.update({ where: { id: tooOld.mediaId as string }, data: { attempts: 2, nextAttemptAt: new Date(now.getTime() + 60 * MIN) } });
    await prisma.message.update({ where: { id: tooOld.messageId }, data: { createdAt: new Date(now.getTime() - 8 * 24 * 60 * MIN) } });

    const downloader = fakeDownloader();
    await retryDueMedia({ downloader, stt: fakeStt(), storage: store.storage, now: () => now }, 100);
    expect(downloader.calls).toHaveLength(0);
    expect(await rowOf(exhausted)).toMatchObject({ status: "FAILED", transcriptStatus: "FAILED", failureCode: "network", nextAttemptAt: null });
    expect(await rowOf(transcriptOnly)).toMatchObject({ status: "STORED", transcriptStatus: "FAILED" });
    expect(await rowOf(stillRunning)).toMatchObject({ status: "PENDING", transcriptStatus: "PENDING" });
    expect(await rowOf(tooOld.mediaId)).toMatchObject({ status: "FAILED", transcriptStatus: "FAILED", failureCode: "expired", nextAttemptAt: null });
  });
});
