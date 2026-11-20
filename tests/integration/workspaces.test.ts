import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { getWorkspaceContext, requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signIn, signUpVerified } from "../helpers/auth";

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

describe("createWorkspace", () => {
  test("creator becomes owner and the workspace becomes active", async () => {
    const { userId, headers } = await signUpVerified("owner@clinic.com");
    const ws = await createWorkspace(headers, { name: "عيادة النخبة لطب الأسنان" });
    expect(await getWorkspaceContext(headers)).toEqual({ userId, workspaceId: ws.id, role: "owner" });
  });

  test("defaults are SA / Asia/Riyadh / ar, and given values are kept", async () => {
    const { headers } = await signUpVerified("a@x.com");
    const ws = await createWorkspace(headers, { name: "Clinic A" });
    const row = await prisma.organization.findUniqueOrThrow({ where: { id: ws.id } });
    expect([row.country, row.timezone, row.defaultLocale]).toEqual(["SA", "Asia/Riyadh", "ar"]);

    const { headers: h2 } = await signUpVerified("b@x.com");
    const ws2 = await createWorkspace(h2, { name: "Klinik B", country: "TR", timezone: "Europe/Istanbul", defaultLocale: "en" });
    const row2 = await prisma.organization.findUniqueOrThrow({ where: { id: ws2.id } });
    expect([row2.country, row2.timezone, row2.defaultLocale]).toEqual(["TR", "Europe/Istanbul", "en"]);
  });

  test("the business type (template) is stored, GENERAL by default", async () => {
    const { headers } = await signUpVerified("t1@x.com");
    const general = await createWorkspace(headers, { name: "Shop" });
    const { headers: h2 } = await signUpVerified("t2@x.com");
    const clinic = await createWorkspace(h2, { name: "Clinic", template: "CLINIC" });
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: general.id } })).template).toBe("GENERAL");
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: clinic.id } })).template).toBe("CLINIC");
  });

  test("an unknown business type is rejected", async () => {
    const { headers } = await signUpVerified("t3@x.com");
    // A valid name, so only the template can cause the rejection.
    await expectAppError(createWorkspace(headers, { name: "Valid name", template: "HOSPITAL" as never }), "VALIDATION");
  });

  test("two workspaces with the same Arabic name get different slugs", async () => {
    const { headers: h1 } = await signUpVerified("c@x.com");
    const { headers: h2 } = await signUpVerified("d@x.com");
    const a = await createWorkspace(h1, { name: "عيادة النخبة" });
    const b = await createWorkspace(h2, { name: "عيادة النخبة" });
    expect(a.slug).not.toBe(b.slug);
    expect(a.slug).toMatch(/^[a-z0-9-]{4,}$/);
  });

  test("workspace creation is audited", async () => {
    const { userId, headers } = await signUpVerified("e@x.com");
    const ws = await createWorkspace(headers, { name: "Audited" });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { workspaceId: ws.id } });
    expect(log).toMatchObject({ actorType: "USER", actorId: userId, action: "workspace.created", entityType: "Workspace", entityId: ws.id });
  });

  test("rejects blank names and unsupported locales", async () => {
    const { headers } = await signUpVerified("f@x.com");
    await expectAppError(createWorkspace(headers, { name: "   " }), "VALIDATION");
    await expectAppError(createWorkspace(headers, { name: "Valid", defaultLocale: "fr" as "ar" }), "VALIDATION");
  });

  test("requires a signed-in user", async () => {
    await expectAppError(createWorkspace(new Headers(), { name: "No session" }), "UNAUTHENTICATED");
  });
});

describe("workspace context", () => {
  test("signed-in user with no workspace has no context", async () => {
    const { headers } = await signUpVerified("g@x.com");
    expect(await getWorkspaceContext(headers)).toBeNull();
    await expectAppError(requireWorkspaceContext(headers), "NOT_FOUND");
  });

  test("no session → UNAUTHENTICATED", async () => {
    expect(await getWorkspaceContext(new Headers())).toBeNull();
    await expectAppError(requireWorkspaceContext(new Headers()), "UNAUTHENTICATED");
  });

  test("staff is FORBIDDEN on owner-only access; owner passes", async () => {
    const { headers: ownerHeaders } = await signUpVerified("o@x.com");
    const ws = await createWorkspace(ownerHeaders, { name: "Roles" });
    await expect(requireWorkspaceContext(ownerHeaders, { role: "owner" })).resolves.toMatchObject({ role: "owner" });

    // Turn the owner's membership into a plain member to simulate a staff session.
    await prisma.member.updateMany({ where: { organizationId: ws.id }, data: { role: "member" } });
    await expect(requireWorkspaceContext(ownerHeaders)).resolves.toMatchObject({ role: "staff" });
    await expectAppError(requireWorkspaceContext(ownerHeaders, { role: "owner" }), "FORBIDDEN");
  });

  test("signing in again restores the user's workspace (new sessions start with an active workspace)", async () => {
    const { userId, headers } = await signUpVerified("returning@x.com");
    const ws = await createWorkspace(headers, { name: "Returning" });
    const fresh = await signIn("returning@x.com");
    expect(await getWorkspaceContext(fresh)).toEqual({ userId, workspaceId: ws.id, role: "owner" });
  });

  test("a member removed from the workspace loses access immediately", async () => {
    const { headers } = await signUpVerified("h@x.com");
    const ws = await createWorkspace(headers, { name: "Removal" });
    await prisma.member.deleteMany({ where: { organizationId: ws.id } });
    expect(await getWorkspaceContext(headers)).toBeNull();
    await expectAppError(requireWorkspaceContext(headers), "NOT_FOUND");
  });
});

describe("getWorkspaceProfile", () => {
  test("returns the active workspace's template, country and time zone", async () => {
    const { headers } = await signUpVerified("o@x.com");
    await createWorkspace(headers, { name: "Klinik", template: "CLINIC", country: "TR", timezone: "Europe/Istanbul" });
    const ctx = await requireWorkspaceContext(headers);
    expect(await getWorkspaceProfile(ctx)).toEqual({ template: "CLINIC", country: "TR", timeZone: "Europe/Istanbul" });
  });
});
