import { afterAll, beforeEach, describe, expect, test } from "vitest";
import {
  getMyNotificationSettings,
  saveMyNotificationSettings,
  settingsForMembers,
} from "@/modules/notifications/preferences";
import {
  hasMyPushSubscription,
  removeMyDeviceEverywhere,
  removeMyPushSubscription,
  saveMyPushSubscription,
} from "@/modules/notifications/subscriptions";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember, removeMember } from "@/modules/workspaces/members";
import { switchWorkspace } from "@/modules/workspaces/switch";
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

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const endpoint = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;
const device = (n: number | string) => ({ endpoint: endpoint(n), keys: KEYS });

async function memberIdOf(workspaceId: string, userId: string): Promise<string> {
  const m = await prisma.member.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: workspaceId, userId } } });
  return m.id;
}

async function team() {
  const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
  const { id: workspaceId } = await createWorkspace(owner.headers, { name: "منشأة" });
  const staff = await signUpVerified("staff@a.test", undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: "staff@a.test" });
  await acceptInvitation(staff.headers, invitationId);
  return {
    owner: owner.headers,
    staff: staff.headers,
    ownerUserId: owner.userId,
    staffUserId: staff.userId,
    workspaceId,
    ownerMemberId: await memberIdOf(workspaceId, owner.userId),
    staffMemberId: await memberIdOf(workspaceId, staff.userId),
  };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("notification settings", () => {
  test("defaults: owner email on, staff email off, outside hours SILENT", async () => {
    const t = await team();
    expect(await getMyNotificationSettings(t.owner)).toEqual({ emailEnabled: true, outsideHours: "SILENT", email: "owner@a.test" });
    expect(await getMyNotificationSettings(t.staff)).toEqual({ emailEnabled: false, outsideHours: "SILENT", email: "staff@a.test" });

    const map = await settingsForMembers(t.workspaceId, [
      { memberId: t.ownerMemberId, role: "owner" },
      { memberId: t.staffMemberId, role: "member" },
    ]);
    expect(map.get(t.ownerMemberId)).toEqual({ emailEnabled: true, outsideHours: "SILENT" });
    expect(map.get(t.staffMemberId)).toEqual({ emailEnabled: false, outsideHours: "SILENT" });
    expect(await prisma.notificationSettings.count()).toBe(0); // rows are created lazily
  });

  test("a member saves and reads only their own settings", async () => {
    const t = await team();
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "VIBRATE" });
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "VIBRATE" }); // upsert, still one row

    expect(await getMyNotificationSettings(t.staff)).toMatchObject({ emailEnabled: true, outsideHours: "VIBRATE" });
    expect(await getMyNotificationSettings(t.owner)).toMatchObject({ emailEnabled: true, outsideHours: "SILENT" });
    expect(await prisma.notificationSettings.findMany({ select: { memberId: true } })).toEqual([{ memberId: t.staffMemberId }]);

    const map = await settingsForMembers(t.workspaceId, [{ memberId: t.staffMemberId, role: "member" }]);
    expect(map.get(t.staffMemberId)).toEqual({ emailEnabled: true, outsideHours: "VIBRATE" });

    for (const bad of [
      { emailEnabled: "yes", outsideHours: "SILENT" },
      { emailEnabled: true, outsideHours: "LOUD" },
      { emailEnabled: true, outsideHours: "SILENT", memberId: t.ownerMemberId },
    ]) {
      await expectAppError(saveMyNotificationSettings(t.staff, bad as never), "VALIDATION");
    }
  });
});

