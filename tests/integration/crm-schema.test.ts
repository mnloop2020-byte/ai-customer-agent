import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/shared/db/client";
import { resetDatabase } from "../setup/db";

// Database-level guarantees of the CRM schema. Uses raw `prisma` on purpose:
// these rules must hold even when application code is wrong.

beforeEach(async () => {
  await resetDatabase();
});

/** A workspace with one member, inserted directly (no auth needed for schema tests). */
async function makeWorkspace(label: string) {
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const memberId = randomUUID();
  await prisma.organization.create({ data: { id: workspaceId, name: label, slug: `${label}-${workspaceId}` } });
  await prisma.user.create({ data: { id: userId, name: label, email: `${userId}@x.test` } });
  await prisma.member.create({ data: { id: memberId, organizationId: workspaceId, userId, role: "owner" } });
  return { workspaceId, memberId };
}

async function makeContact(workspaceId: string, displayName = "سارة") {
  return prisma.contact.create({ data: { workspaceId, displayName } });
}

function lead(workspaceId: string, contactId: string, status: "NEW" | "QUALIFIED" | "CONVERTED" | "LOST" = "NEW") {
  return prisma.lead.create({ data: { workspaceId, contactId, status, title: "تنظيف أسنان", currency: "SAR" } });
}

describe("CRM schema guarantees", () => {
  test("a second open lead for the same contact is rejected by the database", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const contact = await makeContact(workspaceId);
    await lead(workspaceId, contact.id, "NEW");
    await expect(lead(workspaceId, contact.id, "QUALIFIED")).rejects.toThrow();
    expect(await prisma.lead.count()).toBe(1);
  });

  test("a closed lead does not block a new open one", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const contact = await makeContact(workspaceId);
    await lead(workspaceId, contact.id, "CONVERTED");
    await lead(workspaceId, contact.id, "LOST");
    await lead(workspaceId, contact.id, "NEW");
    expect(await prisma.lead.count()).toBe(3);
  });

  test("a contact cannot reference another workspace's member as assignee (composite FK)", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    await expect(
      prisma.contact.create({ data: { workspaceId: a.workspaceId, displayName: "x", assigneeMemberId: b.memberId } }),
    ).rejects.toThrow();
    const ok = await prisma.contact.create({
      data: { workspaceId: a.workspaceId, displayName: "y", assigneeMemberId: a.memberId },
    });
    expect(ok.assigneeMemberId).toBe(a.memberId);
  });

  test("a lead cannot reference another workspace's contact (composite FK)", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    const contactInB = await makeContact(b.workspaceId);
    await expect(lead(a.workspaceId, contactInB.id)).rejects.toThrow();
    expect(await prisma.lead.count()).toBe(0);
  });

  test("removing a member keeps the CRM rows and clears only the member reference", async () => {
    const { workspaceId, memberId } = await makeWorkspace("a");
    const contact = await prisma.contact.create({ data: { workspaceId, displayName: "x", assigneeMemberId: memberId } });
    const note = await prisma.contactNote.create({
      data: { workspaceId, contactId: contact.id, authorMemberId: memberId, body: "اتصل بعد العيد" },
    });
    const appointment = await prisma.appointmentRequest.create({
      data: { workspaceId, contactId: contact.id, service: "تنظيف", preferredTimeText: "الأحد مساءً", source: "MANUAL", decidedByMemberId: memberId },
    });
    const consent = await prisma.contactConsent.create({
      data: { workspaceId, contactId: contact.id, status: "GRANTED", source: "MANUAL", recordedByMemberId: memberId },
    });

    await prisma.member.delete({ where: { id: memberId } });

    const after = await prisma.contact.findUniqueOrThrow({ where: { id: contact.id } });
    expect([after.workspaceId, after.assigneeMemberId]).toEqual([workspaceId, null]);
    expect((await prisma.contactNote.findUniqueOrThrow({ where: { id: note.id } })).authorMemberId).toBeNull();
    expect((await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: appointment.id } })).decidedByMemberId).toBeNull();
    expect((await prisma.contactConsent.findUniqueOrThrow({ where: { id: consent.id } })).recordedByMemberId).toBeNull();
  });

  test("deleting a lead keeps its appointment requests, unlinked", async () => {
    const { workspaceId } = await makeWorkspace("a");
    const contact = await makeContact(workspaceId);
    const l = await lead(workspaceId, contact.id);
    const appointment = await prisma.appointmentRequest.create({
      data: { workspaceId, contactId: contact.id, leadId: l.id, service: "تنظيف", preferredTimeText: "غداً", source: "AGENT" },
    });
    await prisma.lead.delete({ where: { id: l.id } });
    const after = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: appointment.id } });
    expect([after.workspaceId, after.leadId]).toEqual([workspaceId, null]);
  });

  test("the same identity value cannot exist twice in one workspace, but can in two workspaces", async () => {
    const a = await makeWorkspace("a");
    const b = await makeWorkspace("b");
    const c1 = await makeContact(a.workspaceId, "one");
    const c2 = await makeContact(a.workspaceId, "two");
    const c3 = await makeContact(b.workspaceId, "three");
    const identity = (workspaceId: string, contactId: string) =>
      prisma.contactIdentity.create({
        data: { workspaceId, contactId, kind: "PHONE", value: "+966551234567", source: "MANUAL" },
      });

    await identity(a.workspaceId, c1.id);
    await expect(identity(a.workspaceId, c2.id)).rejects.toThrow();
    await identity(b.workspaceId, c3.id);
    expect(await prisma.contactIdentity.count()).toBe(2);
  });
});
