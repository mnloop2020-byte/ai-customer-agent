import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listActivity } from "@/modules/crm/activity";
import {
  confirmAppointment,
  createAppointmentRequest,
  declineAppointment,
  listAppointmentRequests,
} from "@/modules/crm/appointments";
import { createContact, getContact } from "@/modules/crm/contacts";
import { openLead } from "@/modules/crm/leads";
import type { WorkspaceTemplate } from "@/modules/crm/templates";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function workspace(email: string, template: WorkspaceTemplate = "CLINIC") {
  const { headers } = await signUpVerified(email, undefined, "أحمد الاستقبال");
  await createWorkspace(headers, { name: `${email} ws`, template });
  const ctx = await requireWorkspaceContext(headers);
  const { contactId } = await createContact(headers, { displayName: "سارة" });
  return { headers, ctx, contactId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

const request = { service: "تنظيف أسنان", preferredTimeText: "الأحد مساءً" };
const DAY = 24 * 60 * 60 * 1000;

describe("createAppointmentRequest", () => {
  test("a clinic records a pending request linked to the open lead, with an activity entry", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const { leadId } = await openLead(headers, contactId, { title: "تنظيف" });
    const { requestId } = await createAppointmentRequest(headers, contactId, { ...request, leadId, source: "AGENT" });

    const row = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.source, row.leadId, row.service]).toEqual(["PENDING", "AGENT", leadId, "تنظيف أسنان"]);
    expect((await getContact(headers, contactId)).latestAppointment).toMatchObject({ id: requestId, source: "AGENT", status: "PENDING" });

    const entry = (await listActivity(headers, contactId)).find((e) => e.type === "APPOINTMENT_REQUESTED")!;
    expect([entry.actorType, entry.data]).toEqual(["AI", { appointmentId: requestId }]);
  });

  test("a template without appointments (real estate, general) → FORBIDDEN on create and list", async () => {
    for (const template of ["REAL_ESTATE", "GENERAL"] as const) {
      const { headers, contactId } = await workspace(`${template}@x.com`, template);
      await expectAppError(createAppointmentRequest(headers, contactId, request), "FORBIDDEN");
      await expectAppError(listAppointmentRequests(headers), "FORBIDDEN");
    }
    expect(await prisma.appointmentRequest.count()).toBe(0);
  });

  test("empty service or time → VALIDATION; a lead of another contact → NOT_FOUND", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    await expectAppError(createAppointmentRequest(headers, contactId, { service: " ", preferredTimeText: "x" }), "VALIDATION");
    await expectAppError(createAppointmentRequest(headers, contactId, { service: "x", preferredTimeText: "" }), "VALIDATION");

    const { contactId: other } = await createContact(headers, { displayName: "منى" });
    const { leadId } = await openLead(headers, other, { title: "x" });
    await expectAppError(createAppointmentRequest(headers, contactId, { ...request, leadId }), "NOT_FOUND");
  });
});

describe("deciding a request", () => {
  test("confirm requires a valid date and records who decided", async () => {
    const { headers, ctx, contactId } = await workspace("o@x.com");
    const member = await prisma.member.findFirstOrThrow({ where: { organizationId: ctx.workspaceId } });
    const { requestId } = await createAppointmentRequest(headers, contactId, request);

    await expectAppError(confirmAppointment(headers, requestId, new Date("nope")), "VALIDATION");
    const when = new Date(Date.now() + 2 * DAY);
    await confirmAppointment(headers, requestId, when);

    const row = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.confirmedFor, row.decidedByMemberId]).toEqual(["CONFIRMED", when, member.id]);
    expect(row.decidedAt).toBeInstanceOf(Date);
  });

  test("a request that was already decided → CONFLICT, and only one decision is logged (sequential and concurrent)", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const when = new Date(Date.now() + DAY);

    const { requestId: first } = await createAppointmentRequest(headers, contactId, request);
    await confirmAppointment(headers, first, when);
    await expectAppError(confirmAppointment(headers, first, when), "CONFLICT");
    await expectAppError(declineAppointment(headers, first, "لا يوجد طبيب"), "CONFLICT");

    const { requestId: second } = await createAppointmentRequest(headers, contactId, request);
    const results = await Promise.allSettled([
      confirmAppointment(headers, second, when),
      declineAppointment(headers, second),
      confirmAppointment(headers, second, when),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results.filter((r): r is PromiseRejectedResult => r.status === "rejected")) {
      expect((r.reason as AppError).code).toBe("CONFLICT");
    }

    const decisions = (await listActivity(headers, contactId)).filter(
      (e) => e.type === "APPOINTMENT_CONFIRMED" || e.type === "APPOINTMENT_DECLINED",
    );
    expect(decisions.map((e) => e.data?.appointmentId).sort()).toEqual([first, second].sort());
  });

  test("decline keeps an optional reason out of the activity log", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const { requestId } = await createAppointmentRequest(headers, contactId, request);
    await declineAppointment(headers, requestId, "الطبيب في إجازة");
    const row = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } });
    expect([row.status, row.declineReason]).toEqual(["DECLINED", "الطبيب في إجازة"]);
    expectNoPii(await listActivity(headers, contactId), ["الطبيب في إجازة", "تنظيف أسنان", "الأحد"]);
  });
});

