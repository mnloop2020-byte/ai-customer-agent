import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { confirmAppointment, createAppointmentRequest } from "@/modules/crm/appointments";
import { createContact, listContacts, setNextStep } from "@/modules/crm/contacts";
import { openLead, setLeadStatus } from "@/modules/crm/leads";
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

/** An agent run of `outcome` at `at`, triggered by its own customer message. */
async function agentRun(workspaceId: string, conversationId: string, seq: number, outcome: "ANSWERED" | "HANDOFF" | "UNKNOWN" | "FAILED", at: Date) {
  const message = await prisma.message.create({
    data: { workspaceId, conversationId, seq, direction: "INBOUND", senderType: "CONTACT", body: "سؤال", status: "RECEIVED" },
  });
  await prisma.agentRun.create({ data: { workspaceId, conversationId, triggerMessageId: message.id, outcome, createdAt: at } });
}

/** Sun–Thu 09:00–17:00. */
const WEEKDAY_HOURS = {
  sun: [{ open: "09:00", close: "17:00" }],
  mon: [{ open: "09:00", close: "17:00" }],
  tue: [{ open: "09:00", close: "17:00" }],
  wed: [{ open: "09:00", close: "17:00" }],
  thu: [{ open: "09:00", close: "17:00" }],
  fri: [],
  sat: [],
};

async function setHours(workspaceId: string, openingHours: object) {
  await prisma.agentSettings.upsert({ where: { workspaceId }, create: { workspaceId, openingHours }, update: { openingHours } });
}

describe("getHomeSummary — what the assistant did in 7 days", () => {
  test("counts answered and handed-off runs of the last 7 days only", async () => {
    const w = await workspace("a");
    await setHours(w.workspaceId, WEEKDAY_HOURS);
    const c = await customer(w, "سارة");
    const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * HOUR);
    await agentRun(w.workspaceId, c.conversationId, 1, "ANSWERED", at(1));
    await agentRun(w.workspaceId, c.conversationId, 2, "ANSWERED", at(24));
    await agentRun(w.workspaceId, c.conversationId, 3, "ANSWERED", at(8 * 24)); // too old
    await agentRun(w.workspaceId, c.conversationId, 4, "HANDOFF", at(2));
    await agentRun(w.workspaceId, c.conversationId, 5, "UNKNOWN", at(3));
    await agentRun(w.workspaceId, c.conversationId, 6, "FAILED", at(4));

    expect((await getHomeSummary(w.headers, NOW)).agentWeek).toMatchObject({ answered: 2, handedOff: 2 });
  });

  test("an answer at night or on a holiday counts as while closed; one in opening hours does not", async () => {
    const w = await workspace("a");
    await setHours(w.workspaceId, WEEKDAY_HOURS);
    await prisma.closure.create({
      data: { workspaceId: w.workspaceId, name: "إجازة", startDate: new Date("2026-12-10T00:00:00Z"), endDate: new Date("2026-12-10T00:00:00Z") },
    });
    const c = await customer(w, "سارة");
    await agentRun(w.workspaceId, c.conversationId, 1, "ANSWERED", new Date("2026-12-13T23:00:00Z")); // Mon 02:00 local → closed
    await agentRun(w.workspaceId, c.conversationId, 2, "ANSWERED", new Date("2026-12-14T07:00:00Z")); // Mon 10:00 → open
    await agentRun(w.workspaceId, c.conversationId, 3, "ANSWERED", new Date("2026-12-10T07:00:00Z")); // Thu 10:00, holiday → closed
    await agentRun(w.workspaceId, c.conversationId, 4, "HANDOFF", new Date("2026-12-13T23:30:00Z")); // not an answer

    expect((await getHomeSummary(w.headers, new Date("2026-12-14T08:00:00Z"))).agentWeek).toEqual({ answered: 3, handedOff: 1, answeredWhileClosed: 2, hasEverRun: true });
  });

  test("a quiet week after earlier work is not 'never ran': hasEverRun stays true", async () => {
    const w = await workspace("a");
    expect((await getHomeSummary(w.headers, NOW)).agentWeek.hasEverRun).toBe(false);
    const c = await customer(w, "سارة");
    await agentRun(w.workspaceId, c.conversationId, 1, "ANSWERED", new Date(NOW.getTime() - 30 * DAY));
    expect((await getHomeSummary(w.headers, NOW)).agentWeek).toEqual({ answered: 0, handedOff: 0, answeredWhileClosed: 0, hasEverRun: true });
  });

  test("without opening hours nothing counts as while closed", async () => {
    const w = await workspace("a");
    const c = await customer(w, "سارة");
    await agentRun(w.workspaceId, c.conversationId, 1, "ANSWERED", new Date("2026-12-13T23:00:00Z"));
    expect((await getHomeSummary(w.headers, NOW)).agentWeek.answeredWhileClosed).toBe(0);
  });
});

describe("getHomeSummary — deals (owner only)", () => {
  async function lead(w: { headers: Headers; workspaceId: string }, name: string, status: "NEW" | "QUALIFIED" | "CONVERTED" | "LOST", valueAmount?: number, closedAt?: Date) {
    const { contactId } = await customer(w, name);
    const { leadId } = await openLead(w.headers, contactId, { title: "اهتمام", valueAmount });
    if (status !== "NEW") await setLeadStatus(w.headers, leadId, status, status === "LOST" ? "السعر" : undefined);
    if (closedAt) await prisma.lead.update({ where: { id: leadId }, data: { closedAt } });
  }

  test("closed this month (workspace time) and expected open value, summed per currency", async () => {
    const w = await workspace("a");
    const now = new Date("2026-12-14T07:00:00Z");
    await lead(w, "سارة", "CONVERTED", 1000, new Date("2026-11-30T21:30:00Z")); // Dec 1st 00:30 local → this month
    await lead(w, "خالد", "CONVERTED", undefined, new Date("2026-12-05T10:00:00Z")); // no value: counted, adds nothing
    await lead(w, "نورة", "CONVERTED", 500, new Date("2026-11-30T20:30:00Z")); // Nov 30 23:30 local → last month
    await lead(w, "ليلى", "QUALIFIED", 3000);
    await lead(w, "فهد", "NEW");
    await lead(w, "هند", "LOST", 9000);

    expect((await getHomeSummary(w.headers, now)).deals).toEqual({
      closedCount: 2,
      closed: [{ currency: "SAR", amount: "1000.00" }],
      expected: [{ currency: "SAR", amount: "3000.00" }],
    });
  });

  test("staff get null, not zeros", async () => {
    const w = await workspace("a");
    const staff = await staffOf(w.headers, "a");
    await lead(w, "سارة", "QUALIFIED", 3000);
    expect((await getHomeSummary(staff, NOW)).deals).toBeNull();
  });
});
