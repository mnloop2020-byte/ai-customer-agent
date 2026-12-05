import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { appendMessageInTx, openConversationInTx } from "@/modules/messaging/conversations";
import { linkWhatsAppNumber, numberOfWorkspace, resolveWhatsAppNumber } from "@/modules/whatsapp/numbers";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { resetDatabase } from "../setup/db";
import { expectNoPii } from "../helpers/crm";

beforeEach(async () => {
  await resetDatabase();
});

async function makeWorkspace(label: string) {
  const workspaceId = randomUUID();
  const slug = `${label}-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug } });
  return { workspaceId, slug };
}

const number = (phoneNumberId: string, displayPhoneNumber = "+966 50 123 4567") => ({
  phoneNumberId,
  wabaId: "waba-1",
  displayPhoneNumber,
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("WhatsApp number linking", () => {
  test("link then resolve by phoneNumberId → that workspace's scope", async () => {
    const a = await makeWorkspace("a");
    await linkWhatsAppNumber({ workspaceSlug: a.slug, ...number("1001") });

    expect(await resolveWhatsAppNumber("1001")).toEqual({ kind: "whatsapp", workspaceId: a.workspaceId, phoneNumberId: "1001" });
    expect(await numberOfWorkspace(a.workspaceId)).toEqual({ phoneNumberId: "1001" });
  });

  test("relinking a workspace replaces its number; the same number on a second workspace → CONFLICT", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await linkWhatsAppNumber({ workspaceSlug: a.slug, ...number("1001") });
    await linkWhatsAppNumber({ workspaceSlug: a.slug, ...number("1002") });

    expect(await resolveWhatsAppNumber("1001")).toBeNull();
    expect(await resolveWhatsAppNumber("1002")).toMatchObject({ workspaceId: a.workspaceId });
    expect(await prisma.whatsAppNumber.count()).toBe(1);

    await expectAppError(linkWhatsAppNumber({ workspaceSlug: b.slug, ...number("1002") }), "CONFLICT");
    expect(await numberOfWorkspace(b.workspaceId)).toBeNull();
    expect(await resolveWhatsAppNumber("1002")).toMatchObject({ workspaceId: a.workspaceId });
  });

  test("unknown phoneNumberId → null; unknown slug → NOT_FOUND", async () => {
    expect(await resolveWhatsAppNumber("9999")).toBeNull();
    expect(await resolveWhatsAppNumber("")).toBeNull();
    await expectAppError(linkWhatsAppNumber({ workspaceSlug: "no-such-workspace", ...number("1001") }), "NOT_FOUND");
    expect(await prisma.whatsAppNumber.count()).toBe(0);
  });

  test("audit whatsapp.linked carries ids only", async () => {
    const a = await makeWorkspace("a");
    await linkWhatsAppNumber({ workspaceSlug: a.slug, ...number("106540352242922", "+966 55 765 4321") });

    const audits = await prisma.auditLog.findMany({ where: { workspaceId: a.workspaceId, action: "whatsapp.linked" } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorType: "SYSTEM", entityType: "WhatsAppNumber" });
    expectNoPii(
      audits.map((row) => ({ data: { metadata: row.metadata, entityId: row.entityId } })),
      ["+966 55 765 4321", "106540352242922"],
    );
  });
});

describe("message bodies per channel", () => {
  async function openWhatsApp() {
    const a = await makeWorkspace("a");
    const db = scopedDb({ workspaceId: a.workspaceId });
    const contact = await prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "أحمد" } });
    const { conversationId } = await db.$transaction((tx) =>
      openConversationInTx(tx, { contactId: contact.id, channel: "WHATSAPP" }),
    );
    return { db, conversationId };
  }

  const inbound = { direction: "INBOUND" as const, senderType: "CONTACT" as const, status: "RECEIVED" as const };

  test("appendMessageInTx: WhatsApp inbound body of 4096 chars is stored; 4097 → VALIDATION; staff body 2001 → VALIDATION", async () => {
    const c = await openWhatsApp();
    const stored = await c.db.$transaction((tx) =>
      appendMessageInTx(tx, c.conversationId, { ...inbound, body: "x".repeat(4096), bodySchema: "whatsappInbound", providerMessageId: "wamid.1" }),
    );
    expect(stored.body).toHaveLength(4096);
    expect(await prisma.message.findUniqueOrThrow({ where: { id: stored.id } })).toMatchObject({ providerMessageId: "wamid.1", contentType: "TEXT" });

    await expectAppError(
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, { ...inbound, body: "x".repeat(4097), bodySchema: "whatsappInbound" })),
      "VALIDATION",
    );
    await expectAppError(
      c.db.$transaction((tx) =>
        appendMessageInTx(tx, c.conversationId, { direction: "OUTBOUND", senderType: "USER", senderUserId: "u1", status: "PENDING", body: "x".repeat(2001) }),
      ),
      "VALIDATION",
    );
    // An empty WhatsApp text is still rejected: only non-text messages may have no body.
    await expectAppError(
      c.db.$transaction((tx) => appendMessageInTx(tx, c.conversationId, { ...inbound, body: "  ", bodySchema: "whatsappInbound" })),
      "VALIDATION",
    );
  });

  test("non-text message with empty caption is stored with its contentType", async () => {
    const c = await openWhatsApp();
    const voice = await c.db.$transaction((tx) =>
      appendMessageInTx(tx, c.conversationId, { ...inbound, body: "", contentType: "AUDIO", bodySchema: "caption", providerMessageId: "wamid.2" }),
    );
    const image = await c.db.$transaction((tx) =>
      appendMessageInTx(tx, c.conversationId, { ...inbound, body: " هل هذه متاحة؟ ", contentType: "IMAGE", bodySchema: "caption" }),
    );

    expect(await prisma.message.findUniqueOrThrow({ where: { id: voice.id } })).toMatchObject({ contentType: "AUDIO", body: "" });
    expect(await prisma.message.findUniqueOrThrow({ where: { id: image.id } })).toMatchObject({ contentType: "IMAGE", body: "هل هذه متاحة؟" });
  });
});
