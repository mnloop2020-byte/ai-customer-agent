import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listActivity } from "@/modules/crm/activity";
import { createAppointmentRequest, recordAgentAppointmentInTx } from "@/modules/crm/appointments";
import { createContact } from "@/modules/crm/contacts";
import { applyLeadDetailsInTx, openLead, openLeadForAgentInTx, setLeadStatus, updateLeadDetails, type LeadDetails } from "@/modules/crm/leads";
import type { WorkspaceTemplate } from "@/modules/crm/templates";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { scopedDb, type ScopedTx } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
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

async function workspace(template: WorkspaceTemplate) {
  const { headers } = await signUpVerified("o@x.com", undefined, "أحمد الاستقبال");
  await createWorkspace(headers, { name: "منشأة", template });
  const ctx = await requireWorkspaceContext(headers);
  const { contactId } = await createContact(headers, { displayName: "سارة" });
  const inTx = <T>(fn: (tx: ScopedTx) => Promise<T>) => scopedDb({ workspaceId: ctx.workspaceId }).$transaction(fn);
  return { headers, ctx, workspaceId: ctx.workspaceId, contactId, inTx };
}

const detailsOf = async (leadId: string) => (await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).details as LeadDetails;

describe("applyLeadDetailsInTx", () => {
  test("the agent never overwrites a staff fact; it writes the others and logs only their keys", async () => {
    const w = await workspace("REAL_ESTATE");
    const { leadId } = await openLead(w.headers, w.contactId, { title: "شقة" });
    await updateLeadDetails(w.headers, leadId, { area: "النرجس" }, { type: "STAFF" });

    const changed = await w.inTx((tx) =>
      applyLeadDetailsInTx(tx, w.workspaceId, leadId, { area: "الملقا", budget: 800000 }, { type: "AGENT", ref: "run1" }, { type: "AI" }),
    );
    expect(changed).toEqual(["budget"]);
    const details = await detailsOf(leadId);
    expect(details.area).toMatchObject({ value: "النرجس", source: "STAFF" });
    expect(details.budget).toMatchObject({ value: 800000, source: "AGENT", ref: "run1" });

    const entry = (await listActivity(w.headers, w.contactId)).find((e) => e.type === "DETAILS_UPDATED" && e.actorType === "AI")!;
    expect(entry.data).toEqual({ leadId, keys: "budget" });
  });

  test("the agent replaces its own earlier fact and stores the new ref", async () => {
    const w = await workspace("REAL_ESTATE");
    const { leadId } = await openLead(w.headers, w.contactId, { title: "شقة" });
    const agent = (ref: string, area: string) =>
      w.inTx((tx) => applyLeadDetailsInTx(tx, w.workspaceId, leadId, { area }, { type: "AGENT", ref }, { type: "AI" }));
    await agent("run1", "النرجس");
    expect(await agent("run2", "الملقا")).toEqual(["area"]);
    expect((await detailsOf(leadId)).area).toMatchObject({ value: "الملقا", source: "AGENT", ref: "run2" });
  });
});

describe("openLeadForAgentInTx", () => {
  test("no lead → opens one with the country's currency and an AI activity", async () => {
    const w = await workspace("REAL_ESTATE");
    const result = await w.inTx((tx) => openLeadForAgentInTx(tx, { workspaceId: w.workspaceId, contactId: w.contactId, title: "شقة للإيجار" }));
    expect(result.opened).toBe(true);
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: result.leadId } });
    expect([lead.title, lead.currency, lead.status, lead.contactId]).toEqual(["شقة للإيجار", "SAR", "NEW", w.contactId]);
    const entry = (await listActivity(w.headers, w.contactId)).find((e) => e.type === "LEAD_OPENED")!;
    expect([entry.actorType, entry.data]).toEqual(["AI", { leadId: result.leadId }]);
  });

  test("an open lead → the same lead, no activity", async () => {
    const w = await workspace("REAL_ESTATE");
    const { leadId } = await openLead(w.headers, w.contactId, { title: "فيلا" });
    const before = await prisma.contactActivity.count();
    const result = await w.inTx((tx) => openLeadForAgentInTx(tx, { workspaceId: w.workspaceId, contactId: w.contactId, title: "x" }));
    expect(result).toEqual({ leadId, opened: false });
    expect(await prisma.contactActivity.count()).toBe(before);
    expect(await prisma.lead.count()).toBe(1);
  });

  test("only a converted lead → a new lead; the converted one is untouched", async () => {
    const w = await workspace("REAL_ESTATE");
    const { leadId: oldId } = await openLead(w.headers, w.contactId, { title: "فيلا" });
    await setLeadStatus(w.headers, oldId, "CONVERTED");
    const old = await prisma.lead.findUniqueOrThrow({ where: { id: oldId } });

    const result = await w.inTx((tx) => openLeadForAgentInTx(tx, { workspaceId: w.workspaceId, contactId: w.contactId, title: "شقة" }));
    expect(result.opened).toBe(true);
    expect(result.leadId).not.toBe(oldId);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: oldId } })).toEqual(old);
  });

  test("an open lead inserted by another transaction meanwhile → its id, no error, the transaction still commits", async () => {
    const w = await workspace("REAL_ESTATE");
    const result = await w.inTx(async (tx) => {
      // Another conversation opened a lead after this transaction read "none" (committed outside it).
      const other = await openLead(w.headers, w.contactId, { title: "من محادثة أخرى" });
      const r = await openLeadForAgentInTx(tx, { workspaceId: w.workspaceId, contactId: w.contactId, title: "شقة" });
      await tx.contact.updateMany({ where: { id: w.contactId }, data: { lastActivityAt: new Date() } }); // still usable
      return { r, otherId: other.leadId };
    });
    expect(result.r).toEqual({ leadId: result.otherId, opened: false });
    expect(await prisma.lead.count()).toBe(1);
  });
});

