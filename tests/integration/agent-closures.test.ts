import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { addClosure, deleteClosure, listClosures, MAX_CLOSURES } from "@/modules/agent/closures";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";

// Holidays (closed date ranges, Part 4c). "Today" is injected: Thursday 2026-12-17 in Riyadh.
const NOW = new Date("2026-12-17T21:00:00+03:00");

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function team(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `عيادة ${prefix}`, template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);
  await prisma.organization.update({ where: { id: ctx.workspaceId }, data: { timezone: "Asia/Riyadh" } });
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

const EID = { name: "إجازة عيد الفطر", startDate: "2026-12-19", endDate: "2026-12-20", note: "كل عام وأنتم بخير 🌙" };

describe("closures (holidays)", () => {
  test("owner and staff add, list (by start, past flagged) and delete", async () => {
    const t = await team();
    const later = await addClosure(t.staff, { name: "إجازة اليوم الوطني", startDate: "2027-01-05", endDate: "2027-01-05" }, NOW);
    const eid = await addClosure(t.owner, EID, NOW);
    expect(eid).toMatchObject({ id: expect.any(String), ...EID, past: false });
    expect(later.note).toBeNull();

    // A holiday that ended yesterday (written directly: adding past holidays is refused).
    await prisma.closure.create({
      data: { workspaceId: t.workspaceId, name: "قديمة", startDate: new Date("2026-12-10"), endDate: new Date("2026-12-16") },
    });
    const list = await listClosures(t.staff, NOW);
    expect(list.map((c) => [c.name, c.past])).toEqual([
      ["قديمة", true],
      ["إجازة عيد الفطر", false],
      ["إجازة اليوم الوطني", false],
    ]);

    await deleteClosure(t.staff, eid.id);
    expect((await listClosures(t.owner, NOW)).map((c) => c.name)).toEqual(["قديمة", "إجازة اليوم الوطني"]);
    await expectAppError(deleteClosure(t.owner, eid.id), "NOT_FOUND");
  });

  test("a holiday ending today is not past; one starting today may be added", async () => {
    const t = await team();
    const today = await addClosure(t.owner, { name: "اليوم", startDate: "2026-12-17", endDate: "2026-12-17" }, NOW);
    expect(today.past).toBe(false);
  });

  test("every validation rule → VALIDATION, nothing saved", async () => {
    const t = await team();
    for (const input of [
      { ...EID, name: "" },
      { ...EID, name: "   " },
      { ...EID, name: "ع".repeat(61) },
      { ...EID, note: "ب".repeat(201) },
      { ...EID, startDate: "2026-12-20", endDate: "2026-12-19" }, // end before start
      { ...EID, startDate: "2026-12-18", endDate: "2027-01-18" }, // 32 days
      { ...EID, startDate: "2027-02-28", endDate: "2027-02-30" }, // not a real date
      { ...EID, startDate: "19-12-2026" },
      { ...EID, startDate: "2026-12-01", endDate: "2026-12-16" }, // ended yesterday
    ]) {
      await expectAppError(addClosure(t.owner, input, NOW), "VALIDATION");
    }
    expect(await prisma.closure.count()).toBe(0);

    // The edges are allowed: 60-char name, 200-char note, a 31-day span; an empty note is stored as null.
    await addClosure(t.owner, { name: "ع".repeat(60), startDate: "2026-12-18", endDate: "2027-01-17", note: "ب".repeat(200) }, NOW);
    expect((await addClosure(t.owner, { ...EID, note: "  " }, NOW)).note).toBeNull();
  });

  test(`the ${MAX_CLOSURES + 1}st holiday → CONFLICT, also when two adds race`, async () => {
    const t = await team();
    await prisma.closure.createMany({
      data: Array.from({ length: MAX_CLOSURES - 1 }, (_, i) => ({
        workspaceId: t.workspaceId,
        name: `إجازة ${i}`,
        startDate: new Date("2027-01-01"),
        endDate: new Date("2027-01-01"),
      })),
    });
    const results = await Promise.allSettled([addClosure(t.owner, EID, NOW), addClosure(t.staff, EID, NOW)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(AppError);
    expect((rejected.reason as AppError).code).toBe("CONFLICT");
    expect(await prisma.closure.count()).toBe(MAX_CLOSURES);
  });

  test("another workspace's holiday: not listed, delete → NOT_FOUND", async () => {
    const a = await team("a");
    const b = await team("b");
    const eid = await addClosure(a.owner, EID, NOW);
    expect(await listClosures(b.owner, NOW)).toEqual([]);
    await expectAppError(deleteClosure(b.owner, eid.id), "NOT_FOUND");
    expect(await prisma.closure.count()).toBe(1);
  });

  test("audit rows carry ids only, never the name or the note", async () => {
    const t = await team();
    const eid = await addClosure(t.owner, EID, NOW);
    await deleteClosure(t.staff, eid.id);
    const rows = await prisma.auditLog.findMany({
      where: { workspaceId: t.workspaceId, action: { startsWith: "agent.closure_" } },
      orderBy: { createdAt: "asc" },
    });
    expect(rows.map((r) => [r.action, r.entityId])).toEqual([
      ["agent.closure_added", eid.id],
      ["agent.closure_deleted", eid.id],
    ]);
    expectNoPii(rows.map((r) => ({ data: r.metadata })), [EID.name, EID.note]);
  });
});
