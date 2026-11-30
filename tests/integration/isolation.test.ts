import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { listAuditLog } from "@/modules/audit/list";
import { recordAudit } from "@/modules/audit/record";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { getWorkspaceContext, requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { acceptInvitation, cancelInvitation, inviteMember, listMembers, removeMember } from "@/modules/workspaces/members";
import { switchWorkspace } from "@/modules/workspaces/switch";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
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

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

/** Two independent workspaces, each with an owner, a staff member, a pending invitation and audit entries. */
async function twoWorkspaces() {
  async function build(prefix: string, name: string) {
    const owner = await signUpVerified(`owner@${prefix}.test`);
    const ws = await createWorkspace(owner.headers, { name });
    const { invitationId: staffInvite } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
    const staff = await signUpVerified(`staff@${prefix}.test`);
    await acceptInvitation(staff.headers, staffInvite);
    const { invitationId: pendingInvite } = await inviteMember(owner.headers, { email: `pending@${prefix}.test` });
    const ctx: WorkspaceContext = await requireWorkspaceContext(owner.headers);
    const staffMember = (await listMembers(owner.headers)).find((m) => m.role === "staff")!;
    return { owner, staff, ws, ctx, pendingInvite, staffMemberId: staffMember.memberId };
  }
  return { a: await build("a", "عيادة أ"), b: await build("b", "عقارات ب") };
}

describe("scopedDb", () => {
  test("A reads only A's audit log", async () => {
    const { a, b } = await twoWorkspaces();
    const rows = await scopedDb(a.ctx).auditLog.findMany();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.workspaceId === a.ws.id)).toBe(true);
    expect(await scopedDb(a.ctx).auditLog.count({ where: { workspaceId: b.ws.id } })).toBe(0);
  });

  test("findUnique / findFirst on B's row from A return null", async () => {
    const { a, b } = await twoWorkspaces();
    const bRow = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: b.ws.id } });
    expect(await scopedDb(a.ctx).auditLog.findUnique({ where: { id: bRow.id } })).toBeNull();
    expect(await scopedDb(a.ctx).auditLog.findFirst({ where: { id: bRow.id } })).toBeNull();
  });

  test("updateMany / deleteMany on B's rows from A affect 0 rows; update/delete by id fail", async () => {
    const { a, b } = await twoWorkspaces();
    const bRow = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: b.ws.id } });
    expect((await scopedDb(a.ctx).auditLog.updateMany({ where: { id: bRow.id }, data: { action: "hacked" } })).count).toBe(0);
    expect((await scopedDb(a.ctx).auditLog.deleteMany({ where: { id: bRow.id } })).count).toBe(0);
    await expect(scopedDb(a.ctx).auditLog.update({ where: { id: bRow.id }, data: { action: "hacked" } })).rejects.toThrow();
    await expect(scopedDb(a.ctx).auditLog.delete({ where: { id: bRow.id } })).rejects.toThrow();
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: bRow.id } })).action).not.toBe("hacked");
  });

  test("asking for B's workspace explicitly matches nothing (not A's rows, not B's)", async () => {
    const { a, b } = await twoWorkspaces();
    expect(await scopedDb(a.ctx).auditLog.findMany({ where: { workspaceId: b.ws.id } })).toEqual([]);
    expect(await scopedDb(a.ctx).auditLog.count({ where: { workspaceId: b.ws.id } })).toBe(0);
    expect(
      await scopedDb(a.ctx).auditLog.findMany({ where: { OR: [{ workspaceId: b.ws.id }, { action: "workspace.created" }] } }),
    ).toSatisfy((rows: Array<{ workspaceId: string }>) => rows.every((r) => r.workspaceId === a.ws.id));
  });

  test("create fills workspaceId; an explicit foreign workspaceId throws", async () => {
    const { a, b } = await twoWorkspaces();
    const row = await scopedDb(a.ctx).auditLog.create({
      data: { actorType: "SYSTEM", action: "test", entityType: "Test" } as never,
    });
    expect(row.workspaceId).toBe(a.ws.id);
    await expect(
      scopedDb(a.ctx).auditLog.create({ data: { workspaceId: b.ws.id, actorType: "SYSTEM", action: "x", entityType: "y" } }),
    ).rejects.toThrow(/workspace/i);
  });

  test("upsert cannot move A's row to B through update.workspaceId", async () => {
    const { a, b } = await twoWorkspaces();
    const aRow = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: a.ws.id } });
    await expect(
      scopedDb(a.ctx).auditLog.upsert({
        where: { id: aRow.id },
        create: { actorType: "SYSTEM", action: "x", entityType: "y" } as never,
        update: { workspaceId: b.ws.id },
      }),
    ).rejects.toThrow(/workspace/i);
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: aRow.id } })).workspaceId).toBe(a.ws.id);
  });

  test("relation writes (connect) to another workspace are refused on update and create", async () => {
    const { a, b } = await twoWorkspaces();
    const aRow = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: a.ws.id } });
    await expect(
      scopedDb(a.ctx).auditLog.update({ where: { id: aRow.id }, data: { workspace: { connect: { id: b.ws.id } } } }),
    ).rejects.toThrow(/workspace/i);
    await expect(
      scopedDb(a.ctx).auditLog.create({
        data: { actorType: "SYSTEM", action: "x", entityType: "y", workspace: { connect: { id: b.ws.id } } },
      }),
    ).rejects.toThrow(/workspace/i);
    expect((await prisma.auditLog.findUniqueOrThrow({ where: { id: aRow.id } })).workspaceId).toBe(a.ws.id);
    expect(await prisma.auditLog.count({ where: { workspaceId: b.ws.id, action: "x" } })).toBe(0);
  });

  test("tenant rows cannot be reached through a non-tenant model's include/select", async () => {
    const { a, b } = await twoWorkspaces();
    await expect(
      scopedDb(a.ctx).organization.findUnique({ where: { id: b.ws.id }, include: { auditLogs: true } }),
    ).rejects.toThrow(/tenant relation/i);
    await expect(
      scopedDb(a.ctx).organization.findMany({ select: { id: true, auditLogs: { take: 1 } } }),
    ).rejects.toThrow(/tenant relation/i);
    await expect(
      scopedDb(a.ctx).organization.findMany({ select: { _count: { select: { auditLogs: true } } } }),
    ).rejects.toThrow(/tenant relation/i);
  });
});

