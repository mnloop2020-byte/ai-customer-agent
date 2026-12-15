import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { loadCustomerContext } from "@/modules/agent/customer";
import { confirmAppointment, createAppointmentRequest, declineAppointment, recordAgentAppointmentInTx } from "@/modules/crm/appointments";
import { createContact } from "@/modules/crm/contacts";
import { openLead, setLeadStatus, updateLeadDetails } from "@/modules/crm/leads";
import type { WorkspaceTemplate } from "@/modules/crm/templates";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { scopedDb } from "@/shared/db/scoped";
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

const NOW = new Date("2026-12-14T10:00:00Z");
const TZ = "Asia/Riyadh";

async function workspace(template: WorkspaceTemplate, phone: string | null = "0501234567") {
  const { headers } = await signUpVerified("o@x.com", undefined, "أحمد");
  await createWorkspace(headers, { name: "منشأة", template });
  const ctx = await requireWorkspaceContext(headers);
  const { contactId } = await createContact(headers, { displayName: "سارة", phone });
  const db = scopedDb({ workspaceId: ctx.workspaceId });
  const load = (id = contactId) => db.$transaction((tx) => loadCustomerContext(tx, { contactId: id, template, timeZone: TZ, now: NOW }));
  return { headers, workspaceId: ctx.workspaceId, contactId, db, load };
}

describe("loadCustomerContext", () => {
  test("only the open lead's facts; a converted lead's are left out", async () => {
    const w = await workspace("REAL_ESTATE");
    const { leadId: old } = await openLead(w.headers, w.contactId, { title: "فيلا" });
    await updateLeadDetails(w.headers, old, { area: "النرجس", budget: 2000000 }, { type: "STAFF" });
    await setLeadStatus(w.headers, old, "CONVERTED");
    expect(await w.load()).toEqual({ knownFacts: {} });

    const { leadId } = await openLead(w.headers, w.contactId, { title: "شقة" });
    await updateLeadDetails(w.headers, leadId, { area: "الملقا" }, { type: "STAFF" });
    await updateLeadDetails(w.headers, leadId, { budget: 800000 }, { type: "AGENT", ref: "run1" });
    expect(await w.load()).toEqual({ knownFacts: { area: "الملقا", budget: 800000 } });
  });

  test("CLINIC: pending and upcoming confirmed requests, with who entered them and the time in the workspace zone", async () => {
    const w = await workspace("CLINIC");
    const past = await createAppointmentRequest(w.headers, w.contactId, { service: "قديم", preferredTimeText: "أمس" });
    await confirmAppointment(w.headers, past.requestId, new Date("2026-12-10T06:00:00Z"));
    const declined = await createAppointmentRequest(w.headers, w.contactId, { service: "مرفوض", preferredTimeText: "الأحد" });
    await declineAppointment(w.headers, declined.requestId);
    const upcoming = await createAppointmentRequest(w.headers, w.contactId, { service: "حشوة", preferredTimeText: "الثلاثاء" });
    await confirmAppointment(w.headers, upcoming.requestId, new Date("2026-12-16T06:00:00Z"));
    await w.db.$transaction((tx) =>
      recordAgentAppointmentInTx(tx, {
        workspaceId: w.workspaceId,
        contactId: w.contactId,
        service: "تنظيف",
        preferredTimeText: "الخميس العصر",
        callbackPhone: null,
        windowExpired: false,
      }),
    );

    const context = await w.load();
    expect(context.needsPhone).toBe(false);
    expect(context.appointments).toEqual([
      { service: "تنظيف", preferredTime: "الخميس العصر", status: "PENDING", enteredBy: "assistant" },
      { service: "حشوة", preferredTime: "الثلاثاء", status: "CONFIRMED", enteredBy: "team", confirmedFor: "2026-12-16 09:00" },
    ]);
  });

  test("CLINIC: a contact without a phone or WhatsApp id needs a phone; one with either does not", async () => {
    const w = await workspace("CLINIC", null);
    expect((await w.load()).needsPhone).toBe(true);

    await w.db.contactIdentity.create({
      data: { workspaceId: w.workspaceId, contactId: w.contactId, kind: "WEB_VISITOR", value: randomUUID(), source: "WEB_CHAT" },
    });
    expect((await w.load()).needsPhone).toBe(true);

    await w.db.contactIdentity.create({
      data: { workspaceId: w.workspaceId, contactId: w.contactId, kind: "WHATSAPP_USER", value: "SA.123456", source: "WHATSAPP" },
    });
    expect(await w.load()).toEqual({ knownFacts: {}, appointments: [], needsPhone: false });
  });

  test("a non-clinic has neither appointments nor needsPhone", async () => {
    const w = await workspace("GENERAL", null);
    expect(await w.load()).toEqual({ knownFacts: {} });
  });
});
