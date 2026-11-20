import { beforeEach, describe, expect, test } from "vitest";
import { prisma } from "@/shared/db/client";
import { resetDatabase } from "../setup/db";

async function createWorkspace(id: string) {
  return prisma.organization.create({ data: { id, name: `Workspace ${id}`, slug: `ws-${id}` } });
}

beforeEach(async () => {
  await resetDatabase();
});

describe("foundation schema", () => {
  test("audit log requires an existing workspace", async () => {
    await expect(
      prisma.auditLog.create({
        data: { workspaceId: "missing", actorType: "SYSTEM", action: "x", entityType: "y" },
      }),
    ).rejects.toThrow();
  });

  test("deleting a workspace deletes its audit logs", async () => {
    await createWorkspace("w1");
    await prisma.auditLog.create({
      data: { workspaceId: "w1", actorType: "USER", actorId: "u1", action: "workspace.created", entityType: "Workspace" },
    });
    await prisma.organization.delete({ where: { id: "w1" } });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  test("workspace defaults are SA / Asia/Riyadh / ar", async () => {
    const ws = await createWorkspace("w2");
    expect(ws.country).toBe("SA");
    expect(ws.timezone).toBe("Asia/Riyadh");
    expect(ws.defaultLocale).toBe("ar");
  });

  test("a user can be a member of a workspace only once", async () => {
    await createWorkspace("w3");
    await prisma.user.create({ data: { id: "u1", name: "Sara", email: "sara@clinic.com" } });
    await prisma.member.create({ data: { id: "m1", organizationId: "w3", userId: "u1", role: "owner" } });
    await expect(
      prisma.member.create({ data: { id: "m2", organizationId: "w3", userId: "u1", role: "member" } }),
    ).rejects.toThrow();
  });

  test("user locale defaults to ar", async () => {
    const user = await prisma.user.create({ data: { id: "u2", name: "Ahmed", email: "ahmed@clinic.com" } });
    expect(user.locale).toBe("ar");
  });
});
