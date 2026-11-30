import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  completeNextStep,
  createContact,
  getContact,
  listContacts,
  setAssignee,
  setNextStep,
  updateContact,
} from "@/modules/crm/contacts";
import { listActivity } from "@/modules/crm/activity";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember, listMembers, removeMember } from "@/modules/workspaces/members";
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

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await redis.quit();
});

async function ownerOf(email: string, name = "Owner", country = "SA") {
  const { headers } = await signUpVerified(email, undefined, name);
  await createWorkspace(headers, { name: `${name} workspace`, country });
  const ctx = await requireWorkspaceContext(headers);
  return { headers, ctx };
}

async function withStaff(owner: Awaited<ReturnType<typeof ownerOf>>, email: string, name: string) {
  const { headers } = await signUpVerified(email, undefined, name);
  const { invitationId } = await inviteMember(owner.headers, { email });
  await acceptInvitation(headers, invitationId);
  const members = await listMembers(owner.headers);
  const member = members.find((m) => m.email === email)!;
  return { headers, memberId: member.memberId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]): Promise<AppError> {
  let caught: unknown;
  try {
    await promise;
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(AppError);
  expect((caught as AppError).code).toBe(code);
  return caught as AppError;
}

describe("createContact", () => {
  test("the same phone typed in any format is one contact; the duplicate gets CONFLICT with the existing id", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "سارة", phone: "0551234567" });

    for (const phone of ["+966 55 123 4567", "00966551234567", "٠٥٥١٢٣٤٥٦٧", "055-123-4567"]) {
      const error = await expectAppError(createContact(headers, { displayName: "Sara again", phone }), "CONFLICT");
      expect(error.message).toBe(contactId);
    }
    expect(await scopedDb(ctx).contact.count()).toBe(1);

    const detail = await getContact(headers, contactId);
    expect(detail.primaryPhone).toBe("+966551234567");
    expect(detail.identities).toEqual([
      expect.objectContaining({ kind: "PHONE", value: "+966551234567", source: "MANUAL", verified: false }),
    ]);
  });

  test("two simultaneous adds of the same phone → one contact, the other gets CONFLICT", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    const results = await Promise.allSettled([
      createContact(headers, { displayName: "a", phone: "0551234567" }),
      createContact(headers, { displayName: "b", phone: "+966551234567" }),
    ]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AppError);
    expect((rejected[0].reason as AppError).code).toBe("CONFLICT");
    expect(await scopedDb(ctx).contact.count()).toBe(1);
  });

  test("the same email in another case is a duplicate", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "Sara", email: "Sara@Clinic.com" });
    const error = await expectAppError(createContact(headers, { displayName: "S", email: " sara@clinic.COM " }), "CONFLICT");
    expect(error.message).toBe(contactId);
  });

  test("a contact without phone or email is allowed", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "زائر حضر للعيادة" });
    const detail = await getContact(headers, contactId);
    expect([detail.primaryPhone, detail.email, detail.identities]).toEqual([null, null, []]);
  });

  test("invalid input → VALIDATION and nothing is stored", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    await expectAppError(createContact(headers, { displayName: "x", phone: "123" }), "VALIDATION");
    await expectAppError(createContact(headers, { displayName: "x", email: "nope" }), "VALIDATION");
    await expectAppError(createContact(headers, { displayName: "   " }), "VALIDATION");
    expect(await scopedDb(ctx).contact.count()).toBe(0);
  });

  test("a local number takes the workspace country", async () => {
    const { headers } = await ownerOf("o@x.com", "Klinik", "TR");
    const { contactId } = await createContact(headers, { displayName: "Ayşe", phone: "0532 123 45 67" });
    expect((await getContact(headers, contactId)).primaryPhone).toBe("+905321234567");
  });

  test("marketing consent is recorded with the contact, audited, and the activity has no personal data", async () => {
    const { headers, ctx } = await ownerOf("o@x.com", "سارة المالكة");
    const { contactId } = await createContact(headers, {
      displayName: "نورة القحطاني",
      phone: "0551234567",
      email: "noura@mail.com",
      marketingConsent: true,
    });
    const detail = await getContact(headers, contactId);
    expect(detail.consent.status).toBe("GRANTED");

    const types = (await listActivity(headers, contactId)).map((e) => e.type).sort();
    expect(types).toEqual(["CONSENT_CHANGED", "CONTACT_CREATED"]);
    expectNoPii(await listActivity(headers, contactId), ["نورة"]);

    const audit = await scopedDb(ctx).auditLog.findMany({ where: { action: "consent.changed" } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0].metadata ?? null)).not.toMatch(/noura|966|نورة/);
  });
});

