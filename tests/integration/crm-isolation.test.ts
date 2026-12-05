import { afterAll, beforeEach, describe, expect, test } from "vitest";
import type { LeadStatus } from "@/generated/prisma/client";
import { archiveKnowledgeItem, createKnowledgeItem, listKnowledgeItems, updateKnowledgeItem } from "@/modules/agent/knowledge";
import { countAttention, inboxChanges, listInbox } from "@/modules/inbox/list";
import { createQuickReply, deleteQuickReply, listQuickReplies, updateQuickReply } from "@/modules/inbox/quick-replies";
import { markConversationRead } from "@/modules/inbox/read-state";
import { answerUnanswered, countOpenUnanswered, dismissUnanswered, listOpenUnanswered } from "@/modules/agent/unanswered";
import { listActivity } from "@/modules/crm/activity";
import {
  confirmAppointment,
  createAppointmentRequest,
  declineAppointment,
  listAppointmentRequests,
} from "@/modules/crm/appointments";
import { currentConsent, recordConsent } from "@/modules/crm/consent";
import {
  completeNextStep,
  createContact,
  getContact,
  listContacts,
  setAssignee,
  setNextStep,
  updateContact,
} from "@/modules/crm/contacts";
import { openLead, setLeadStatus, updateLead, updateLeadDetails } from "@/modules/crm/leads";
import { addNote, deleteNote, editNote } from "@/modules/crm/notes";
import { appendMessageInTx, openConversationInTx } from "@/modules/messaging/conversations";
import { getContactConversation, resumeAgent, sendStaffMessage, staffMessagesAfter } from "@/modules/messaging/staff";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember, listMembers } from "@/modules/workspaces/members";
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

const DAY = 24 * 60 * 60 * 1000;

/** A clinic with a staff member and one customer carrying every kind of CRM row. */
async function clinic(prefix: string) {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, `Owner ${prefix}`);
  await createWorkspace(owner.headers, { name: `Clinic ${prefix}`, template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, `Staff ${prefix}`);
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  const staffMemberId = (await listMembers(owner.headers)).find((m) => m.role === "staff")!.memberId;

  const h = owner.headers;
  const { contactId } = await createContact(h, { displayName: `Customer ${prefix}`, phone: "0551234567", marketingConsent: true });
  await setAssignee(h, contactId, staffMemberId);
  await setNextStep(h, contactId, { text: "call", dueAt: new Date(Date.now() + DAY) });
  const { leadId } = await openLead(h, contactId, { title: "cleaning", valueAmount: 500 });
  await updateLeadDetails(h, leadId, { service: "cleaning" }, { type: "STAFF" });
  const { requestId } = await createAppointmentRequest(h, contactId, { service: "cleaning", preferredTimeText: "Sunday", leadId });
  const { noteId } = await addNote(h, contactId, "note");
  return { headers: h, ctx, staffMemberId, contactId, leadId, requestId, noteId };
}

/** Every CRM row of a workspace, read with the raw client, for before/after comparison. */
async function crmSnapshot(workspaceId: string) {
  const where = { where: { workspaceId }, orderBy: { id: "asc" as const } };
  return {
    contacts: await prisma.contact.findMany(where),
    identities: await prisma.contactIdentity.findMany(where),
    leads: await prisma.lead.findMany(where),
    appointments: await prisma.appointmentRequest.findMany(where),
    notes: await prisma.contactNote.findMany(where),
    consents: await prisma.contactConsent.findMany(where),
    activity: await prisma.contactActivity.findMany(where),
  };
}

async function expectNotFound(promise: Promise<unknown>) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "NOT_FOUND");
}

async function expectValidation(promise: Promise<unknown>) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === "VALIDATION");
}