describe("listAppointmentRequests", () => {
  test("pending (oldest first), upcoming confirmed (soonest first), and past", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const make = async () => (await createAppointmentRequest(headers, contactId, request)).requestId;
    const pending1 = await make();
    const pending2 = await make();
    const later = await make();
    const sooner = await make();
    const pastConfirmed = await make();
    const declined = await make();
    await confirmAppointment(headers, later, new Date(Date.now() + 5 * DAY));
    await confirmAppointment(headers, sooner, new Date(Date.now() + DAY));
    await confirmAppointment(headers, pastConfirmed, new Date(Date.now() - DAY));
    await declineAppointment(headers, declined);

    const list = await listAppointmentRequests(headers);
    expect(list.pending.map((i) => i.id)).toEqual([pending1, pending2]);
    expect(list.upcoming.map((i) => i.id)).toEqual([sooner, later]);
    expect(list.past.map((i) => i.id).sort()).toEqual([pastConfirmed, declined].sort());
    expect(list.pending[0]).toMatchObject({ contactId, contactName: "سارة", service: "تنظيف أسنان", source: "MANUAL" });
    expect(list.upcoming[0].decidedByName).toBe("أحمد الاستقبال");
  });
});

describe("listAppointmentRequests: phones and the expired window", () => {
  test("callbackPhone, the contact's phone (last used first) and windowExpired; a visitor with neither → nulls", async () => {
    const { headers, ctx } = await workspace("o@x.com");
    const { contactId: withPhone } = await createContact(headers, { displayName: "نورة", phone: "0551112222" });
    // A second phone the customer last wrote from (WhatsApp) wins over the one staff typed.
    await prisma.contactIdentity.create({
      data: { workspaceId: ctx.workspaceId, contactId: withPhone, kind: "PHONE", value: "+966553334444", source: "WHATSAPP", lastUsedAt: new Date() },
    });
    const { requestId: phoned } = await createAppointmentRequest(headers, withPhone, { ...request, source: "AGENT" });
    await prisma.appointmentRequest.update({ where: { id: phoned }, data: { callbackPhone: "+966501234567", windowExpired: true } });
    const { contactId: visitor } = await createContact(headers, { displayName: "زائر" });
    const { requestId: bare } = await createAppointmentRequest(headers, visitor, request);

    const { pending } = await listAppointmentRequests(headers);
    const byId = new Map(pending.map((i) => [i.id, i]));
    expect(byId.get(phoned)).toMatchObject({ callbackPhone: "+966501234567", contactPhone: "+966553334444", windowExpired: true });
    expect(byId.get(bare)).toMatchObject({ callbackPhone: null, contactPhone: null, windowExpired: false });
  });
});

describe("tenant isolation", () => {
  test("another workspace's contact or request → NOT_FOUND, and nothing changes", async () => {
    const a = await workspace("a@x.com");
    const b = await workspace("b@x.com");
    const { requestId } = await createAppointmentRequest(b.headers, b.contactId, request);

    await expectAppError(createAppointmentRequest(a.headers, b.contactId, request), "NOT_FOUND");
    await expectAppError(confirmAppointment(a.headers, requestId, new Date(Date.now() + DAY)), "NOT_FOUND");
    await expectAppError(declineAppointment(a.headers, requestId), "NOT_FOUND");
    expect(await listAppointmentRequests(a.headers)).toEqual({ pending: [], upcoming: [], past: [] });
    expect((await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("PENDING");
  });
});
