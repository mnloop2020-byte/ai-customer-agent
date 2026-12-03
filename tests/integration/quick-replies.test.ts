import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createQuickReply, deleteQuickReply, listQuickReplies, updateQuickReply } from "@/modules/inbox/quick-replies";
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

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

async function team() {
  const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
  await createWorkspace(owner.headers, { name: "منشأة" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified("staff@a.test", undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: "staff@a.test" });
  await acceptInvitation(staff.headers, invitationId);
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("saved replies", () => {
  test("owner and staff create, edit and delete; list is sorted by title", async () => {
    const t = await team();
    const welcome = await createQuickReply(t.staff, { title: "ترحيب", body: "أهلاً وسهلاً، كيف نقدر نخدمك؟" });
    await createQuickReply(t.owner, { title: "الموقع", body: "حي الياسمين" });
    expect(welcome).toMatchObject({ id: expect.any(String), title: "ترحيب", body: "أهلاً وسهلاً، كيف نقدر نخدمك؟" });
    expect((await listQuickReplies(t.staff)).map((r) => r.title)).toEqual(["الموقع", "ترحيب"]);

    const edited = await updateQuickReply(t.owner, welcome.id, { title: "ترحيب", body: "حياك الله" });
    expect(edited.body).toBe("حياك الله");
    await deleteQuickReply(t.staff, welcome.id);
    expect((await listQuickReplies(t.owner)).map((r) => r.title)).toEqual(["الموقع"]);
    await expectAppError(deleteQuickReply(t.staff, welcome.id), "NOT_FOUND");
    await expectAppError(updateQuickReply(t.staff, welcome.id, { title: "x", body: "y" }), "NOT_FOUND");
  });

  test("title 0/61 chars or body 0/2001 → VALIDATION; text is cleaned like messages", async () => {
    const t = await team();
    for (const input of [
      { title: "", body: "x" },
      { title: "ع".repeat(61), body: "x" },
      { title: "x", body: "   " },
      { title: "x", body: "ب".repeat(2001) },
      { title: 1 as unknown as string, body: "x" },
    ]) {
      await expectAppError(createQuickReply(t.owner, input), "VALIDATION");
    }
    expect(await prisma.quickReply.count()).toBe(0);
    const cleaned = await createQuickReply(t.owner, { title: " ترحيب‮ ", body: "مرحبا\u0007" });
    expect(cleaned).toMatchObject({ title: "ترحيب", body: "مرحبا" });
  });

  test("the 101st → CONFLICT, also when two creates race at 100", async () => {
    const t = await team();
    await prisma.quickReply.createMany({
      data: Array.from({ length: 99 }, (_, i) => ({ workspaceId: t.workspaceId, title: `رد ${i}`, body: "نص" })),
    });
    const results = await Promise.allSettled([
      createQuickReply(t.owner, { title: "أ", body: "نص" }),
      createQuickReply(t.staff, { title: "ب", body: "نص" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.quickReply.count()).toBe(100);
    await expectAppError(createQuickReply(t.owner, { title: "ج", body: "نص" }), "CONFLICT");
  });

  test("audit entries carry ids only (no title or body)", async () => {
    const t = await team();
    const r = await createQuickReply(t.owner, { title: "السعر الخاص", body: "عرض نهاية الأسبوع" });
    await updateQuickReply(t.owner, r.id, { title: "السعر الخاص", body: "عرض جديد" });
    await deleteQuickReply(t.owner, r.id);
    const audit = await prisma.auditLog.findMany({ where: { action: { startsWith: "quick_reply." } }, orderBy: { createdAt: "asc" } });
    expect(audit.map((a) => [a.action, a.entityId])).toEqual([
      ["quick_reply.created", r.id],
      ["quick_reply.updated", r.id],
      ["quick_reply.deleted", r.id],
    ]);
    expectNoPii(audit.map((a) => ({ data: a })), ["السعر الخاص", "عرض"]);
  });
});