describe("updateContact", () => {
  test("normalizes, refuses another contact's phone, and logs changed keys only", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId: first } = await createContact(headers, { displayName: "سارة", phone: "0551234567" });
    const { contactId } = await createContact(headers, { displayName: "منى", phone: "0559999999" });

    const error = await expectAppError(updateContact(headers, contactId, { phone: "+966551234567" }), "CONFLICT");
    expect(error.message).toBe(first);

    await updateContact(headers, contactId, { displayName: "منى الحربي", phone: "0558888888" });
    const detail = await getContact(headers, contactId);
    expect([detail.displayName, detail.primaryPhone]).toEqual(["منى الحربي", "+966558888888"]);
    expect(detail.identities.map((i) => i.value)).toEqual(["+966558888888"]);

    const updated = (await listActivity(headers, contactId)).find((e) => e.type === "CONTACT_UPDATED")!;
    expect(updated.data).toEqual({ changed: "displayName,phone" });
    expectNoPii(await listActivity(headers, contactId), ["منى"]);

    // The new name and number are searchable, the old number is not.
    expect((await listContacts(headers, { q: "الحربي" })).items.map((i) => i.id)).toEqual([contactId]);
    expect((await listContacts(headers, { q: "0558888" })).items.map((i) => i.id)).toEqual([contactId]);
    expect((await listContacts(headers, { q: "0559999" })).items).toEqual([]);
  });

  test("keeping its own phone is not a conflict; null removes it", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "سارة", phone: "0551234567" });
    await updateContact(headers, contactId, { phone: "+966551234567" });
    await updateContact(headers, contactId, { phone: null });
    const detail = await getContact(headers, contactId);
    expect([detail.primaryPhone, detail.identities]).toEqual([null, []]);
  });
});

