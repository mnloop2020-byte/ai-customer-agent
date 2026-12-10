import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { notify, type Alert } from "@/modules/notifications/notify";
import { saveMyNotificationSettings } from "@/modules/notifications/preferences";
import { saveMyPushSubscription } from "@/modules/notifications/subscriptions";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember, removeMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { logger, REDACT_PATHS } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { fakePush } from "../helpers/push";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await redis.quit();
});

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const device = (name: string) => ({ endpoint: endpoint(name), keys: KEYS });

// Monday 2026-11-30 in Riyadh; the workspace is open 09:00–17:00 on Mondays.
const OPEN = () => new Date("2026-11-30T10:00:00+03:00");
const CLOSED = () => new Date("2026-11-30T20:00:00+03:00");
const MONDAY_HOURS = { sun: [], mon: [{ open: "09:00", close: "17:00" }], tue: [], wed: [], thu: [], fri: [], sat: [] };

async function team() {
  const owner = await signUpVerified("owner@a.test", undefined, "المالكة");
  const { id: workspaceId } = await createWorkspace(owner.headers, { name: "عيادة النخبة" });
  const staff = await signUpVerified("staff@a.test", undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: "staff@a.test" });
  await acceptInvitation(staff.headers, invitationId);
  await prisma.user.update({ where: { id: staff.userId }, data: { locale: "en" } });
  await prisma.agentSettings.create({ data: { workspaceId, openingHours: MONDAY_HOURS } });
  await saveMyPushSubscription(owner.headers, device("owner-phone"));
  await saveMyPushSubscription(staff.headers, device("staff-phone"));
  const alert: Alert = { workspaceId, conversationId: "conv_123", contactName: "سارة", reason: "CUSTOMER_REQUEST" };
  clearMemoryOutbox(); // drop the sign-up and invitation emails
  return { owner: owner.headers, staff: staff.headers, staffUserId: staff.userId, workspaceId, alert };
}

