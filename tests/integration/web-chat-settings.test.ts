import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { getWebChatSettings, setWebChatEnabled } from "@/modules/messaging/web-chat-settings";
import { resolvePublicChat } from "@/modules/messaging/visitor";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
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

async function clinic() {
  const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
  await createWorkspace(owner.headers, { name: "عيادة النور", template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified("staff@a.test", undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: "staff@a.test" });
  await acceptInvitation(staff.headers, invitationId);
  const { slug } = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId } });
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId, slug };
}

const audits = (workspaceId: string) =>
  prisma.auditLog.findMany({ where: { workspaceId, action: { startsWith: "webchat." } }, orderBy: { createdAt: "asc" } });

describe("web chat settings", () => {
  test("disabled by default; owner and staff both read the settings and the public link", async () => {
    const c = await clinic();
    const expected = { enabled: false, url: `http://localhost:3000/chat/${c.slug}` };
    expect(await getWebChatSettings(c.owner)).toEqual(expected);
    expect(await getWebChatSettings(c.staff)).toEqual(expected);
    expect(await resolvePublicChat(c.slug)).toBeNull();
  });

  test("owner enables → resolvePublicChat(slug) is non-null; disabling hides it again", async () => {
    const c = await clinic();
    await setWebChatEnabled(c.owner, true);
    expect((await getWebChatSettings(c.staff)).enabled).toBe(true);
    expect(await resolvePublicChat(c.slug)).toMatchObject({ workspaceId: c.workspaceId, workspaceName: "عيادة النور" });

    await setWebChatEnabled(c.owner, false);
    expect(await resolvePublicChat(c.slug)).toBeNull();
  });

  test("staff → FORBIDDEN and nothing changes", async () => {
    const c = await clinic();
    await expect(setWebChatEnabled(c.staff, true)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "FORBIDDEN",
    );
    expect((await getWebChatSettings(c.owner)).enabled).toBe(false);
    expect(await audits(c.workspaceId)).toEqual([]);
  });

  test("one audit row per real change, none for a no-op", async () => {
    const c = await clinic();
    await setWebChatEnabled(c.owner, false); // already off: no-op
    await setWebChatEnabled(c.owner, true);
    await setWebChatEnabled(c.owner, true); // already on: no-op
    await setWebChatEnabled(c.owner, false);

    const rows = await audits(c.workspaceId);
    expect(rows.map((r) => [r.action, r.entityType, r.entityId, r.actorType])).toEqual([
      ["webchat.enabled", "Workspace", c.workspaceId, "USER"],
      ["webchat.disabled", "Workspace", c.workspaceId, "USER"],
    ]);
  });

  test("a non-boolean value → VALIDATION", async () => {
    const c = await clinic();
    await expect(setWebChatEnabled(c.owner, "true" as unknown as boolean)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "VALIDATION",
    );
    expect((await getWebChatSettings(c.owner)).enabled).toBe(false);
  });
});