describe("listContacts", () => {
  test("Arabic search folds letter variants; phone search works with local, international and Arabic digits", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId: sara } = await createContact(headers, { displayName: "سارة العتيبي", phone: "0551234567" });
    const { contactId: ahmad } = await createContact(headers, { displayName: "أحمد", email: "ahmad@mail.com" });

    const ids = async (q: string) => (await listContacts(headers, { q })).items.map((i) => i.id);
    expect(await ids("ساره")).toEqual([sara]);
    expect(await ids("احمد")).toEqual([ahmad]);
    expect(await ids("0551")).toEqual([sara]);
    expect(await ids("+966 55 123")).toEqual([sara]);
    expect(await ids("٠٥٥١٢")).toEqual([sara]);
    expect(await ids("AHMAD@")).toEqual([ahmad]);
    expect((await ids("")).sort()).toEqual([sara, ahmad].sort());
  });

  // q comes from the URL, so it is capped (not refused, which would break the page): one search box
  // never needs more, and every word becomes a LIKE condition.
  test("search reads the first 100 characters and the first 5 words only", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId: sara } = await createContact(headers, { displayName: "سارة العتيبي" });

    const ids = async (q: string) => (await listContacts(headers, { q })).items.map((i) => i.id);
    expect(await ids("سارة سارة سارة سارة سارة zzz")).toEqual([sara]); // 6th word ignored
    expect(await ids(`سارة${" ".repeat(100)}zzz`)).toEqual([sara]); // past 100 characters ignored
    expect(await ids("سارة zzz".repeat(100_000))).toEqual([]); // huge input still answers normally
  });

  test("cursor pagination returns all 120 rows across 3 pages without duplicates, newest activity first", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    const base = Date.UTC(2026, 10, 1);
    await scopedDb(ctx).contact.createMany({
      data: Array.from({ length: 120 }, (_, i) => ({
        workspaceId: ctx.workspaceId,
        displayName: `Customer ${i}`,
        lastActivityAt: new Date(base + (i % 10) * 1000), // many ties: id breaks them
      })),
    });

    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await listContacts(headers, { cursor, take: 50 });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    const first = await listContacts(headers, { take: 1 });
    expect(first.items[0].lastActivityAt.getTime()).toBe(base + 9000);
  });

  test("lead status filter and counts", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    const db = scopedDb(ctx);
    const make = async (name: string, statuses: Array<"NEW" | "QUALIFIED" | "CONVERTED" | "LOST">) => {
      const { contactId } = await createContact(headers, { displayName: name });
      for (const status of statuses) {
        await db.lead.create({ data: { workspaceId: ctx.workspaceId, contactId, status, title: "t", currency: "SAR" } });
      }
      return contactId;
    };
    const fresh = await make("new", ["NEW"]);
    const qualified = await make("qualified", ["LOST", "QUALIFIED"]); // reopened after a loss: counts as QUALIFIED only
    const won = await make("won", ["CONVERTED"]);
    const lost = await make("lost", ["LOST"]);
    await make("no lead", []);

    const ids = async (leadStatus: "NEW" | "QUALIFIED" | "CONVERTED" | "LOST") =>
      (await listContacts(headers, { leadStatus })).items.map((i) => i.id);
    expect(await ids("NEW")).toEqual([fresh]);
    expect(await ids("QUALIFIED")).toEqual([qualified]);
    expect(await ids("CONVERTED")).toEqual([won]);
    expect(await ids("LOST")).toEqual([lost]);

    const all = await listContacts(headers, {});
    expect(all.counts).toEqual({ NEW: 1, QUALIFIED: 1, CONVERTED: 1, LOST: 1 });
    expect(all.totalCount).toBe(5);
    expect((await listContacts(headers, { leadStatus: "NEW" })).totalCount).toBe(5); // labels the "All" filter
    expect(all.items.find((i) => i.id === qualified)!.leadStatus).toBe("QUALIFIED");
    expect(all.items.find((i) => i.displayName === "no lead")!.leadStatus).toBeNull();
  });

  test("each row carries its current interest's title, value and currency", async () => {
    const { headers, ctx } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "سارة" });
    await createContact(headers, { displayName: "بدون اهتمام" });
    await scopedDb(ctx).lead.create({
      data: { workspaceId: ctx.workspaceId, contactId, title: "تقويم أسنان", valueAmount: 8500, currency: "SAR" },
    });
    const items = (await listContacts(headers, {})).items;
    expect(items.find((i) => i.id === contactId)!.lead).toEqual({
      title: "تقويم أسنان",
      status: "NEW",
      valueAmount: "8500",
      currency: "SAR",
    });
    expect(items.find((i) => i.id !== contactId)!.lead).toBeNull();
  });

  test("dueToday uses the workspace time zone (Asia/Riyadh), and includes overdue steps", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId: dueRiyadhToday } = await createContact(headers, { displayName: "a" });
    const { contactId: overdue } = await createContact(headers, { displayName: "b" });
    const { contactId: tomorrow } = await createContact(headers, { displayName: "c" });
    await setNextStep(headers, dueRiyadhToday, { text: "اتصل", dueAt: new Date("2026-11-21T10:00:00Z") }); // 13:00 Riyadh, 21 Nov
    await setNextStep(headers, overdue, { text: "اتصل", dueAt: new Date("2026-11-19T10:00:00Z") });
    await setNextStep(headers, tomorrow, { text: "اتصل", dueAt: new Date("2026-11-21T21:30:00Z") }); // 00:30 Riyadh, 22 Nov

    // 21:30 UTC on 20 Nov = 00:30 on 21 Nov in Riyadh: "today" is 21 Nov there.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-20T21:30:00Z"));

    const page = await listContacts(headers, { dueToday: true });
    expect(page.items.map((i) => i.id).sort()).toEqual([dueRiyadhToday, overdue].sort());
    expect(page.dueTodayCount).toBe(2);
    expect(page.timeZone).toBe("Asia/Riyadh");
    expect(page.dueBefore).toEqual(new Date("2026-11-21T21:00:00Z")); // midnight 22 Nov in Riyadh
  });
});