describe("module functions across workspaces", () => {
  test("A's owner cannot cancel B's invitation or remove B's staff (NOT_FOUND, nothing changes)", async () => {
    const { a, b } = await twoWorkspaces();
    await expectAppError(cancelInvitation(a.owner.headers, b.pendingInvite), "NOT_FOUND");
    await expectAppError(removeMember(a.owner.headers, b.staffMemberId), "NOT_FOUND");
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: b.pendingInvite } })).status).toBe("pending");
    expect(await prisma.member.findUnique({ where: { id: b.staffMemberId } })).not.toBeNull();
  });

  test("member lists never include the other workspace", async () => {
    const { a } = await twoWorkspaces();
    const emails = (await listMembers(a.owner.headers)).map((m) => m.email);
    expect(emails.every((e) => e.endsWith("@a.test"))).toBe(true);
  });

  test("listAuditLog is owner-only and shows only the owner's workspace", async () => {
    const { a } = await twoWorkspaces();
    const entries = await listAuditLog(a.owner.headers);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.workspaceId === a.ws.id)).toBe(true);
    await expectAppError(listAuditLog(a.staff.headers), "FORBIDDEN");
  });

  test("switching to a workspace you are not a member of is rejected and changes nothing", async () => {
    const { a, b } = await twoWorkspaces();
    await expectAppError(switchWorkspace(a.owner.headers, b.ws.id), "NOT_FOUND");
    expect((await getWorkspaceContext(a.owner.headers))?.workspaceId).toBe(a.ws.id);
  });

  test("a member of two workspaces can switch between them", async () => {
    const { a, b } = await twoWorkspaces();
    const { invitationId } = await inviteMember(b.owner.headers, { email: "owner@a.test" });
    await acceptInvitation(a.owner.headers, invitationId);
    expect(await getWorkspaceContext(a.owner.headers)).toMatchObject({ workspaceId: b.ws.id, role: "staff" });
    await switchWorkspace(a.owner.headers, a.ws.id);
    expect(await getWorkspaceContext(a.owner.headers)).toMatchObject({ workspaceId: a.ws.id, role: "owner" });
  });

  test("recordAudit entries stay in their own workspace", async () => {
    const { a, b } = await twoWorkspaces();
    await recordAudit({ workspaceId: b.ws.id, actorType: "SYSTEM", action: "b.only", entityType: "Test" });
    expect((await listAuditLog(a.owner.headers)).some((e) => e.action === "b.only")).toBe(false);
  });
});
