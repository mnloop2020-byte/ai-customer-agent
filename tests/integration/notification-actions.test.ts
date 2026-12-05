import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { saveMyPushSubscription } from "@/modules/notifications/subscriptions";
import { sendTestPush } from "@/modules/notifications/test-push";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { fakePush } from "../helpers/push";

// The settings page's "Send test" (spec §5.4): this device only, the member's own subscription, rate-limited.
// The server action is a thin wrapper (modules/notifications/actions.ts → sendTestPushAction).

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;

async function team() {
  const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
  await createWorkspace(owner.headers, { name: "عيادة النخبة" });
  const staff = await signUpVerified("staff@a.test", undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: "staff@a.test" });
  await acceptInvitation(staff.headers, invitationId);
  await prisma.user.update({ where: { id: staff.userId }, data: { locale: "en" } });
  await saveMyPushSubscription(owner.headers, { endpoint: endpoint("owner-phone"), keys: KEYS });
  await saveMyPushSubscription(staff.headers, { endpoint: endpoint("staff-phone"), keys: KEYS });
  return { owner: owner.headers, staff: staff.headers };
}

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

describe("sendTestPush", () => {
  test("sendTestPushAction: own device only; 6th within a minute → RATE_LIMITED", async () => {
    const t = await team();
    const push = fakePush();
    expect(await sendTestPush(t.staff, endpoint("staff-phone"), { push })).toEqual({ delivered: true });
    expect(push.calls[0]).toMatchObject({
      endpoint: endpoint("staff-phone"),
      payload: { title: "عيادة النخبة", body: "This is a test alert: notifications work on this device.", silent: false },
      opts: { urgency: "high" },
    });
    for (let i = 0; i < 4; i++) await sendTestPush(t.staff, endpoint("staff-phone"), { push });
    await expectAppError(sendTestPush(t.staff, endpoint("staff-phone"), { push }), "RATE_LIMITED");
    expect(push.calls).toHaveLength(5);
    // The limit is per member: the owner can still test.
    expect(await sendTestPush(t.owner, endpoint("owner-phone"), { push })).toEqual({ delivered: true });
  });

  test("sendTestPushAction with another member's endpoint → NOT_FOUND, nothing sent", async () => {
    const t = await team();
    const push = fakePush();
    await expectAppError(sendTestPush(t.staff, endpoint("owner-phone"), { push }), "NOT_FOUND");
    await expectAppError(sendTestPush(t.staff, endpoint("unknown"), { push }), "NOT_FOUND");
    await expectAppError(sendTestPush(t.staff, "https://169.254.169.254/x", { push }), "VALIDATION");
    expect(push.calls).toHaveLength(0);
  });

  test("a device the push service no longer knows (410) is removed and reported as not delivered", async () => {
    const t = await team();
    const push = fakePush([{ ok: false, gone: true, status: 410 }]);
    expect(await sendTestPush(t.staff, endpoint("staff-phone"), { push })).toEqual({ delivered: false });
    expect(await prisma.pushSubscription.count({ where: { endpoint: endpoint("staff-phone") } })).toBe(0);
  });

  test("Push not configured → VALIDATION, nothing sent", async () => {
    const t = await team();
    await expectAppError(sendTestPush(t.staff, endpoint("staff-phone"), { push: null }), "VALIDATION");
  });
});