describe("CRM cross-workspace isolation", () => {
  test("every CRM function called by A with B's ids → NOT_FOUND, and B's data is unchanged", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const before = await crmSnapshot(b.ctx.workspaceId);
    const soon = new Date(Date.now() + DAY);

    // contacts
    await expectNotFound(getContact(a.headers, b.contactId));
    await expectNotFound(updateContact(a.headers, b.contactId, { displayName: "x", phone: "0550000000" }));
    await expectNotFound(setAssignee(a.headers, b.contactId, a.staffMemberId));
    await expectNotFound(setAssignee(a.headers, a.contactId, b.staffMemberId)); // B's member on A's customer
    await expectNotFound(setNextStep(a.headers, b.contactId, { text: "x", dueAt: soon }));
    await expectNotFound(completeNextStep(a.headers, b.contactId));
    // leads
    await expectNotFound(openLead(a.headers, b.contactId, { title: "x" }));
    await expectNotFound(updateLead(a.headers, b.leadId, { title: "x", valueAmount: 1 }));
    await expectNotFound(setLeadStatus(a.headers, b.leadId, "LOST", "x"));
    await expectNotFound(updateLeadDetails(a.headers, b.leadId, { service: "x" }, { type: "STAFF" }));
    // appointments
    await expectNotFound(createAppointmentRequest(a.headers, b.contactId, { service: "x", preferredTimeText: "x" }));
    await expectNotFound(
      createAppointmentRequest(a.headers, a.contactId, { service: "x", preferredTimeText: "x", leadId: b.leadId }),
    );
    await expectNotFound(confirmAppointment(a.headers, b.requestId, soon));
    await expectNotFound(declineAppointment(a.headers, b.requestId, "x"));
    // notes, consent, activity
    await expectNotFound(addNote(a.headers, b.contactId, "x"));
    await expectNotFound(editNote(a.headers, b.noteId, "x"));
    await expectNotFound(deleteNote(a.headers, b.noteId));
    await expectNotFound(recordConsent(a.headers, b.contactId, "REVOKED", "MANUAL"));
    await expectNotFound(listActivity(a.headers, b.contactId));
    expect((await currentConsent(a.ctx, b.contactId)).status).toBe("NONE");

    // Lists show only A's rows, even when searching B's customer by name or phone.
    const list = await listContacts(a.headers, {});
    expect(list.items.map((i) => i.id)).toEqual([a.contactId]);
    expect((await listContacts(a.headers, { q: "Customer b" })).items).toEqual([]);
    expect(list.counts).toEqual({ NEW: 1, QUALIFIED: 0, CONVERTED: 0, LOST: 0 });
    const appointments = await listAppointmentRequests(a.headers);
    expect(appointments.pending.map((i) => i.id)).toEqual([a.requestId]);

    expect(await crmSnapshot(b.ctx.workspaceId)).toEqual(before);
  });

  test("scopedDb refuses tenant relations of non-tenant models and cross-workspace writes", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const db = scopedDb(a.ctx);

    await expect(db.organization.findMany({ include: { tenantContacts: true } })).rejects.toThrow(/tenant relation/);
    await expect(db.organization.findMany({ select: { tenantLeads: true } })).rejects.toThrow(/tenant relation/);
    await expect(db.member.findMany({ include: { assignedContacts: true } })).rejects.toThrow(/tenant relation/);
    await expect(db.member.findMany({ include: { authoredNotes: true } })).rejects.toThrow(/tenant relation/);

    expect(await db.contact.findMany({ where: { workspaceId: b.ctx.workspaceId } })).toEqual([]);
    expect(await db.lead.findUnique({ where: { id: b.leadId } })).toBeNull();
    await expect(
      db.contact.create({ data: { workspaceId: b.ctx.workspaceId, displayName: "planted" } }),
    ).rejects.toThrow(/another workspace/);
    await expect(db.contact.update({ where: { id: a.contactId }, data: { workspaceId: b.ctx.workspaceId } })).rejects.toThrow(
      /another workspace/,
    );
    expect((await db.contact.updateMany({ where: { id: b.contactId }, data: { displayName: "x" } })).count).toBe(0);
    expect((await db.contactNote.deleteMany({ where: { id: b.noteId } })).count).toBe(0);

    // The database itself refuses a link across workspaces, even when the scope is bypassed.
    await expect(
      prisma.lead.create({ data: { workspaceId: a.ctx.workspaceId, contactId: b.contactId, title: "x", currency: "SAR" } }),
    ).rejects.toThrow();
    expect(await prisma.contact.count({ where: { displayName: "planted" } })).toBe(0);
  });

  test("messaging: B's staff on A's conversation → NOT_FOUND for every staff function, nothing written", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const conversationId = await scopedDb(a.ctx).$transaction(async (tx) => {
      const { conversationId } = await openConversationInTx(tx, { contactId: a.contactId, channel: "WEB_CHAT" });
      await appendMessageInTx(tx, conversationId, { direction: "INBOUND", senderType: "CONTACT", body: "hi", status: "RECEIVED" });
      return conversationId;
    });

    await expectNotFound(getContactConversation(b.headers, a.contactId));
    await expectNotFound(staffMessagesAfter(b.headers, conversationId, 0));
    await expectNotFound(sendStaffMessage(b.headers, conversationId, { clientMessageId: crypto.randomUUID(), body: "x" }));
    expect(await prisma.message.count({ where: { conversationId } })).toBe(1);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).awaitingReply).toBe(true);
  });

  test("agent: workspace B cannot read/answer/dismiss A's questions, edit A's items, resume A's conversation", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const item = await createKnowledgeItem(a.headers, { kind: "FAQ", title: "parking", body: "free parking" });
    const { conversationId, questionId } = await scopedDb(a.ctx).$transaction(async (tx) => {
      const { conversationId } = await openConversationInTx(tx, { contactId: a.contactId, channel: "WEB_CHAT" });
      const message = await appendMessageInTx(tx, conversationId, { direction: "INBOUND", senderType: "CONTACT", body: "parking?", status: "RECEIVED" });
      await tx.conversation.updateMany({ where: { id: conversationId }, data: { needsHuman: true, needsHumanReason: "AGENT_UNKNOWN", agentPaused: true } });
      const question = await tx.unansweredQuestion.create({
        data: { workspaceId: a.ctx.workspaceId, conversationId, messageId: message.id, question: "parking?" },
      });
      return { conversationId, questionId: question.id };
    });

    expect(await listOpenUnanswered(b.headers)).toEqual([]);
    expect(await countOpenUnanswered(b.headers)).toBe(0);
    expect(await listKnowledgeItems(b.headers)).toEqual([]);
    await expectNotFound(answerUnanswered(b.headers, questionId, { title: "x", body: "y" }));
    await expectNotFound(dismissUnanswered(b.headers, questionId));
    await expectNotFound(updateKnowledgeItem(b.headers, item.id, { kind: "FAQ", title: "x", body: "y" }));
    await expectNotFound(archiveKnowledgeItem(b.headers, item.id));
    await expectNotFound(resumeAgent(b.headers, conversationId));

    expect((await prisma.unansweredQuestion.findUniqueOrThrow({ where: { id: questionId } })).status).toBe("OPEN");
    expect(await prisma.knowledgeItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ title: "parking", status: "ACTIVE" });
    expect(await prisma.knowledgeItem.count({ where: { workspaceId: b.ctx.workspaceId } })).toBe(0);
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).toMatchObject({ needsHuman: true, agentPaused: true });
  });

  test("inbox: workspace B lists/changes/counts none of A's conversations and cannot mark them read (NOT_FOUND)", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const conversationId = await scopedDb(a.ctx).$transaction(async (tx) => {
      const { conversationId } = await openConversationInTx(tx, { contactId: a.contactId, channel: "WEB_CHAT" });
      await appendMessageInTx(tx, conversationId, { direction: "INBOUND", senderType: "CONTACT", body: "hi", status: "RECEIVED" });
      return conversationId;
    });

    const page = await listInbox(b.headers, {});
    expect(page.items).toEqual([]);
    expect(page.counts).toEqual({ all: 0, unread: 0, needsHuman: 0, attention: 0 });
    expect((await inboxChanges(b.headers, { since: new Date(0).toISOString() })).items).toEqual([]);
    expect(await countAttention(b.headers)).toBe(0);
    expect((await listInbox(b.headers, { q: "Customer a" })).items).toEqual([]);
    await expectNotFound(markConversationRead(b.headers, conversationId, 1));
    expect(await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } })).toMatchObject({ lastReadSeq: 0, unreadCount: 1 });
    expect((await listInbox(a.headers, {})).items.map((i) => i.conversationId)).toEqual([conversationId]);
  });

  test("workspace B cannot list, edit or delete A's saved replies (NOT_FOUND / empty)", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const reply = await createQuickReply(a.headers, { title: "ترحيب", body: "أهلاً" });
    expect(await listQuickReplies(b.headers)).toEqual([]);
    await expectNotFound(updateQuickReply(b.headers, reply.id, { title: "x", body: "y" }));
    await expectNotFound(deleteQuickReply(b.headers, reply.id));
    expect(await listQuickReplies(a.headers)).toEqual([expect.objectContaining({ id: reply.id, body: "أهلاً" })]);
  });

  test("the consent log is append-only: scopedDb refuses to update or delete its rows", async () => {
    const a = await clinic("a");
    const db = scopedDb(a.ctx);
    const before = await crmSnapshot(a.ctx.workspaceId);
    const consentId = before.consents[0].id;

    await expect(db.contactConsent.update({ where: { id: consentId }, data: { status: "REVOKED" } })).rejects.toThrow(/append-only/);
    await expect(db.contactConsent.updateMany({ data: { status: "REVOKED" } })).rejects.toThrow(/append-only/);
    await expect(db.contactConsent.delete({ where: { id: consentId } })).rejects.toThrow(/append-only/);
    await expect(db.contactConsent.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(
      db.contactConsent.upsert({ where: { id: consentId }, create: { workspaceId: a.ctx.workspaceId, contactId: a.contactId, status: "REVOKED", source: "MANUAL" }, update: { status: "REVOKED" } }),
    ).rejects.toThrow(/append-only/);

    expect(await crmSnapshot(a.ctx.workspaceId)).toEqual(before);
  });
});

