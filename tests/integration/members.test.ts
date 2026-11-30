import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { getWorkspaceContext } from "@/modules/workspaces/context";
import {
  acceptInvitation,
  cancelInvitation,
  INVITES_PER_HOUR,
  inviteMember,
  listInvitations,
  listMembers,
  removeMember,
} from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { extractLink, lastEmailTo, signUpVerified } from "../helpers/auth";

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

async function ownerWithWorkspace(email = "owner@clinic.com", defaultLocale: "ar" | "en" = "ar") {
  const owner = await signUpVerified(email, undefined, "Sara");
  const workspace = await createWorkspace(owner.headers, { name: "عيادة النخبة", defaultLocale });
  return { owner, workspace };
}

describe("invitations", () => {
  test("sending invitations is rate limited per workspace (no spam through the platform)", async () => {
    const { owner } = await ownerWithWorkspace();
    clearMemoryOutbox();
    for (let i = 0; i < INVITES_PER_HOUR; i++) {
      await inviteMember(owner.headers, { email: `person${i}@x.com` });
    }
    await expectAppError(inviteMember(owner.headers, { email: "one-too-many@x.com" }), "RATE_LIMITED");
    expect(getMemoryOutbox()).toHaveLength(INVITES_PER_HOUR);
    expect(await prisma.invitation.count({ where: { email: "one-too-many@x.com" } })).toBe(0);
  });

  test("owner invites, invitee accepts and becomes staff in that workspace", async () => {
    const { owner, workspace } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "ahmed@clinic.com" });

    const invitee = await signUpVerified("ahmed@clinic.com", undefined, "Ahmed");
    expect(await acceptInvitation(invitee.headers, invitationId)).toEqual({ workspaceId: workspace.id });
    expect(await getWorkspaceContext(invitee.headers)).toEqual({
      userId: invitee.userId,
      workspaceId: workspace.id,
      role: "staff",
    });

    const members = await listMembers(owner.headers);
    expect(members.map((m) => [m.email, m.role]).sort()).toEqual([
      ["ahmed@clinic.com", "staff"],
      ["owner@clinic.com", "owner"],
    ]);
    const actions = (await prisma.auditLog.findMany({ where: { workspaceId: workspace.id } })).map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(["member.invited", "member.joined"]));
  });

  test("invitation email links to /invite/<id> in the workspace language", async () => {
    const { owner } = await ownerWithWorkspace("o2@x.com", "en");
    const { invitationId } = await inviteMember(owner.headers, { email: "staff@x.com" });
    const email = lastEmailTo("staff@x.com");
    expect(email.subject).toBe("Join عيادة النخبة");
    expect(extractLink(email)).toBe(`http://localhost:3000/invite/${invitationId}`);
    expect(email.text).toContain("Sara");
  });

  test("invite matches regardless of email letter case or spaces", async () => {
    const { owner } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "  Ahmed@Clinic.COM " });
    const invitee = await signUpVerified("ahmed@clinic.com");
    await expect(acceptInvitation(invitee.headers, invitationId)).resolves.toBeTruthy();
  });

  test("accepting while signed in as a different email is rejected and creates nothing", async () => {
    const { owner, workspace } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "ahmed@clinic.com" });
    const intruder = await signUpVerified("intruder@x.com");
    await expectAppError(acceptInvitation(intruder.headers, invitationId), "FORBIDDEN");
    expect(await prisma.member.count({ where: { organizationId: workspace.id } })).toBe(1);
  });

  test("expired invitations cannot be accepted", async () => {
    const { owner } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "late@x.com" });
    await prisma.invitation.update({ where: { id: invitationId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const invitee = await signUpVerified("late@x.com");
    await expectAppError(acceptInvitation(invitee.headers, invitationId), "NOT_FOUND");
  });

  test("cancelled invitations cannot be accepted", async () => {
    const { owner } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "c@x.com" });
    await cancelInvitation(owner.headers, invitationId);
    const invitee = await signUpVerified("c@x.com");
    await expectAppError(acceptInvitation(invitee.headers, invitationId), "NOT_FOUND");
  });

  test("owner sees pending invitations", async () => {
    const { owner } = await ownerWithWorkspace();
    await inviteMember(owner.headers, { email: "p@x.com" });
    const invitations = await listInvitations(owner.headers);
    expect(invitations).toHaveLength(1);
    expect(invitations[0]).toMatchObject({ email: "p@x.com", status: "pending" });
  });

  test("invalid email is a validation error", async () => {
    const { owner } = await ownerWithWorkspace();
    await expectAppError(inviteMember(owner.headers, { email: "not-an-email" }), "VALIDATION");
  });
});

describe("owner-only actions", () => {
  async function ownerAndStaff() {
    const { owner, workspace } = await ownerWithWorkspace();
    const { invitationId } = await inviteMember(owner.headers, { email: "staff@clinic.com" });
    const staff = await signUpVerified("staff@clinic.com");
    await acceptInvitation(staff.headers, invitationId);
    return { owner, staff, workspace };
  }

  test("staff cannot invite, list invitations, cancel or remove", async () => {
    const { owner, staff } = await ownerAndStaff();
    const { invitationId } = await inviteMember(owner.headers, { email: "x@x.com" });
    const ownerMember = (await listMembers(owner.headers)).find((m) => m.role === "owner")!;

    await expectAppError(inviteMember(staff.headers, { email: "y@x.com" }), "FORBIDDEN");
    await expectAppError(listInvitations(staff.headers), "FORBIDDEN");
    await expectAppError(cancelInvitation(staff.headers, invitationId), "FORBIDDEN");
    await expectAppError(removeMember(staff.headers, ownerMember.memberId), "FORBIDDEN");
  });

  test("staff can see the member list", async () => {
    const { staff } = await ownerAndStaff();
    expect(await listMembers(staff.headers)).toHaveLength(2);
  });

  test("owner removes staff, who loses access immediately", async () => {
    const { owner, staff, workspace } = await ownerAndStaff();
    const staffMember = (await listMembers(owner.headers)).find((m) => m.role === "staff")!;
    await removeMember(owner.headers, staffMember.memberId);
    expect(await getWorkspaceContext(staff.headers)).toBeNull();
    const log = await prisma.auditLog.findFirst({ where: { workspaceId: workspace.id, action: "member.removed" } });
    expect(log?.entityId).toBe(staffMember.memberId);
  });

  test("the last owner cannot be removed", async () => {
    const { owner } = await ownerAndStaff();
    const ownerMember = (await listMembers(owner.headers)).find((m) => m.role === "owner")!;
    await expectAppError(removeMember(owner.headers, ownerMember.memberId), "CONFLICT");
  });

  test("audit metadata never contains the invitee email", async () => {
    const { owner, workspace } = await ownerWithWorkspace();
    await inviteMember(owner.headers, { email: "private@x.com" });
    const logs = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id } });
    expect(JSON.stringify(logs)).not.toContain("private@x.com");
  });
});
