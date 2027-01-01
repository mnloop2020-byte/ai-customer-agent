import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { processWebhook } from "@/modules/whatsapp/webhook";
import { linkWhatsAppNumber } from "@/modules/whatsapp/numbers";
import { prisma } from "@/shared/db/client";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter, flushAfter, pendingAfter } from "../helpers/after-queue";
import { expectNoPii } from "../helpers/crm";
import { vanishingContact } from "../helpers/vanish";
import { audio, image, messageItem, sign, signed, signedText, TEST_APP_SECRET, text, wamid, webhookBody, type Sender } from "../helpers/whatsapp";

const deps = { appSecret: TEST_APP_SECRET };
const ahmad: Sender = { phone: "966501234567", bsuid: "SA.ahmad0001", name: "أحمد" };

let logs: unknown[][] = [];

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearAfter();
  logs = [];
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      logs.push(args);
    }) as never);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  clearAfter();
});

afterAll(async () => {
  await redis.quit();
});

async function workspaceWithNumber(label: string, phoneNumberId: string, defaultLocale = "ar") {
  const workspaceId = randomUUID();
  const slug = `${label}-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug, defaultLocale } });
  await linkWhatsAppNumber({ workspaceSlug: slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  return { workspaceId };
}

const post = (raw: Buffer, signature: string | null) => processWebhook(raw, signature, deps);

const messagesOf = (workspaceId: string) =>
  prisma.message.findMany({ where: { workspaceId }, orderBy: [{ conversationId: "asc" }, { seq: "asc" }] });
const identitiesOf = (workspaceId: string) =>
  prisma.contactIdentity.findMany({ where: { workspaceId }, orderBy: { kind: "asc" } });

describe("receiving WhatsApp messages", () => {
  test("first text from a new customer → contact named from profile, WHATSAPP_USER + PHONE identities, WHATSAPP conversation, message RECEIVED, one agent turn scheduled", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const sentAt = new Date(Date.now() - 60_000);
    sentAt.setMilliseconds(0);

    expect(await post(...signedText("1001", ahmad, "كم سعر الشقة؟", { id: "wamid.first", timestamp: sentAt }))).toEqual({ status: 200 });

    const contacts = await prisma.contact.findMany({ where: { workspaceId: a.workspaceId } });
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ displayName: "أحمد", primaryPhone: "+966501234567" });
    expect((await identitiesOf(a.workspaceId)).map((i) => [i.kind, i.value, i.source, i.contactId])).toEqual([
      ["PHONE", "+966501234567", "WHATSAPP", contacts[0].id],
      ["WHATSAPP_USER", "SA.ahmad0001", "WHATSAPP", contacts[0].id],
    ]);
    const conversation = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: a.workspaceId } });
    expect(conversation).toMatchObject({ channel: "WHATSAPP", contactId: contacts[0].id, awaitingReply: true, unreadCount: 1 });
    expect(conversation.lastInboundAt).toEqual(sentAt); // Meta's time: the 24-hour window starts there
    expect(await messagesOf(a.workspaceId)).toMatchObject([
      { seq: 1, direction: "INBOUND", senderType: "CONTACT", status: "RECEIVED", body: "كم سعر الشقة؟", contentType: "TEXT", providerMessageId: "wamid.first" },
    ]);
    expect(await prisma.contactActivity.findMany({ where: { workspaceId: a.workspaceId }, select: { type: true } })).toEqual(
      expect.arrayContaining([{ type: "CONTACT_CREATED" }, { type: "CONVERSATION_STARTED" }]),
    );
    expect(pendingAfter()).toBe(1);
  });

  test("lastInboundAt follows Meta's time, never moves backwards, and never passes the server clock", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const newer = new Date(Date.now() - 60_000);
    newer.setMilliseconds(0);
    const older = new Date(newer.getTime() - 10 * 60_000);
    await post(...signedText("1001", ahmad, "1", { timestamp: newer }));
    await post(...signedText("1001", ahmad, "2", { timestamp: older })); // delivered late, out of order
    const lastInboundAt = async () => (await prisma.conversation.findFirstOrThrow({ where: { workspaceId: a.workspaceId } })).lastInboundAt;
    expect(await lastInboundAt()).toEqual(newer);

    const before = Date.now();
    await post(...signedText("1001", ahmad, "3", { timestamp: new Date(Date.now() + 3_600_000) })); // a clock ahead of ours
    const capped = (await lastInboundAt())?.getTime() ?? 0;
    expect(capped).toBeGreaterThanOrEqual(before - 1000);
    expect(capped).toBeLessThanOrEqual(Date.now());
  });

  test("same wamid twice, in parallel → one message, scheduleAgentTurn called once", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const delivery = signedText("1001", ahmad, "مرحبا", { id: "wamid.twice" });

    const results = await Promise.all([post(...delivery), post(...delivery)]);
    expect(results).toEqual([{ status: 200 }, { status: 200 }]);
    expect(await messagesOf(a.workspaceId)).toHaveLength(1);
    expect(pendingAfter()).toBe(1);

    expect(await post(...delivery)).toEqual({ status: 200 }); // a later re-delivery too
    expect(await messagesOf(a.workspaceId)).toHaveLength(1);
    expect(pendingAfter()).toBe(1);
  });

  test("two first messages of a new customer in parallel → one contact, one conversation, seq 1 and 2", async () => {
    const a = await workspaceWithNumber("a", "1001");
    await Promise.all([post(...signedText("1001", ahmad, "السلام عليكم")), post(...signedText("1001", ahmad, "كم السعر؟"))]);

    expect(await prisma.contact.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
    expect(await prisma.conversation.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
    expect((await messagesOf(a.workspaceId)).map((m) => m.seq)).toEqual([1, 2]);
    expect(pendingAfter()).toBe(2);

    // Both in one batch, too: stored in payload order.
    const b = await workspaceWithNumber("b", "2002");
    const sara: Sender = { phone: "966552223333", bsuid: "SA.sara0001", name: "سارة" };
    await post(...signed(webhookBody("2002", { senders: [sara], messages: [messageItem(sara, text("أولى")), messageItem(sara, text("ثانية"))] })));
    expect((await messagesOf(b.workspaceId)).map((m) => [m.seq, m.body])).toEqual([[1, "أولى"], [2, "ثانية"]]);
  });

  test("phone already on a staff-created contact → that contact reused, BSUID identity added, name kept", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const staffContact = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "أبو فهد", primaryPhone: "+966501234567" } });
    await prisma.contactIdentity.create({ data: { workspaceId: a.workspaceId, contactId: staffContact.id, kind: "PHONE", value: "+966501234567", source: "MANUAL" } });

    await post(...signedText("1001", ahmad, "مرحبا"));

    expect(await prisma.contact.findMany({ where: { workspaceId: a.workspaceId }, select: { id: true, displayName: true } })).toEqual([
      { id: staffContact.id, displayName: "أبو فهد" },
    ]);
    expect((await identitiesOf(a.workspaceId)).map((i) => [i.kind, i.source, i.contactId])).toEqual([
      ["PHONE", "MANUAL", staffContact.id],
      ["WHATSAPP_USER", "WHATSAPP", staffContact.id],
    ]);
  });

  test("BSUID on contact A, phone on contact B → message to A, phone not added", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const byBsuid = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "A" } });
    await prisma.contactIdentity.create({ data: { workspaceId: a.workspaceId, contactId: byBsuid.id, kind: "WHATSAPP_USER", value: "SA.ahmad0001", source: "WHATSAPP" } });
    const byPhone = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "B" } });
    await prisma.contactIdentity.create({ data: { workspaceId: a.workspaceId, contactId: byPhone.id, kind: "PHONE", value: "+966501234567", source: "MANUAL" } });

    expect(await post(...signedText("1001", ahmad, "مرحبا"))).toEqual({ status: 200 });

    const conversation = await prisma.conversation.findFirstOrThrow({ where: { workspaceId: a.workspaceId } });
    expect(conversation.contactId).toBe(byBsuid.id);
    expect(await prisma.contactIdentity.count({ where: { contactId: byBsuid.id } })).toBe(1);
    expect(logs.some(([, msg]) => typeof msg === "string" && /different contacts/.test(msg))).toBe(true);
  });

  test("user_changed_user_id updates the WHATSAPP_USER value", async () => {
    const a = await workspaceWithNumber("a", "1001");
    await post(...signedText("1001", ahmad, "مرحبا"));
    const change = webhookBody("1001", {
      messages: [messageItem({ bsuid: "SA.ahmad0001" }, { type: "system", system: { type: "user_changed_user_id", body: "changed", user_id: "SA.ahmad0002", previous_user_id: "SA.ahmad0001" } })],
    });
    expect(await post(...signed(change))).toEqual({ status: 200 });

    expect((await identitiesOf(a.workspaceId)).find((i) => i.kind === "WHATSAPP_USER")?.value).toBe("SA.ahmad0002");
    expect(await messagesOf(a.workspaceId)).toHaveLength(1); // no customer-visible message

    // The next message under the new id reaches the same customer.
    await post(...signedText("1001", { bsuid: "SA.ahmad0002", name: "أحمد" }, "ثانية"));
    expect(await prisma.contact.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
  });

  test("profile name with control/bidi characters is cleaned; empty → phone; neither → fallback name", async () => {
    const a = await workspaceWithNumber("a", "1001");
    await post(...signedText("1001", { phone: "966501111111", name: "‮سارة\u0007" }, "1"));
    await post(...signedText("1001", { phone: "966502222222", name: "  " }, "2"));
    await post(...signedText("1001", { bsuid: "SA.noname", name: null }, "3"));
    const b = await workspaceWithNumber("b", "2002", "en");
    await post(...signedText("2002", { bsuid: "SA.noname", name: null }, "4"));

    const names = async (workspaceId: string) =>
      (await prisma.contact.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } })).map((c) => c.displayName);
    expect(await names(a.workspaceId)).toEqual(["سارة", "+966502222222", "عميل واتساب"]);
    expect(await names(b.workspaceId)).toEqual(["WhatsApp customer"]);
  });

  test("4096-char text stored; image with caption → contentType IMAGE, body = caption", async () => {
    const a = await workspaceWithNumber("a", "1001");
    await post(...signedText("1001", ahmad, "x".repeat(4096)));
    await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, { type: "image", image: { id: "m1", caption: "هل هذه متاحة؟" } })] })));
    await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, { type: "audio", audio: { id: "m2", voice: true } })] })));

    expect((await messagesOf(a.workspaceId)).map((m) => [m.contentType, m.body.length > 100 ? m.body.length : m.body])).toEqual([
      ["TEXT", 4096],
      ["IMAGE", "هل هذه متاحة؟"],
      ["AUDIO", ""],
    ]);
    expect(pendingAfter()).toBe(3);
  });

  test("unknown phone_number_id → 200, nothing stored; bad signature → 401, nothing stored; >1 MB → 413", async () => {
    await workspaceWithNumber("a", "1001");
    expect(await post(...signedText("9999", ahmad, "hi"))).toEqual({ status: 200 });

    const [raw] = signedText("1001", ahmad, "hi");
    expect(await post(raw, sign(raw, "not-the-secret"))).toEqual({ status: 401 });
    expect(await post(raw, null)).toEqual({ status: 401 });
    expect(await processWebhook(raw, sign(raw), { appSecret: "" })).toEqual({ status: 401 });

    const big = Buffer.alloc(1024 * 1024 + 1, 0x20);
    expect(await post(big, sign(big))).toEqual({ status: 413 });

    expect(await prisma.message.count()).toBe(0);
    expect(await prisma.contact.count()).toBe(0);
    expect(pendingAfter()).toBe(0);
  });

  test("signed but unparseable body → 500 and nothing stored; one bad item in a valid batch does not drop the next one", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const notJson = Buffer.from("{not json");
    expect(await post(notJson, sign(notJson))).toEqual({ status: 500 });
    expect(await post(...signed({ object: "page", entry: [] }))).toEqual({ status: 500 });
    expect(await prisma.message.count()).toBe(0);

    const batch = webhookBody("1001", { senders: [ahmad], messages: [{ type: "text", text: { body: "no id" } }, messageItem(ahmad, text("سليمة"))] });
    expect(await post(...signed(batch))).toEqual({ status: 500 }); // Meta retries; the stored one is de-duplicated
    expect((await messagesOf(a.workspaceId)).map((m) => m.body)).toEqual(["سليمة"]);
    expect(pendingAfter()).toBe(1);
  });

  test("a sender with neither phone nor BSUID is skipped; the batch is still acknowledged", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const batch = webhookBody("1001", { messages: [messageItem({}, text("من؟")), messageItem(ahmad, text("أنا"))] });
    expect(await post(...signed(batch))).toEqual({ status: 200 });
    expect((await messagesOf(a.workspaceId)).map((m) => m.body)).toEqual(["أنا"]);
  });

  test("cross-workspace: a second workspace's number never touches the first's contacts", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const b = await workspaceWithNumber("b", "2002");
    await post(...signedText("1001", ahmad, "إلى أ"));
    await post(...signedText("2002", ahmad, "إلى ب", { id: wamid() }));

    for (const ws of [a, b]) {
      expect(await prisma.contact.count({ where: { workspaceId: ws.workspaceId } })).toBe(1);
      expect(await messagesOf(ws.workspaceId)).toHaveLength(1);
    }
    const [ca, cb] = await Promise.all([a, b].map((ws) => prisma.contact.findFirstOrThrow({ where: { workspaceId: ws.workspaceId } })));
    expect(ca.id).not.toBe(cb.id);

    // The same wamid in both workspaces is two messages (unique per workspace).
    await post(...signedText("1001", ahmad, "x", { id: "wamid.shared" }));
    await post(...signedText("2002", ahmad, "x", { id: "wamid.shared" }));
    expect(await prisma.message.count({ where: { providerMessageId: "wamid.shared" } })).toBe(2);
  });

  test("logs during all of the above carry no phone, BSUID, name or text", async () => {
    const a = await workspaceWithNumber("a", "1001");
    const byPhone = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "B" } });
    await prisma.contactIdentity.create({ data: { workspaceId: a.workspaceId, contactId: byPhone.id, kind: "PHONE", value: "+966501234567", source: "MANUAL" } });
    const other = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "A" } });
    await prisma.contactIdentity.create({ data: { workspaceId: a.workspaceId, contactId: other.id, kind: "WHATSAPP_USER", value: "SA.ahmad0001", source: "WHATSAPP" } });

    await post(...signedText("1001", ahmad, "نص سري"));
    await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [{ type: "text", text: { body: "نص سري" } }] })));
    await post(...signed(webhookBody("1001", { messages: [messageItem({}, text("نص سري"))] })));
    await post(...signedText("9999", ahmad, "نص سري"));
    const notJson = Buffer.from("{نص سري");
    await post(notJson, sign(notJson));

    expect(logs.length).toBeGreaterThan(0);
    expectNoPii(logs.map((args) => ({ data: args })), ["SA.ahmad0001", "أحمد", "نص سري", "wamid."]);
  });

  describe("media (Part 3d)", () => {
    const mediaOf = (workspaceId: string) =>
      prisma.messageMedia.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" }, include: { message: { select: { contentType: true } } } });

    test("receive image → one message_media row PENDING, transcriptStatus NONE; audio → transcriptStatus PENDING", async () => {
      const a = await workspaceWithNumber("a", "1001");
      await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, image("media-img-1", "هل هذه متاحة؟"))] })));
      await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, audio("media-ogg-1"))] })));

      const rows = await mediaOf(a.workspaceId);
      expect(rows.map((r) => [r.kind, r.message.contentType, r.providerMediaId, r.mimeType, r.sha256, r.status, r.transcriptStatus, r.attempts])).toEqual([
        ["IMAGE", "IMAGE", "media-img-1", "image/jpeg", "sha-img", "PENDING", "NONE", 0],
        ["AUDIO", "AUDIO", "media-ogg-1", "audio/ogg; codecs=opus", "sha-ogg", "PENDING", "PENDING", 0],
      ]);
      expect(pendingAfter()).toBe(2);
    });

    test("same wamid twice → one message, one media row", async () => {
      const a = await workspaceWithNumber("a", "1001");
      const payload = webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, audio("media-ogg-2"), { id: "wamid.same-voice" })] });
      await Promise.all([post(...signed(payload)), post(...signed(payload))]);
      await post(...signed(payload));
      expect(await prisma.message.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
      expect(await prisma.messageMedia.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
    });

    test("video and audio without an id → message stored, no media row", async () => {
      const a = await workspaceWithNumber("a", "1001");
      await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, { type: "video", video: { id: "v1", mime_type: "video/mp4" } })] })));
      expect(await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, { type: "audio", audio: { voice: true } })] })))).toEqual({ status: 200 });
      expect(await prisma.message.count({ where: { workspaceId: a.workspaceId } })).toBe(2);
      expect(await prisma.messageMedia.count({ where: { workspaceId: a.workspaceId } })).toBe(0);
    });

    test("the scheduled turn prepares the media first (here WhatsApp downloads are not configured → retry later)", async () => {
      const a = await workspaceWithNumber("a", "1001");
      await prisma.agentSettings.upsert({ where: { workspaceId: a.workspaceId }, create: { workspaceId: a.workspaceId, enabled: true }, update: { enabled: true } });
      await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, audio("media-ogg-3"))] })));
      await flushAfter();
      const row = await prisma.messageMedia.findFirstOrThrow({ where: { workspaceId: a.workspaceId } });
      expect(row).toMatchObject({ status: "PENDING", attempts: 1, failureCode: "not_configured" });
      expect(row.nextAttemptAt).not.toBeNull();
    });

    test("logs of a media webhook contain no media id or caption", async () => {
      await workspaceWithNumber("a", "1001");
      await post(...signed(webhookBody("1001", { senders: [ahmad], messages: [messageItem(ahmad, image("media-secret-id", "تعليق سري"))] })));
      await post(...signed(webhookBody("9999", { senders: [ahmad], messages: [messageItem(ahmad, audio("media-secret-id"))] })));
      expectNoPii(logs.map((args) => ({ data: args })), ["media-secret-id", "تعليق سري", "sha-img"]);
    });
  });
});

describe("a customer who was deleted", () => {
  const contactOf = (workspaceId: string) => prisma.contact.findFirstOrThrow({ where: { workspaceId } });

  test("writes again → a new customer with only the new message", async () => {
    const a = await workspaceWithNumber("a", "1001");
    await post(...signedText("1001", ahmad, "رسالة قديمة"));
    const old = await contactOf(a.workspaceId);
    await prisma.contact.delete({ where: { id: old.id } });

    expect(await post(...signedText("1001", ahmad, "مرحباً"))).toEqual({ status: 200 });
    expect((await contactOf(a.workspaceId)).id).not.toBe(old.id);
    expect((await messagesOf(a.workspaceId)).map((m) => [m.seq, m.body])).toEqual([[1, "مرحباً"]]);
  });

  test.each([
    ["with a phone", ahmad],
    ["with a hidden phone", { ...ahmad, phone: undefined } as unknown as Sender],
  ])("a message that arrives during the deletion is stored once, under a new customer (%s)", async (_label, sender) => {
    const a = await workspaceWithNumber("a", "1001");
    await post(...signedText("1001", sender, "رسالة قديمة"));
    const old = await contactOf(a.workspaceId);

    const { done } = await vanishingContact(old.id);
    expect(await post(...signedText("1001", sender, "مرحباً"))).toEqual({ status: 200 });
    await done;

    expect(await prisma.contact.count({ where: { workspaceId: a.workspaceId } })).toBe(1);
    expect((await contactOf(a.workspaceId)).id).not.toBe(old.id);
    expect((await messagesOf(a.workspaceId)).map((m) => [m.seq, m.body])).toEqual([[1, "مرحباً"]]);
  });

  test("messages and deletions started together: the webhook never fails", async () => {
    const a = await workspaceWithNumber("a", "1001");
    for (let i = 0; i < 12; i++) {
      await post(...signedText("1001", ahmad, "رسالة قديمة"));
      const { id } = await contactOf(a.workspaceId);
      const incoming = post(...signedText("1001", ahmad, "مرحباً"));
      await new Promise((resolve) => setTimeout(resolve, i * 3));
      // The order deleteContact uses: conversations, then the customer. Either side may be cancelled by the database.
      const deletion = prisma
        .$transaction(async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "conversation" WHERE "contactId" = ${id} FOR UPDATE`;
          await tx.contact.deleteMany({ where: { id } });
        })
        .catch(() => undefined);
      expect(await incoming).toEqual({ status: 200 });
      await deletion;
      await prisma.contact.deleteMany({ where: { workspaceId: a.workspaceId } });
    }
  });
});
