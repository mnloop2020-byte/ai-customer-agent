import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/shared/db/client";
import { resetDatabase } from "../setup/db";

// Database-level guarantees of the messaging schema. Uses raw `prisma` on purpose:
// these rules must hold even when application code is wrong.

beforeEach(async () => {
  await resetDatabase();
});

async function makeWorkspace(label: string) {
  const workspaceId = randomUUID();
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug: `${label}-${workspaceId}` } });
  const contact = await prisma.contact.create({ data: { workspaceId, displayName: "نورة" } });
  return { workspaceId, contactId: contact.id };
}

function conversation(workspaceId: string, contactId: string, channel: "WEB_CHAT" | "WHATSAPP" = "WEB_CHAT") {
  return prisma.conversation.create({ data: { workspaceId, contactId, channel } });
}

function message(workspaceId: string, conversationId: string, seq: number, clientMessageId?: string) {
  return prisma.message.create({
    data: {
      workspaceId,
      conversationId,
      seq,
      direction: "INBOUND",
      senderType: "CONTACT",
      body: "مرحبا",
      status: "RECEIVED",
      clientMessageId,
    },
  });
}

describe("messaging schema guarantees", () => {
  test("one conversation per contact and channel", async () => {
    const { workspaceId, contactId } = await makeWorkspace("a");
    await conversation(workspaceId, contactId, "WEB_CHAT");
    await expect(conversation(workspaceId, contactId, "WEB_CHAT")).rejects.toThrow();
    await conversation(workspaceId, contactId, "WHATSAPP"); // another channel is fine
    expect(await prisma.conversation.count()).toBe(2);
  });

  test("seq is unique per conversation, clientMessageId too", async () => {
    const { workspaceId, contactId } = await makeWorkspace("a");
    const c = await conversation(workspaceId, contactId);
    const clientId = randomUUID();
    await message(workspaceId, c.id, 1, clientId);
    await expect(message(workspaceId, c.id, 1)).rejects.toThrow();
    await expect(message(workspaceId, c.id, 2, clientId)).rejects.toThrow();
    await message(workspaceId, c.id, 2); // messages without a client id do not collide
    await message(workspaceId, c.id, 3);
    expect(await prisma.message.count()).toBe(3);
  });

  test("a conversation cannot point at another workspace's contact", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await expect(conversation(a.workspaceId, b.contactId)).rejects.toThrow();
    expect(await prisma.conversation.count()).toBe(0);
  });

  test("a message cannot point at another workspace's conversation", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    const inB = await conversation(b.workspaceId, b.contactId);
    await expect(message(a.workspaceId, inB.id, 1)).rejects.toThrow();
    expect(await prisma.message.count()).toBe(0);
  });

  test("deleting a contact removes its conversations and messages", async () => {
    const { workspaceId, contactId } = await makeWorkspace("a");
    const c = await conversation(workspaceId, contactId);
    await message(workspaceId, c.id, 1);
    await prisma.contact.delete({ where: { id: contactId } });
    expect([await prisma.conversation.count(), await prisma.message.count()]).toEqual([0, 0]);
  });

  test("webChatEnabled defaults to false", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: workspaceId } });
    expect(org.webChatEnabled).toBe(false);
  });

  test("contactIdentity.lastUsedAt is optional", async () => {
    const { workspaceId, contactId } = await makeWorkspace("a");
    const at = new Date("2026-11-30T10:00:00Z");
    const visitor = await prisma.contactIdentity.create({
      data: { workspaceId, contactId, kind: "WEB_VISITOR", value: "hash", source: "WEB_CHAT", lastUsedAt: at },
    });
    const phone = await prisma.contactIdentity.create({
      data: { workspaceId, contactId, kind: "PHONE", value: "+966551234567", source: "MANUAL" },
    });
    expect([visitor.lastUsedAt, phone.lastUsedAt]).toEqual([at, null]);
  });

  test("conversation defaults: lastSeq 0, not awaiting a reply", async () => {
    const { workspaceId, contactId } = await makeWorkspace("a");
    const c = await conversation(workspaceId, contactId);
    expect([c.lastSeq, c.awaitingReply, c.lastInboundAt, c.lastOutboundAt]).toEqual([0, false, null, null]);
  });
});