describe("notify()", () => {
  test("owner gets email and push; staff gets push only by default", async () => {
    const t = await team();
    const push = fakePush();
    expect(await notify(t.alert, { push, now: OPEN })).toEqual({ push: 2, email: 1, failed: 0 });
    expect(push.calls.map((c) => c.endpoint).sort()).toEqual([endpoint("owner-phone"), endpoint("staff-phone")]);
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]);

    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "SILENT" });
    clearMemoryOutbox();
    await notify(t.alert, { push: fakePush(), now: OPEN });
    expect(getMemoryOutbox().map((m) => m.to).sort()).toEqual(["owner@a.test", "staff@a.test"]);
  });

  test("email text: workspace name, contact name, reason, link /open/<ws>/<conv>; no message text", async () => {
    const t = await team();
    await notify(t.alert, { push: fakePush(), now: OPEN });
    const [mail] = getMemoryOutbox();
    const link = `${env.BETTER_AUTH_URL}/open/${t.workspaceId}/conv_123`;
    expect(mail.subject).toContain("عيادة النخبة");
    expect(mail.subject).toContain("طلب التحدث مع موظف");
    expect(mail.text).toContain("سارة");
    expect(mail.text).toContain(link);
    expect(mail.html).toContain(link);
    expect(mail.text).toContain(`${env.BETTER_AUTH_URL}/settings/notifications`);
  });

  test("push payload: title, body, tag = conversationId, url; silent false and urgency high when open", async () => {
    const t = await team();
    const push = fakePush();
    await notify(t.alert, { push, now: OPEN });
    const owner = push.calls.find((c) => c.endpoint === endpoint("owner-phone"))!;
    expect(owner.payload).toEqual({
      title: "عيادة النخبة",
      body: expect.stringContaining("سارة"),
      url: `/open/${t.workspaceId}/conv_123`,
      tag: "conv_123",
      silent: false,
    });
    expect(owner.payload.body).toContain("طلب التحدث مع موظف");
    expect(owner.opts).toEqual({ urgency: "high", ttl: 3600 });
  });

  test("closed: SILENT member → silent true, urgency normal; VIBRATE member → silent false, vibrate [200,150,200]", async () => {
    const t = await team();
    await saveMyNotificationSettings(t.staff, { emailEnabled: false, outsideHours: "VIBRATE" });
    const push = fakePush();
    await notify(t.alert, { push, now: CLOSED });
    const owner = push.calls.find((c) => c.endpoint === endpoint("owner-phone"))!;
    const staff = push.calls.find((c) => c.endpoint === endpoint("staff-phone"))!;
    expect(owner.payload.silent).toBe(true);
    expect(owner.payload.vibrate).toBeUndefined();
    expect(owner.opts).toEqual({ urgency: "normal", ttl: 3600 });
    expect(staff.payload.silent).toBe(false);
    expect(staff.payload.vibrate).toEqual([200, 150, 200]);
    expect(staff.opts).toEqual({ urgency: "high", ttl: 3600 });
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]); // email unchanged outside hours
  });

  test("a holiday counts as closed even inside the weekly hours (Part 4c)", async () => {
    const t = await team();
    await prisma.closure.create({
      data: { workspaceId: t.workspaceId, name: "إجازة", startDate: new Date("2026-11-30"), endDate: new Date("2026-11-30") },
    });
    const push = fakePush();
    await notify(t.alert, { push, now: OPEN });
    expect(push.calls.find((c) => c.endpoint === endpoint("owner-phone"))!.payload.silent).toBe(true);
  });

  test("each recipient's own locale is used", async () => {
    const t = await team();
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "SILENT" });
    const push = fakePush();
    await notify(t.alert, { push, now: OPEN });
    const owner = push.calls.find((c) => c.endpoint === endpoint("owner-phone"))!;
    const staff = push.calls.find((c) => c.endpoint === endpoint("staff-phone"))!;
    expect(owner.payload.body).toContain("طلب التحدث مع موظف");
    expect(staff.payload.body).toContain("asked to talk to a person");
    const staffMail = getMemoryOutbox().find((m) => m.to === "staff@a.test")!;
    expect(staffMail.subject).toContain("asked to talk to a person");
    expect(staffMail.html).toContain('dir="ltr"');
  });

  test("410 deletes that subscription; 500 keeps it; success sets lastSuccessAt", async () => {
    const t = await team();
    const push = fakePush((ep) =>
      ep === endpoint("owner-phone") ? { ok: false, gone: true, status: 410 } : { ok: false, gone: false, status: 500 },
    );
    expect(await notify(t.alert, { push, now: OPEN })).toEqual({ push: 0, email: 1, failed: 2 });
    expect((await prisma.pushSubscription.findMany({ select: { endpoint: true } })).map((r) => r.endpoint)).toEqual([
      endpoint("staff-phone"),
    ]);

    await notify(t.alert, { push: fakePush(), now: OPEN });
    const row = await prisma.pushSubscription.findFirstOrThrow({ where: { endpoint: endpoint("staff-phone") } });
    expect(row.lastSuccessAt).toEqual(OPEN());
  });

  test("a member removed before notify() receives nothing", async () => {
    const t = await team();
    await saveMyNotificationSettings(t.staff, { emailEnabled: true, outsideHours: "SILENT" });
    const staffMember = await prisma.member.findFirstOrThrow({ where: { userId: t.staffUserId } });
    await removeMember(t.owner, staffMember.id);
    clearMemoryOutbox();

    const push = fakePush();
    await notify(t.alert, { push, now: OPEN });
    expect(push.calls.map((c) => c.endpoint)).toEqual([endpoint("owner-phone")]);
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]);
  });

  test("no push sender configured → email still sent", async () => {
    const t = await team();
    expect(await notify(t.alert, { push: null, now: OPEN })).toEqual({ push: 0, email: 1, failed: 0 });
    expect(getMemoryOutbox().map((m) => m.to)).toEqual(["owner@a.test"]);
  });

  test("one failing channel does not stop the others; notify never throws", async () => {
    const t = await team();
    const push = fakePush((ep) => {
      if (ep === endpoint("owner-phone")) throw new Error(`connect ECONNREFUSED ${ep}`);
      return { ok: true };
    });
    expect(await notify(t.alert, { push, now: OPEN })).toEqual({ push: 1, email: 1, failed: 1 });

    vi.spyOn(prisma.member, "findMany").mockRejectedValueOnce(new Error("database down"));
    await expect(notify(t.alert, { push: fakePush(), now: OPEN })).resolves.toEqual({ push: 0, email: 0, failed: 0 });
    // An unknown workspace sends nothing and does not throw either.
    await expect(notify({ ...t.alert, workspaceId: "no-such-workspace" }, { push: fakePush() })).resolves.toEqual({
      push: 0,
      email: 0,
      failed: 0,
    });
  });

  test("logs carry ids and counts only", async () => {
    const t = await team();
    const spies = (["info", "warn", "error"] as const).map((level) => vi.spyOn(logger, level));
    const push = fakePush((ep) => {
      if (ep === endpoint("owner-phone")) throw new Error(`failed for ${ep}`);
      return { ok: false, gone: false, status: 500 };
    });
    await notify(t.alert, { push, now: OPEN });

    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).toContain(t.workspaceId);
    expect(logged).toContain("conv_123");
    for (const secret of ["سارة", "عيادة النخبة", "owner@a.test", "staff@a.test", "fcm.googleapis.com", KEYS.auth, KEYS.p256dh]) {
      expect(logged).not.toContain(secret);
    }
    // The summary's counts must not use a key the logger censors (e.g. "email"), or they print as [REDACTED].
    const summary = spies[0].mock.calls.find((c) => c[1] === "alert sent")?.[0] as Record<string, unknown>;
    expect(Object.keys(summary).filter((k) => REDACT_PATHS.includes(k))).toEqual([]);
    expect(summary).toMatchObject({ push: 0, emailCount: 1, failed: 2 });
  });
});
