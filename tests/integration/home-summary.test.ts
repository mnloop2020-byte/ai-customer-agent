import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { confirmAppointment, createAppointmentRequest } from "@/modules/crm/appointments";
import { createContact, listContacts, setNextStep } from "@/modules/crm/contacts";
import type { WorkspaceTemplate } from "@/modules/crm/templates";
import { getHomeSummary } from "@/modules/home/summary";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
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

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Riyadh is UTC+3: local 10:00 on 2026-12-14 is 07:00 UTC. */
const NOW = new Date("2026-12-14T07:00:00Z");

async function workspace(prefix: string, template: WorkspaceTemplate = "CLINIC") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "محمد الحافظي");
  await createWorkspace(owner.headers, { name: `منشأة ${prefix}`, template });
  const ctx = await requireWorkspaceContext(owner.headers);
  return { headers: owner.headers, workspaceId: ctx.workspaceId };
}

async function staffOf(ownerHeaders: Headers, prefix: string) {
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(ownerHeaders, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  return staff.headers;
}

/** A customer with one Web Chat conversation carrying the given flags. */
async function customer(w: { headers: Headers; workspaceId: string }, name: string, flags: { needsHuman?: boolean; awaitingReply?: boolean } = {}) {
  const { contactId } = await createContact(w.headers, { displayName: name });
  const conversation = await prisma.conversation.create({
    data: { workspaceId: w.workspaceId, contactId, channel: "WEB_CHAT", needsHuman: !!flags.needsHuman, awaitingReply: !!flags.awaitingReply },
  });
  return { contactId, conversationId: conversation.id };
}

async function openQuestion(workspaceId: string, conversationId: string, seq: number, status: "OPEN" | "DISMISSED" = "OPEN") {
  const message = await prisma.message.create({
    data: { workspaceId, conversationId, seq, direction: "INBOUND", senderType: "CONTACT", body: "هل عندكم مواقف؟", status: "RECEIVED" },
  });
  await prisma.unansweredQuestion.create({
    data: { workspaceId, conversationId, messageId: message.id, question: "مواقف", status },
  });
}

describe("getHomeSummary — what is waiting", () => {
  test("waiting counts equal the customers filters; a contact with both flags counts once in the total", async () => {
    const w = await workspace("a");
    await customer(w, "سارة", { needsHuman: true, awaitingReply: true });
    await customer(w, "خالد", { awaitingReply: true });
    await customer(w, "نورة");
    const due = await customer(w, "ليلى");
    await setNextStep(w.headers, due.contactId, { text: "اتصال", dueAt: new Date(NOW.getTime() - DAY) });
    const later = await customer(w, "فهد");
    await setNextStep(w.headers, later.contactId, { text: "اتصال", dueAt: new Date(NOW.getTime() + 2 * DAY) });

    const s = await getHomeSummary(w.headers, NOW);

    expect(s.waiting.needsYou).toBe((await listContacts(w.headers, { needsHuman: true })).items.length);
    expect(s.waiting.awaitingReply).toBe((await listContacts(w.headers, { awaitingReply: true })).items.length);
    expect(s.waiting).toMatchObject({ needsYou: 1, awaitingReply: 2, dueToday: 1, pendingAppointments: 0, unanswered: 0 });
    // attention contacts (سارة, خالد) + due today (ليلى) — سارة once
    expect(s.waitingTotal).toBe(3);
  });

  test("open unanswered questions are counted; dismissed ones are not", async () => {
    const w = await workspace("a");
    const c = await customer(w, "سارة");
    await openQuestion(w.workspaceId, c.conversationId, 1);
    await openQuestion(w.workspaceId, c.conversationId, 2, "DISMISSED");

    const s = await getHomeSummary(w.headers, NOW);
    expect(s.waiting.unanswered).toBe(1);
    expect(s.waitingTotal).toBe(1);
  });

  test("a clinic gets pending requests and today's confirmed appointments, soonest first", async () => {
    const w = await workspace("a");
    const request = async (name: string) => {
      const { contactId } = await customer(w, name);
      return (await createAppointmentRequest(w.headers, contactId, { service: "تنظيف", preferredTimeText: "مساءً" })).requestId;
    };
    await request("سارة");
    await request("خالد");
    const late = await request("نورة");
    const early = await request("ليلى");
    const tomorrow = await request("فهد");
    await confirmAppointment(w.headers, late, new Date("2026-12-14T13:00:00Z")); // 16:00 local
    await confirmAppointment(w.headers, early, new Date("2026-12-14T07:30:00Z")); // 10:30 local
    await confirmAppointment(w.headers, tomorrow, new Date("2026-12-14T21:30:00Z")); // 00:30 local tomorrow

    const s = await getHomeSummary(w.headers, NOW);
    expect(s.waiting.pendingAppointments).toBe(2);
    expect(s.todayAppointments?.total).toBe(2);
    expect(s.todayAppointments?.items.map((a) => [a.contactName, a.service, a.at.toISOString()])).toEqual([
      ["ليلى", "تنظيف", "2026-12-14T07:30:00.000Z"],
      ["نورة", "تنظيف", "2026-12-14T13:00:00.000Z"],
    ]);
  });

  test("a workspace without appointments gets null, not zero", async () => {
    const w = await workspace("a", "GENERAL");
    const s = await getHomeSummary(w.headers, NOW);
    expect(s.waiting.pendingAppointments).toBeNull();
    expect(s.todayAppointments).toBeNull();
  });

  test("another workspace's customers and questions are never counted", async () => {
    const a = await workspace("a");
    const b = await workspace("b");
    const c = await customer(b, "سارة", { needsHuman: true, awaitingReply: true });
    await openQuestion(b.workspaceId, c.conversationId, 1);

    const s = await getHomeSummary(a.headers, NOW);
    expect(s.waiting).toMatchObject({ needsYou: 0, awaitingReply: 0, dueToday: 0, unanswered: 0 });
    expect(s.waitingTotal).toBe(0);
  });

  test("the greeting follows the workspace's local hour and uses the first name", async () => {
    const w = await workspace("a");
    expect(await getHomeSummary(w.headers, new Date("2026-12-14T02:00:00Z"))).toMatchObject({ greeting: "morning", firstName: "محمد" }); // 05:00
    expect((await getHomeSummary(w.headers, new Date("2026-12-14T10:00:00Z"))).greeting).toBe("evening"); // 13:00
    expect((await getHomeSummary(w.headers, new Date("2026-12-13T23:00:00Z"))).greeting).toBe("evening"); // 02:00
  });

  test("staff see the same waiting counts", async () => {
    const w = await workspace("a");
    const staff = await staffOf(w.headers, "a");
    await customer(w, "سارة", { needsHuman: true });
    expect((await getHomeSummary(staff, NOW)).waiting.needsYou).toBe(1);
  });
});