describe("push subscriptions", () => {
  test("saving a subscription twice keeps one row; an 11th device evicts the oldest", async () => {
    const t = await team();
    await saveMyPushSubscription(t.owner, device("shared"));
    await saveMyPushSubscription(t.owner, device("shared"));
    expect(await prisma.pushSubscription.count()).toBe(1);

    // The same browser signed in as someone else in this workspace: the row moves to that member.
    await saveMyPushSubscription(t.staff, device("shared"));
    expect(await prisma.pushSubscription.findMany({ select: { memberId: true } })).toEqual([{ memberId: t.staffMemberId }]);

    for (let i = 0; i < 10; i++) await saveMyPushSubscription(t.owner, device(i));
    for (let i = 0; i < 10; i++) {
      await prisma.pushSubscription.updateMany({
        where: { endpoint: endpoint(i) },
        data: { createdAt: new Date(Date.UTC(2026, 0, 1 + i)) },
      });
    }
    await saveMyPushSubscription(t.owner, device(10));

    const owners = await prisma.pushSubscription.findMany({ where: { memberId: t.ownerMemberId }, select: { endpoint: true } });
    expect(owners).toHaveLength(10);
    expect(owners.map((r) => r.endpoint)).not.toContain(endpoint(0));
    expect(owners.map((r) => r.endpoint)).toContain(endpoint(10));
    expect(await prisma.pushSubscription.count({ where: { memberId: t.staffMemberId } })).toBe(1); // others untouched
  });

  test("a crafted endpoint is refused and nothing is stored", async () => {
    const t = await team();
    for (const bad of [
      "http://localhost/x",
      "https://169.254.169.254/latest/meta-data",
      "https://evil.example/fcm.googleapis.com",
    ]) {
      await expectAppError(saveMyPushSubscription(t.owner, { endpoint: bad, keys: KEYS }), "VALIDATION");
    }
    for (const keys of [
      { p256dh: "not base64url!", auth: KEYS.auth },
      { p256dh: KEYS.p256dh, auth: "" },
      { p256dh: "a".repeat(201), auth: KEYS.auth },
    ]) {
      await expectAppError(saveMyPushSubscription(t.owner, { endpoint: endpoint(1), keys }), "VALIDATION");
    }
    await expectAppError(saveMyPushSubscription(t.owner, { endpoint: 1 } as never), "VALIDATION");
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  test("removing in one workspace keeps the other and reports stillUsedElsewhere", async () => {
    const t = await team();
    const { id: second } = await createWorkspace(t.owner, { name: "فرع" }); // now active
    await saveMyPushSubscription(t.owner, device("laptop"));
    await switchWorkspace(t.owner, t.workspaceId);
    await saveMyPushSubscription(t.owner, device("laptop"));
    expect(await hasMyPushSubscription(t.owner, endpoint("laptop"))).toBe(true);

    expect(await removeMyPushSubscription(t.owner, endpoint("laptop"))).toEqual({ stillUsedElsewhere: true });
    expect(await hasMyPushSubscription(t.owner, endpoint("laptop"))).toBe(false);
    expect(await prisma.pushSubscription.findMany({ select: { workspaceId: true } })).toEqual([{ workspaceId: second }]);

    await switchWorkspace(t.owner, second);
    expect(await removeMyPushSubscription(t.owner, endpoint("laptop"))).toEqual({ stillUsedElsewhere: false });
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  test("removeMyDeviceEverywhere deletes the endpoint in every workspace of the user only", async () => {
    const t = await team();
    await saveMyPushSubscription(t.owner, device("phone"));
    await createWorkspace(t.owner, { name: "فرع" });
    await saveMyPushSubscription(t.owner, device("phone"));
    await saveMyPushSubscription(t.staff, device("staff-phone"));
    // The staff member has the same browser endpoint in a workspace of their own.
    const { id: staffOwn } = await createWorkspace(t.staff, { name: "متجر أحمد" });
    await saveMyPushSubscription(t.staff, device("phone"));

    await removeMyDeviceEverywhere(t.owner, endpoint("phone"));

    const left = await prisma.pushSubscription.findMany({ select: { workspaceId: true, endpoint: true }, orderBy: { endpoint: "asc" } });
    expect(left).toEqual([
      { workspaceId: staffOwn, endpoint: endpoint("phone") },
      { workspaceId: t.workspaceId, endpoint: endpoint("staff-phone") },
    ]);
    await expectAppError(removeMyDeviceEverywhere(t.owner, "https://169.254.169.254/x"), "VALIDATION");
  });

  test("removing a member deletes their settings and subscriptions (cascade)", async () => {
    const t = await team();
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "VIBRATE" });
    await saveMyPushSubscription(t.staff, device("staff-phone"));
    await saveMyPushSubscription(t.owner, device("owner-phone"));

    await removeMember(t.owner, t.staffMemberId);

    expect(await prisma.notificationSettings.count({ where: { memberId: t.staffMemberId } })).toBe(0);
    expect(await prisma.pushSubscription.count({ where: { memberId: t.staffMemberId } })).toBe(0);
    expect(await prisma.pushSubscription.count({ where: { memberId: t.ownerMemberId } })).toBe(1);
  });

  test("another workspace's rows are invisible (NOT_FOUND / not listed)", async () => {
    const t = await team();
    await saveMyPushSubscription(t.owner, device("owner-phone"));
    // Same workspace, another member's device: not theirs to see or remove.
    expect(await hasMyPushSubscription(t.staff, endpoint("owner-phone"))).toBe(false);
    await expectAppError(removeMyPushSubscription(t.staff, endpoint("owner-phone")), "NOT_FOUND");

    // Another workspace of the same user: not visible from this one.
    const { id: second } = await createWorkspace(t.owner, { name: "فرع" });
    expect(await hasMyPushSubscription(t.owner, endpoint("owner-phone"))).toBe(false);
    await expectAppError(removeMyPushSubscription(t.owner, endpoint("owner-phone")), "NOT_FOUND");
    expect(await prisma.pushSubscription.count()).toBe(1);

    // Settings saved in the first workspace are not read when asking about the second.
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "VIBRATE" });
    const elsewhere = await settingsForMembers(second, [{ memberId: t.staffMemberId, role: "member" }]);
    expect(elsewhere.get(t.staffMemberId)).toEqual({ emailEnabled: false, outsideHours: "SILENT" });
  });
});