describe("assignment and next step", () => {
  test("assign a staff member, then clear; the assignee name shows on the contact", async () => {
    const owner = await ownerOf("o@x.com");
    const staff = await withStaff(owner, "staff@x.com", "أحمد الاستقبال");
    const { contactId } = await createContact(owner.headers, { displayName: "سارة" });

    await setAssignee(owner.headers, contactId, staff.memberId);
    expect((await getContact(owner.headers, contactId)).assignee).toEqual({ memberId: staff.memberId, name: "أحمد الاستقبال" });
    expect((await listContacts(owner.headers, {})).items[0].assigneeName).toBe("أحمد الاستقبال");

    await setAssignee(staff.headers, contactId, null);
    expect((await getContact(owner.headers, contactId)).assignee).toBeNull();
    const types = (await listActivity(owner.headers, contactId)).map((e) => e.type);
    expect(types.filter((t) => t === "ASSIGNEE_CHANGED")).toHaveLength(2);
  });

  test("a member of another workspace, or a removed member → NOT_FOUND and the assignee is unchanged", async () => {
    const a = await ownerOf("a@x.com", "A");
    const b = await ownerOf("b@x.com", "B");
    const staffA = await withStaff(a, "staff@a.com", "Staff A");
    const staffB = await withStaff(b, "staff@b.com", "Staff B");
    const { contactId } = await createContact(a.headers, { displayName: "سارة" });
    await setAssignee(a.headers, contactId, staffA.memberId);

    await expectAppError(setAssignee(a.headers, contactId, staffB.memberId), "NOT_FOUND");
    expect((await getContact(a.headers, contactId)).assignee?.memberId).toBe(staffA.memberId);

    const leaver = await withStaff(a, "leaver@a.com", "Leaver");
    await removeMember(a.headers, leaver.memberId);
    await expectAppError(setAssignee(a.headers, contactId, leaver.memberId), "NOT_FOUND");
    expect((await getContact(a.headers, contactId)).assignee?.memberId).toBe(staffA.memberId);
  });

  test("set and complete the next step", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "سارة" });
    const dueAt = new Date("2026-12-01T07:00:00Z");
    await setNextStep(headers, contactId, { text: "  تأكيد الموعد  ", dueAt });
    expect((await getContact(headers, contactId)).nextStep).toEqual({ text: "تأكيد الموعد", dueAt });

    await completeNextStep(headers, contactId);
    expect((await getContact(headers, contactId)).nextStep).toBeNull();
    await expectAppError(completeNextStep(headers, contactId), "CONFLICT");
    await expectAppError(setNextStep(headers, contactId, { text: "", dueAt }), "VALIDATION");

    const types = (await listActivity(headers, contactId)).map((e) => e.type);
    expect(types).toEqual(["NEXT_STEP_DONE", "NEXT_STEP_SET", "CONTACT_CREATED"]);
    expectNoPii(await listActivity(headers, contactId), ["تأكيد الموعد"]);
  });

  test("two simultaneous completions of one reminder → one wins, the other gets CONFLICT, one entry logged", async () => {
    const { headers } = await ownerOf("o@x.com");
    const { contactId } = await createContact(headers, { displayName: "سارة" });
    await setNextStep(headers, contactId, { text: "call", dueAt: new Date("2026-12-01T07:00:00Z") });

    // Hold the row so both completions have read the reminder before either can write: a real overlap,
    // not two calls that happen to run one after the other.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "contact" WHERE id = ${contactId} FOR UPDATE`;
        locked();
        await gate;
      },
      { timeout: 15_000 },
    );
    await isLocked;
    const racing = Promise.allSettled([completeNextStep(headers, contactId), completeNextStep(headers, contactId)]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    await holder;
    const results = await racing;
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0].reason as AppError).code).toBe("CONFLICT");

    const types = (await listActivity(headers, contactId)).map((e) => e.type);
    expect(types.filter((t) => t === "NEXT_STEP_DONE")).toHaveLength(1);
  });
});

describe("tenant isolation", () => {
  test("another workspace's contact → NOT_FOUND for every function, and nothing changes", async () => {
    const a = await ownerOf("a@x.com", "A");
    const b = await ownerOf("b@x.com", "B");
    const { contactId } = await createContact(b.headers, { displayName: "B customer", phone: "0551234567" });
    const due = new Date("2026-12-01T07:00:00Z");

    await expectAppError(getContact(a.headers, contactId), "NOT_FOUND");
    await expectAppError(updateContact(a.headers, contactId, { displayName: "hacked" }), "NOT_FOUND");
    await expectAppError(setAssignee(a.headers, contactId, null), "NOT_FOUND");
    await expectAppError(setNextStep(a.headers, contactId, { text: "x", dueAt: due }), "NOT_FOUND");
    await expectAppError(completeNextStep(a.headers, contactId), "NOT_FOUND");
    expect((await listContacts(a.headers, {})).items).toEqual([]);
    expect((await listContacts(a.headers, { q: "0551" })).items).toEqual([]);

    // The same phone is a new contact in workspace A (identities are unique per workspace).
    await createContact(a.headers, { displayName: "A customer", phone: "0551234567" });
    const row = await prisma.contact.findUniqueOrThrow({ where: { id: contactId } });
    expect([row.displayName, row.nextStepText]).toEqual(["B customer", null]);
  });
});
