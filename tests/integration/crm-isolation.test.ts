import { afterAll, beforeEach, describe, expect, test } from "vitest";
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
});