describe("recordAgentAppointmentInTx", () => {
  const input = (w: { workspaceId: string; contactId: string }, over: Partial<Parameters<typeof recordAgentAppointmentInTx>[1]> = {}) => ({
    workspaceId: w.workspaceId,
    contactId: w.contactId,
    service: "تنظيف أسنان",
    preferredTimeText: "الأحد العصر",
    callbackPhone: "+966501234567",
    windowExpired: false,
    ...over,
  });

  test("no pending request → creates one from the agent, linked to the open lead", async () => {
    const w = await workspace("CLINIC");
    const { leadId } = await openLead(w.headers, w.contactId, { title: "تنظيف" });
    const result = await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w, { windowExpired: true })));
    expect(result.kind).toBe("created");
    if (result.kind === "manual_pending") throw new Error("unreachable");

    const row = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: result.appointmentId } });
    expect([row.status, row.source, row.leadId, row.service, row.preferredTimeText, row.callbackPhone, row.windowExpired]).toEqual([
      "PENDING",
      "AGENT",
      leadId,
      "تنظيف أسنان",
      "الأحد العصر",
      "+966501234567",
      true,
    ]);
    const entry = (await listActivity(w.headers, w.contactId)).find((e) => e.type === "APPOINTMENT_REQUESTED")!;
    expect([entry.actorType, entry.data]).toEqual(["AI", { appointmentId: result.appointmentId }]);
  });

  test("no lead → the request has none (no lead is opened for a clinic)", async () => {
    const w = await workspace("CLINIC");
    const result = await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w)));
    if (result.kind === "manual_pending") throw new Error("unreachable");
    expect((await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: result.appointmentId } })).leadId).toBeNull();
    expect(await prisma.lead.count()).toBe(0);
  });

  test("an agent pending request → updated in place; a null phone keeps the stored one", async () => {
    const w = await workspace("CLINIC");
    const first = await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w)));
    const second = await w.inTx((tx) =>
      recordAgentAppointmentInTx(tx, input(w, { service: "تبييض", preferredTimeText: "الاثنين الصبح", callbackPhone: null })),
    );
    expect(second).toEqual({ kind: "updated", appointmentId: (first as { appointmentId: string }).appointmentId });

    const rows = await prisma.appointmentRequest.findMany({ where: { status: "PENDING" } });
    expect(rows).toHaveLength(1);
    expect([rows[0].service, rows[0].preferredTimeText, rows[0].callbackPhone]).toEqual(["تبييض", "الاثنين الصبح", "+966501234567"]);

    const entries = (await listActivity(w.headers, w.contactId)).filter((e) => e.type === "APPOINTMENT_REQUESTED");
    expect(entries.map((e) => e.data)).toContainEqual({ appointmentId: rows[0].id, changed: true });
    expectNoPii(entries, ["+966501234567", "تنظيف", "تبييض"]);
  });

  test("a staff (manual) pending request → left exactly as it is", async () => {
    const w = await workspace("CLINIC");
    const { requestId } = await createAppointmentRequest(w.headers, w.contactId, { service: "حشوة", preferredTimeText: "الخميس" });
    const before = await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } });

    expect(await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w)))).toEqual({ kind: "manual_pending" });
    expect(await prisma.appointmentRequest.findUniqueOrThrow({ where: { id: requestId } })).toEqual(before);
    expect(await prisma.appointmentRequest.count()).toBe(1);
  });

  test("activity data of every agent write carries no personal data", async () => {
    const w = await workspace("CLINIC");
    await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w)));
    await w.inTx((tx) => recordAgentAppointmentInTx(tx, input(w, { callbackPhone: `+9665${randomUUID().replace(/\D/g, "").slice(0, 8)}` })));
    expectNoPii(await listActivity(w.headers, w.contactId), ["+966501234567", "تنظيف"]);
  });
});