describe("CRM input from the screen", () => {
  // Server actions accept any serializable value, so a crafted request can send an object where an id
  // belongs; Prisma would read `{ not: "" }` as a filter. Ids must be plain non-empty strings.
  test("an id that is not a plain string → VALIDATION, and nothing changes", async () => {
    const a = await clinic("a");
    const before = await crmSnapshot(a.ctx.workspaceId);
    const soon = new Date(Date.now() + DAY);

    for (const bad of [{ not: "" } as unknown as string, "", "x".repeat(200)]) {
      await expectValidation(getContact(a.headers, bad));
      await expectValidation(updateContact(a.headers, bad, { displayName: "x" }));
      await expectValidation(setAssignee(a.headers, bad, a.staffMemberId));
      await expectValidation(setAssignee(a.headers, a.contactId, bad));
      await expectValidation(setNextStep(a.headers, bad, { text: "x", dueAt: soon }));
      await expectValidation(completeNextStep(a.headers, bad));
      await expectValidation(listContacts(a.headers, { cursor: bad }));
      await expectValidation(openLead(a.headers, bad, { title: "x" }));
      await expectValidation(updateLead(a.headers, bad, { title: "x" }));
      await expectValidation(setLeadStatus(a.headers, bad, "QUALIFIED"));
      await expectValidation(updateLeadDetails(a.headers, bad, { service: "x" }, { type: "STAFF" }));
      await expectValidation(createAppointmentRequest(a.headers, bad, { service: "x", preferredTimeText: "x" }));
      await expectValidation(confirmAppointment(a.headers, bad, soon));
      await expectValidation(declineAppointment(a.headers, bad, "x"));
      await expectValidation(addNote(a.headers, bad, "x"));
      await expectValidation(editNote(a.headers, bad, "x"));
      await expectValidation(deleteNote(a.headers, bad));
      await expectValidation(recordConsent(a.headers, bad, "REVOKED", "MANUAL"));
    }

    expect(await crmSnapshot(a.ctx.workspaceId)).toEqual(before);
  });

  test("an unknown lead status → VALIDATION (setting it or filtering by it)", async () => {
    const a = await clinic("a");
    const before = await crmSnapshot(a.ctx.workspaceId);
    const bogus = "WON" as unknown as LeadStatus;

    await expectValidation(setLeadStatus(a.headers, a.leadId, bogus));
    await expectValidation(listContacts(a.headers, { leadStatus: bogus }));

    expect(await crmSnapshot(a.ctx.workspaceId)).toEqual(before);
  });
});
