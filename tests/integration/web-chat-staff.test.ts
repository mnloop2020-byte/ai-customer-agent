import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createContact, getContact, listContacts } from "@/modules/crm/contacts";
import { getContactConversation, sendStaffMessage, staffMessagesAfter } from "@/modules/messaging/staff";
import { resolvePublicChat, startVisitorChat, visitorMessages, type PublicChatScope } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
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

/** A clinic with Web Chat on, an owner and a staff member. */
async function clinic(prefix: string) {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `عيادة ${prefix}`, template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);

  const org = await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { webChatEnabled: true } });
  const scope = (await resolvePublicChat(org.slug)) as PublicChatScope;
  return { owner: owner.headers, staff: staff.headers, staffUserId: staff.userId, ctx, scope };
}

async function visitor(scope: PublicChatScope, name = "سارة", body = "أريد موعداً") {
  const { token, message } = await startVisitorChat(scope, {
    token: null,
    name,
    clientMessageId: randomUUID(),
    body,
    ip: `203.0.113.${Math.floor(Math.random() * 200)}`,
  });
  const identity = await prisma.contactIdentity.findFirstOrThrow({ where: { kind: "WEB_VISITOR", contact: { displayName: name } } });
  return { token, message, contactId: identity.contactId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("staff side of web chat", () => {
  test("staff reply clears awaitingReply and appears in visitorMessages with the workspace name", async () => {
    const c = await clinic("a");
    const v = await visitor(c.scope);

    const conv = await getContactConversation(c.staff, v.contactId);
    expect(conv).not.toBeNull();
    expect(conv!.channel).toBe("WEB_CHAT");
    expect(conv!.lastSeq).toBe(1);
    expect(conv!.messages.map((m) => [m.direction, m.senderName, m.body])).toEqual([["INBOUND", "سارة", "أريد موعداً"]]);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv!.conversationId } })).awaitingReply).toBe(true);

    const reply = await sendStaffMessage(c.staff, conv!.conversationId, { clientMessageId: randomUUID(), body: "متاح الخميس" });
    expect(reply).toMatchObject({ seq: 2, direction: "OUTBOUND", senderType: "USER", senderName: "أحمد", status: "SENT" });
    const row = await prisma.message.findUniqueOrThrow({ where: { id: reply.id } });
    expect(row.senderUserId).toBe(c.staffUserId);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv!.conversationId } })).awaitingReply).toBe(false);

    // The owner has the same rights.
    await sendStaffMessage(c.owner, conv!.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });

    const seen = await visitorMessages(c.scope, v.token, 1);
    expect(seen.messages.map((m) => [m.seq, m.senderName])).toEqual([
      [2, "عيادة a"],
      [3, "عيادة a"],
    ]);

    const after = await staffMessagesAfter(c.owner, conv!.conversationId, 1);
    expect(after.lastSeq).toBe(3);
    expect(after.messages.map((m) => m.senderName)).toEqual(["أحمد", "المالكة"]);
  });

  test("getContactConversation returns the latest 100 messages, oldest first", async () => {
    const c = await clinic("a");
    const v = await visitor(c.scope);
    const conv = await prisma.conversation.findFirstOrThrow();
    await prisma.message.createMany({
      data: Array.from({ length: 119 }, (_, i) => ({
        workspaceId: c.ctx.workspaceId,
        conversationId: conv.id,
        seq: i + 2,
        direction: "INBOUND" as const,
        senderType: "CONTACT" as const,
        body: `m${i + 2}`,
        status: "RECEIVED" as const,
      })),
    });
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastSeq: 120 } });

    const result = await getContactConversation(c.staff, v.contactId);
    expect(result!.messages).toHaveLength(100);
    expect(result!.messages[0].seq).toBe(21);
    expect(result!.messages.at(-1)!.seq).toBe(120);
    expect(result!.lastSeq).toBe(120);
  });

  test("staff do not see the visitor's clientMessageIds, only their own", async () => {
    const c = await clinic("a");
    const v = await visitor(c.scope);
    const conv = (await getContactConversation(c.staff, v.contactId))!;
    expect(conv.messages[0].clientMessageId).toBeNull();
    const reply = await sendStaffMessage(c.staff, conv.conversationId, { clientMessageId: randomUUID(), body: "أهلاً" });
    expect(reply.clientMessageId).not.toBeNull();
    const after = await staffMessagesAfter(c.staff, conv.conversationId, 0);
    expect(after.messages.map((m) => m.clientMessageId === null)).toEqual([true, false]);
  });

  test("contact without a conversation → getContactConversation returns null", async () => {
    const c = await clinic("a");
    const { contactId } = await createContact(c.owner, { displayName: "بلا محادثة" });
    expect(await getContactConversation(c.staff, contactId)).toBeNull();
  });

  test("sendStaffMessage validates input and refuses WhatsApp until Part 3b", async () => {
    const c = await clinic("a");
    const v = await visitor(c.scope);
    const conv = (await getContactConversation(c.staff, v.contactId))!;
    await expectAppError(sendStaffMessage(c.staff, conv.conversationId, { clientMessageId: "x", body: "hi" }), "VALIDATION");
    await expectAppError(sendStaffMessage(c.staff, conv.conversationId, { clientMessageId: randomUUID(), body: " " }), "VALIDATION");
    await expectAppError(sendStaffMessage(c.staff, { not: "" } as unknown as string, { clientMessageId: randomUUID(), body: "hi" }), "VALIDATION");

    const wa = await scopedDb(c.ctx).conversation.create({
      data: { workspaceId: c.ctx.workspaceId, contactId: v.contactId, channel: "WHATSAPP" },
    });
    await expectAppError(sendStaffMessage(c.staff, wa.id, { clientMessageId: randomUUID(), body: "hi" }), "VALIDATION");
    expect(await prisma.message.count()).toBe(1);
  });

  test("listContacts({ awaitingReply: true }) returns only waiting customers and the count matches", async () => {
    const c = await clinic("a");
    const waiting = await visitor(c.scope, "سارة");
    const answered = await visitor(c.scope, "نورة");
    const { contactId: manual } = await createContact(c.owner, { displayName: "يدوي", phone: "0551234567" });
    const answeredConv = (await getContactConversation(c.staff, answered.contactId))!;
    await sendStaffMessage(c.staff, answeredConv.conversationId, { clientMessageId: randomUUID(), body: "تم" });

    const all = await listContacts(c.staff, {});
    expect(all.awaitingReplyCount).toBe(1);
    expect(Object.fromEntries(all.items.map((i) => [i.id, i.awaitingReply]))).toEqual({
      [waiting.contactId]: true,
      [answered.contactId]: false,
      [manual]: false,
    });

    const filtered = await listContacts(c.staff, { awaitingReply: true });
    expect(filtered.items.map((i) => i.id)).toEqual([waiting.contactId]);
    expect(filtered.awaitingReplyCount).toBe(1);
    expect(filtered.totalCount).toBe(3);

    await expectAppError(listContacts(c.staff, { awaitingReply: "yes" as unknown as boolean }), "VALIDATION");
  });

  test("webVisitor: a WEB_VISITOR identity and no phone/email", async () => {
    const c = await clinic("a");
    const v = await visitor(c.scope);
    const { contactId: manual } = await createContact(c.owner, { displayName: "يدوي", phone: "0551234567" });

    const items = (await listContacts(c.staff, {})).items;
    expect(items.find((i) => i.id === v.contactId)!.webVisitor).toBe(true);
    expect(items.find((i) => i.id === manual)!.webVisitor).toBe(false);
    expect((await getContact(c.staff, v.contactId)).webVisitor).toBe(true);
    expect((await getContact(c.staff, manual)).webVisitor).toBe(false);

    // Once staff record a phone for the visitor, they are no longer "unverified web visitor".
    await prisma.contactIdentity.create({
      data: { workspaceId: c.ctx.workspaceId, contactId: v.contactId, kind: "PHONE", value: "+966550000001", source: "MANUAL" },
    });
    expect((await getContact(c.staff, v.contactId)).webVisitor).toBe(false);
  });
});
