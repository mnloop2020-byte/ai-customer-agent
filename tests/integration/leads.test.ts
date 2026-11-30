import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listActivity } from "@/modules/crm/activity";
import { createContact, getContact } from "@/modules/crm/contacts";
import { openLead, setLeadStatus, updateLead, updateLeadDetails } from "@/modules/crm/leads";
import type { WorkspaceTemplate } from "@/modules/crm/templates";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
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

async function workspace(email: string, template: WorkspaceTemplate = "CLINIC", country = "SA") {
  const { headers } = await signUpVerified(email, undefined, "Owner");
  await createWorkspace(headers, { name: `${email} ws`, template, country });
  const ctx = await requireWorkspaceContext(headers);
  const { contactId } = await createContact(headers, { displayName: "سارة" });
  return { headers, ctx, contactId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

async function leadRow(leadId: string) {
  return prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
}

describe("openLead", () => {
  test("two simultaneous opens → one lead, the other CONFLICT", async () => {
    const { headers, ctx, contactId } = await workspace("o@x.com");
    const results = await Promise.allSettled([
      openLead(headers, contactId, { title: "تقويم" }),
      openLead(headers, contactId, { title: "تنظيف" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected")!;
    expect(rejected.reason).toBeInstanceOf(AppError);
    expect((rejected.reason as AppError).code).toBe("CONFLICT");
    expect(await scopedDb(ctx).lead.count()).toBe(1);
  });

  test("a second open lead → CONFLICT; after closing, a new one can be opened", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const { leadId } = await openLead(headers, contactId, { title: "تقويم" });
    await expectAppError(openLead(headers, contactId, { title: "تنظيف" }), "CONFLICT");
    await setLeadStatus(headers, leadId, "CONVERTED");
    const { leadId: next } = await openLead(headers, contactId, { title: "تنظيف" });
    expect((await getContact(headers, contactId)).lead?.id).toBe(next);
  });

  test("currency follows the workspace country", async () => {
    const sa = await workspace("sa@x.com", "CLINIC", "SA");
    const tr = await workspace("tr@x.com", "CLINIC", "TR");
    const { leadId: l1 } = await openLead(sa.headers, sa.contactId, { title: "a", valueAmount: 1500.5 });
    const { leadId: l2 } = await openLead(tr.headers, tr.contactId, { title: "b" });
    expect((await leadRow(l1)).currency).toBe("SAR");
    expect((await leadRow(l2)).currency).toBe("TRY");
    expect((await getContact(sa.headers, sa.contactId)).lead?.valueAmount).toBe("1500.5");
  });

  test("invalid input → VALIDATION", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    await expectAppError(openLead(headers, contactId, { title: "  " }), "VALIDATION");
    await expectAppError(openLead(headers, contactId, { title: "a", valueAmount: -1 }), "VALIDATION");
  });
});

describe("setLeadStatus", () => {
  test("LOST needs a reason; closing sets closedAt; a closed lead cannot be reopened", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const { leadId } = await openLead(headers, contactId, { title: "تقويم" });

    await setLeadStatus(headers, leadId, "QUALIFIED");
    expect((await leadRow(leadId)).closedAt).toBeNull();

    await expectAppError(setLeadStatus(headers, leadId, "LOST"), "VALIDATION");
    await expectAppError(setLeadStatus(headers, leadId, "LOST", "   "), "VALIDATION");
    await setLeadStatus(headers, leadId, "LOST", "السعر مرتفع");
    const lost = await leadRow(leadId);
    expect([lost.status, lost.lostReason]).toEqual(["LOST", "السعر مرتفع"]);
    expect(lost.closedAt).toBeInstanceOf(Date);

    await expectAppError(setLeadStatus(headers, leadId, "NEW"), "CONFLICT");
    await expectAppError(setLeadStatus(headers, leadId, "CONVERTED"), "CONFLICT");

    const changes = (await listActivity(headers, contactId)).filter((e) => e.type === "LEAD_STATUS_CHANGED");
    expect(changes.map((e) => e.data)).toEqual([
      { leadId, from: "QUALIFIED", to: "LOST" },
      { leadId, from: "NEW", to: "QUALIFIED" },
    ]);
    expectNoPii(await listActivity(headers, contactId), ["السعر مرتفع"]);
  });
});

describe("updateLead", () => {
  test("a value change is logged without the amount; title and close date update", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const { leadId } = await openLead(headers, contactId, { title: "a" });
    const closeAt = new Date("2026-12-15T00:00:00Z");
    await updateLead(headers, leadId, { title: "تقويم شفاف", valueAmount: 12000, expectedCloseAt: closeAt });
    const row = await leadRow(leadId);
    expect([row.title, row.valueAmount?.toString(), row.expectedCloseAt]).toEqual(["تقويم شفاف", "12000", closeAt]);

    await updateLead(headers, leadId, { title: "تقويم" }); // value unchanged: no value entry
    await updateLead(headers, leadId, { valueAmount: null });
    const entries = (await listActivity(headers, contactId)).filter((e) => e.type === "LEAD_VALUE_CHANGED");
    expect(entries.map((e) => e.data)).toEqual([{ leadId }, { leadId }]);
  });

  test("title and close date changes are logged as changed keys only, without values", async () => {
    const { headers, contactId } = await workspace("o@x.com");
    const closeAt = new Date("2026-12-15T00:00:00Z");
    const { leadId } = await openLead(headers, contactId, { title: "a", expectedCloseAt: closeAt });
    const updates = async () =>
      (await listActivity(headers, contactId)).filter((e) => e.type === "LEAD_UPDATED").map((e) => e.data);

    await updateLead(headers, leadId, { title: "a", expectedCloseAt: new Date(closeAt) }); // same values
    await updateLead(headers, leadId, { valueAmount: 500 }); // value has its own entry
    expect(await updates()).toEqual([]);

    await updateLead(headers, leadId, { title: "تقويم شفاف" });
    await updateLead(headers, leadId, { title: "تقويم", expectedCloseAt: null });
    await updateLead(headers, leadId, { expectedCloseAt: closeAt });
    expect(await updates()).toEqual([
      { leadId, changed: "expectedCloseAt" },
      { leadId, changed: "expectedCloseAt,title" },
      { leadId, changed: "title" },
    ]);
    expectNoPii(await listActivity(headers, contactId), ["تقويم"]);
  });
});

describe("updateLeadDetails", () => {
  test("a field from another template, an unknown field or a wrong choice → VALIDATION, details unchanged", async () => {
    const clinic = await workspace("c@x.com", "CLINIC");
    const { leadId } = await openLead(clinic.headers, clinic.contactId, { title: "a" });
    await updateLeadDetails(clinic.headers, leadId, { service: "تنظيف" }, { type: "STAFF" });
    const before = (await leadRow(leadId)).details;

    await expectAppError(updateLeadDetails(clinic.headers, leadId, { budget: 5000 }, { type: "STAFF" }), "VALIDATION");
    await expectAppError(updateLeadDetails(clinic.headers, leadId, { diagnosis: "x" }, { type: "STAFF" }), "VALIDATION");
    expect((await leadRow(leadId)).details).toEqual(before);

    const estate = await workspace("r@x.com", "REAL_ESTATE");
    const { leadId: l2 } = await openLead(estate.headers, estate.contactId, { title: "a" });
    await expectAppError(updateLeadDetails(estate.headers, l2, { propertyType: "castle" }, { type: "STAFF" }), "VALIDATION");
    await updateLeadDetails(estate.headers, l2, { propertyType: "villa", budget: 2_000_000, area: "حي الملقا" }, { type: "STAFF" });
    expect(Object.keys((await leadRow(l2)).details as object).sort()).toEqual(["area", "budget", "propertyType"]);
  });

  test("provenance is stored; a staff edit replaces the agent's value; the agent does not overwrite staff; null removes", async () => {
    const { headers, ctx, contactId } = await workspace("o@x.com");
    const member = await prisma.member.findFirstOrThrow({ where: { organizationId: ctx.workspaceId } });
    const { leadId } = await openLead(headers, contactId, { title: "a" });

    await updateLeadDetails(headers, leadId, { service: "تبييض", preferredTime: "مساءً" }, { type: "AGENT", ref: "conv_1" });
    let details = (await leadRow(leadId)).details as Record<string, Record<string, unknown>>;
    expect(details.service).toMatchObject({ value: "تبييض", source: "AGENT", ref: "conv_1" });
    expect(typeof details.service.at).toBe("string");

    await updateLeadDetails(headers, leadId, { service: "تنظيف" }, { type: "STAFF" });
    details = (await leadRow(leadId)).details as Record<string, Record<string, unknown>>;
    expect(details.service).toMatchObject({ value: "تنظيف", source: "STAFF", by: member.id });
    expect(details.service.ref).toBeUndefined();

    await updateLeadDetails(headers, leadId, { service: "تبييض" }, { type: "AGENT", ref: "conv_2" });
    details = (await leadRow(leadId)).details as Record<string, Record<string, unknown>>;
    expect(details.service.value).toBe("تنظيف");

    await updateLeadDetails(headers, leadId, { preferredTime: null }, { type: "STAFF" });
    details = (await leadRow(leadId)).details as Record<string, Record<string, unknown>>;
    expect(Object.keys(details)).toEqual(["service"]);

    const entries = await listActivity(headers, contactId);
    const updates = entries.filter((e) => e.type === "DETAILS_UPDATED");
    expect(updates.map((e) => [e.actorType, e.data])).toEqual([
      ["USER", { leadId, keys: "preferredTime" }],
      ["USER", { leadId, keys: "service" }],
      ["AI", { leadId, keys: "preferredTime,service" }],
    ]);
    expectNoPii(entries, ["تبييض", "تنظيف", "مساءً"]);
  });
});

describe("tenant isolation", () => {
  test("another workspace's contact or lead → NOT_FOUND for every function", async () => {
    const a = await workspace("a@x.com");
    const b = await workspace("b@x.com");
    const { leadId } = await openLead(b.headers, b.contactId, { title: "b" });

    await expectAppError(openLead(a.headers, b.contactId, { title: "x" }), "NOT_FOUND");
    await expectAppError(updateLead(a.headers, leadId, { title: "x" }), "NOT_FOUND");
    await expectAppError(setLeadStatus(a.headers, leadId, "CONVERTED"), "NOT_FOUND");
    await expectAppError(updateLeadDetails(a.headers, leadId, { service: "x" }, { type: "STAFF" }), "NOT_FOUND");
    const row = await leadRow(leadId);
    expect([row.title, row.status, row.details]).toEqual(["b", "NEW", {}]);
  });
});
