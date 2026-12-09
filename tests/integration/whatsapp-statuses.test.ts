import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { linkWhatsAppNumber, resolveWhatsAppNumber, type WhatsAppScope } from "@/modules/whatsapp/numbers";
import { applyStatus } from "@/modules/whatsapp/statuses";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { clearAfter } from "../helpers/after-queue";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearAfter();
});

afterAll(async () => {
  await redis.quit();
});

/** A workspace with a number and one outbound message already sent (status SENT, with its wamid). */
async function sentMessage(label: string, phoneNumberId: string, wamid: string) {
  const workspaceId = randomUUID();
  const slug = `${label}-${workspaceId.slice(0, 8)}`;
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug } });
  await linkWhatsAppNumber({ workspaceSlug: slug, phoneNumberId, wabaId: "waba-1", displayPhoneNumber: "+966 11 000 0000" });
  const db = scopedDb({ workspaceId });
  const contact = await prisma.contact.create({ data: { workspaceId, displayName: "أحمد" } });
  const conversation = await prisma.conversation.create({ data: { workspaceId, contactId: contact.id, channel: "WHATSAPP" } });
  const message = await db.$transaction((tx) =>
    appendMessageInTx(tx, conversation.id, { direction: "OUTBOUND", senderType: "AI", body: "رد", status: "SENT", providerMessageId: wamid }),
  );
  const scope = (await resolveWhatsAppNumber(phoneNumberId)) as WhatsAppScope;
  return { scope, messageId: message.id, conversationId: conversation.id };
}

const status = (scope: WhatsAppScope, wamid: string, s: "sent" | "delivered" | "read" | "failed", errorCode: string | null = null) =>
  applyStatus(scope, { kind: "status", phoneNumberId: scope.phoneNumberId, wamid, status: s, errorCode });

const stored = (id: string) => prisma.message.findUniqueOrThrow({ where: { id }, select: { status: true, failureCode: true } });

describe("WhatsApp delivery statuses", () => {
  test("sent → delivered → read moves forward; read then delivered stays READ; failed after read ignored; failed stores code", async () => {
    const m = await sentMessage("a", "1001", "wamid.OUT.1");
    const before = await prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId } });

    await status(m.scope, "wamid.OUT.1", "delivered");
    expect(await stored(m.messageId)).toEqual({ status: "DELIVERED", failureCode: null });
    const after = await prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId } });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime()); // open screens see the tick

    await status(m.scope, "wamid.OUT.1", "sent"); // late "sent"
    expect((await stored(m.messageId)).status).toBe("DELIVERED");
    await status(m.scope, "wamid.OUT.1", "read");
    expect((await stored(m.messageId)).status).toBe("READ");
    await status(m.scope, "wamid.OUT.1", "delivered");
    expect((await stored(m.messageId)).status).toBe("READ");
    await status(m.scope, "wamid.OUT.1", "failed", "131026");
    expect(await stored(m.messageId)).toEqual({ status: "READ", failureCode: null });

    // read arriving before delivered (out of order) → READ, and delivered afterwards does not move it back
    const n = await sentMessage("b", "2002", "wamid.OUT.2");
    await status(n.scope, "wamid.OUT.2", "read");
    await status(n.scope, "wamid.OUT.2", "delivered");
    expect((await stored(n.messageId)).status).toBe("READ");

    const f = await sentMessage("c", "3003", "wamid.OUT.3");
    await status(f.scope, "wamid.OUT.3", "delivered");
    await status(f.scope, "wamid.OUT.3", "failed", "131026");
    expect(await stored(f.messageId)).toEqual({ status: "FAILED", failureCode: "131026" });
    await status(f.scope, "wamid.OUT.3", "delivered"); // nothing moves a FAILED message
    expect((await stored(f.messageId)).status).toBe("FAILED");
  });

  test("unknown wamid or another workspace's wamid → nothing changes", async () => {
    const a = await sentMessage("a", "1001", "wamid.OUT.A");
    const b = await sentMessage("b", "2002", "wamid.OUT.B");

    await status(a.scope, "wamid.UNKNOWN", "read");
    await status(a.scope, "wamid.OUT.B", "read"); // b's message, reported on a's number
    expect((await stored(a.messageId)).status).toBe("SENT");
    expect((await stored(b.messageId)).status).toBe("SENT");
  });

  test("an inbound message with the same wamid is never touched by a status", async () => {
    const a = await sentMessage("a", "1001", "wamid.OUT.A");
    const db = scopedDb({ workspaceId: a.scope.workspaceId });
    const inbound = await db.$transaction((tx) =>
      appendMessageInTx(tx, a.conversationId, { direction: "INBOUND", senderType: "CONTACT", body: "x", status: "RECEIVED", providerMessageId: "wamid.IN.X" }),
    );
    await status(a.scope, "wamid.IN.X", "read");
    expect((await stored(inbound.id)).status).toBe("RECEIVED");
  });

  test("a failed status on an agent reply → the conversation awaits a reply, needs a person, agent paused", async () => {
    const m = await sentMessage("a", "1001", "wamid.OUT.F");
    await status(m.scope, "wamid.OUT.F", "failed", "131026");
    expect(await stored(m.messageId)).toEqual({ status: "FAILED", failureCode: "131026" });
    const c = await prisma.conversation.findUniqueOrThrow({ where: { id: m.conversationId } });
    expect([c.awaitingReply, c.needsHuman, c.needsHumanReason, c.agentPaused]).toEqual([true, true, "AGENT_ERROR", true]);

    await status(m.scope, "wamid.OUT.F", "failed", "131026"); // repeated webhook: nothing more happens
    expect((await stored(m.messageId)).status).toBe("FAILED");
  });
});
