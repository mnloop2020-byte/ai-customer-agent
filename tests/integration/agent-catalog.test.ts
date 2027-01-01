import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import {
  archiveKnowledgeItem,
  catalogCurrency,
  createKnowledgeItem,
  listKnowledgeItems,
  updateKnowledgeItem,
} from "@/modules/agent/knowledge";
import { getAgentSettings, saveAgentProfile, setAgentEnabled } from "@/modules/agent/settings";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { acceptInvitation, inviteMember } from "@/modules/workspaces/members";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";
import { expectNoPii } from "../helpers/crm";

const originalKey = env.OPENROUTER_API_KEY;

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
  env.OPENROUTER_API_KEY = "test-key";
});

afterEach(() => {
  env.OPENROUTER_API_KEY = originalKey;
});

afterAll(async () => {
  await redis.quit();
});

async function clinic(prefix = "a") {
  const owner = await signUpVerified(`owner@${prefix}.test`, undefined, "المالكة");
  await createWorkspace(owner.headers, { name: `عيادة ${prefix}`, template: "CLINIC" });
  const ctx = await requireWorkspaceContext(owner.headers);
  const staff = await signUpVerified(`staff@${prefix}.test`, undefined, "أحمد");
  const { invitationId } = await inviteMember(owner.headers, { email: `staff@${prefix}.test` });
  await acceptInvitation(staff.headers, invitationId);
  return { owner: owner.headers, staff: staff.headers, workspaceId: ctx.workspaceId };
}

const code = (promise: Promise<unknown>) =>
  promise.then(
    () => "OK",
    (error: unknown) => (error instanceof AppError ? error.code : String(error)),
  );

const HOURS = { ...EMPTY_HOURS, mon: [{ open: "09:00", close: "21:00" }] };

describe("agent settings", () => {
  test("defaults: agent off, empty profile, no row created by reading", async () => {
    const c = await clinic();
    expect(await getAgentSettings(c.staff)).toEqual({
      enabled: false,
      businessDescription: "",
      openingHours: EMPTY_HOURS,
      alwaysOpen: false,
      scheduled: false,
      configured: true,
      activeItemCount: 0,
    });
    expect(await prisma.agentSettings.count()).toBe(0);
  });

  test("staff can save the profile; it reads back cleaned", async () => {
    const c = await clinic();
    await saveAgentProfile(c.staff, { businessDescription: "  عيادة أسنان في الرياض‮ ", openingHours: HOURS, alwaysOpen: false });
    const settings = await getAgentSettings(c.owner);
    expect(settings.businessDescription).toBe("عيادة أسنان في الرياض");
    expect(settings.openingHours).toEqual(HOURS);
  });

  test("an invalid profile → VALIDATION and nothing saved", async () => {
    const c = await clinic();
    const overnight = { ...EMPTY_HOURS, fri: [{ open: "16:00", close: "02:00" }] };
    expect(await code(saveAgentProfile(c.owner, { businessDescription: "x", openingHours: overnight, alwaysOpen: false }))).toBe("VALIDATION");
    expect(await code(saveAgentProfile(c.owner, { businessDescription: "x".repeat(1001), openingHours: HOURS, alwaysOpen: false }))).toBe("VALIDATION");
    expect(await prisma.agentSettings.count()).toBe(0);
  });

  test("only the owner can enable; one audit row per real change", async () => {
    const c = await clinic();
    await saveAgentProfile(c.owner, { businessDescription: "", openingHours: HOURS, alwaysOpen: false });
    expect(await code(setAgentEnabled(c.staff, true))).toBe("FORBIDDEN");
    expect((await getAgentSettings(c.owner)).enabled).toBe(false);

    await setAgentEnabled(c.owner, true);
    await setAgentEnabled(c.owner, true); // no-op
    expect((await getAgentSettings(c.staff)).enabled).toBe(true);
    await setAgentEnabled(c.owner, false);

    const actions = await prisma.auditLog.findMany({
      where: { workspaceId: c.workspaceId, action: { startsWith: "agent." } },
      orderBy: { createdAt: "asc" },
      select: { action: true },
    });
    expect(actions.map((a) => a.action)).toEqual(["agent.profile_updated", "agent.enabled", "agent.disabled"]);
  });

  test("enabling without OPENROUTER_API_KEY → VALIDATION; settings say not configured", async () => {
    const c = await clinic();
    env.OPENROUTER_API_KEY = undefined;
    expect((await getAgentSettings(c.owner)).configured).toBe(false);
    expect(await code(setAgentEnabled(c.owner, true))).toBe("VALIDATION");
    await setAgentEnabled(c.owner, false); // turning off is always allowed
  });
});

describe("opening hours are required to turn the agent on (Part 4c)", () => {
  test("enabling with no hours and not always open → VALIDATION, no audit row", async () => {
    const c = await clinic();
    expect(await code(setAgentEnabled(c.owner, true))).toBe("VALIDATION");
    await saveAgentProfile(c.owner, { businessDescription: "", openingHours: EMPTY_HOURS, alwaysOpen: false });
    expect(await code(setAgentEnabled(c.owner, true))).toBe("VALIDATION");
    expect((await getAgentSettings(c.owner)).enabled).toBe(false);
    expect(await prisma.auditLog.count({ where: { workspaceId: c.workspaceId, action: "agent.enabled" } })).toBe(0);
  });

  test("always open is a schedule: enabling is allowed; the value round-trips", async () => {
    const c = await clinic();
    expect((await getAgentSettings(c.owner)).alwaysOpen).toBe(false);
    await saveAgentProfile(c.staff, { businessDescription: "", openingHours: EMPTY_HOURS, alwaysOpen: true });
    expect((await getAgentSettings(c.owner)).alwaysOpen).toBe(true);
    await setAgentEnabled(c.owner, true);
    expect((await getAgentSettings(c.owner)).enabled).toBe(true);
  });

  test("while the agent is on, saving an empty schedule → VALIDATION and nothing saved", async () => {
    const c = await clinic();
    await saveAgentProfile(c.owner, { businessDescription: "قبل", openingHours: HOURS, alwaysOpen: false });
    await setAgentEnabled(c.owner, true);
    expect(
      await code(saveAgentProfile(c.owner, { businessDescription: "بعد", openingHours: EMPTY_HOURS, alwaysOpen: false })),
    ).toBe("VALIDATION");
    const settings = await getAgentSettings(c.owner);
    expect([settings.businessDescription, settings.openingHours]).toEqual(["قبل", HOURS]);

    // Turned off, an empty schedule may be saved (the owner is still setting things up).
    await setAgentEnabled(c.owner, false);
    await saveAgentProfile(c.owner, { businessDescription: "بعد", openingHours: EMPTY_HOURS, alwaysOpen: false });
    expect((await getAgentSettings(c.owner)).openingHours).toEqual(EMPTY_HOURS);
  });
});

describe("knowledge items", () => {
  test("price on a FAQ → VALIDATION; SERVICE price 800.00 reads back as '800'", async () => {
    const c = await clinic();
    expect(
      await code(createKnowledgeItem(c.staff, { kind: "FAQ", title: "س", body: "ج", price: { amount: "10" } })),
    ).toBe("VALIDATION");

    const item = await createKnowledgeItem(c.staff, { kind: "SERVICE", title: "تبييض", price: { amount: "800.00", from: true } });
    expect(item).toMatchObject({
      kind: "SERVICE",
      title: "تبييض",
      body: null,
      price: { amount: "800", currency: "SAR", from: true },
      status: "ACTIVE",
    });
    const half = await createKnowledgeItem(c.staff, { kind: "SERVICE", title: "فحص", price: { amount: "99.50" } });
    expect(half.price?.amount).toBe("99.5");
  });

  test("a new price without a currency uses the currency of the business's country", async () => {
    const c = await clinic();
    expect(await catalogCurrency(c.staff)).toBe("SAR");
    await prisma.organization.update({ where: { id: c.workspaceId }, data: { country: "TR" } });
    expect(await catalogCurrency(c.staff)).toBe("TRY");
    const lira = await createKnowledgeItem(c.owner, { kind: "SERVICE", title: "تنظيف", price: { amount: "800" } });
    expect(lira.price).toMatchObject({ amount: "800", currency: "TRY" });
    const dollars = await createKnowledgeItem(c.owner, { kind: "SERVICE", title: "زراعة", price: { amount: "500", currency: "USD" } });
    expect(dollars.price?.currency).toBe("USD");
  });

  test("editing a price without a currency keeps the item's own currency; a first price gets the country's", async () => {
    const c = await clinic();
    const riyal = await createKnowledgeItem(c.owner, { kind: "SERVICE", title: "تبييض", price: { amount: "800" } });
    const unpriced = await createKnowledgeItem(c.owner, { kind: "SERVICE", title: "استشارة" });
    await prisma.organization.update({ where: { id: c.workspaceId }, data: { country: "TR" } });
    const edited = await updateKnowledgeItem(c.owner, riyal.id, { kind: "SERVICE", title: "تبييض", price: { amount: "900" } });
    expect(edited.price).toMatchObject({ amount: "900", currency: "SAR" });
    const priced = await updateKnowledgeItem(c.owner, unpriced.id, { kind: "SERVICE", title: "استشارة", price: { amount: "50" } });
    expect(priced.price).toMatchObject({ amount: "50", currency: "TRY" });
  });

  test("invalid input → VALIDATION", async () => {
    const c = await clinic();
    const bad: unknown[] = [
      { kind: "FAQ", title: "سؤال بلا جواب" }, // body required except for SERVICE
      { kind: "POLICY", title: "", body: "x" },
      { kind: "BRANCH", title: "x".repeat(201), body: "x" },
      { kind: "FAQ", title: "x", body: "x".repeat(1001) },
      { kind: "SERVICE", title: "x", price: { amount: "-5" } },
      { kind: "SERVICE", title: "x", price: { amount: "1.234" } },
      { kind: "SERVICE", title: "x", price: { amount: 800 } },
      { kind: "OTHER", title: "x", body: "x" },
    ];
    for (const input of bad) {
      expect(await code(createKnowledgeItem(c.owner, input as never))).toBe("VALIDATION");
    }
    expect(await prisma.knowledgeItem.count()).toBe(0);
  });

  test("update keeps the kind; archived items are not listed or counted", async () => {
    const c = await clinic();
    const item = await createKnowledgeItem(c.owner, { kind: "POLICY", title: "الإلغاء", body: "قبل 24 ساعة" });
    const updated = await updateKnowledgeItem(c.staff, item.id, { kind: "POLICY", title: "سياسة الإلغاء", body: "قبل 12 ساعة" });
    expect(updated).toMatchObject({ id: item.id, title: "سياسة الإلغاء", body: "قبل 12 ساعة" });
    expect(await code(updateKnowledgeItem(c.staff, item.id, { kind: "FAQ", title: "x", body: "y" }))).toBe("VALIDATION");

    const faq = await createKnowledgeItem(c.owner, { kind: "FAQ", title: "مواقف؟", body: "نعم" });
    expect((await listKnowledgeItems(c.owner, { kind: "FAQ" })).map((i) => i.id)).toEqual([faq.id]);
    await archiveKnowledgeItem(c.staff, item.id);
    expect((await listKnowledgeItems(c.owner)).map((i) => i.id)).toEqual([faq.id]);
    expect((await getAgentSettings(c.owner)).activeItemCount).toBe(1);
    expect(await code(updateKnowledgeItem(c.owner, item.id, { kind: "POLICY", title: "x", body: "y" }))).toBe("NOT_FOUND");
  });

  test("the 301st active item → CONFLICT, also when two creates race at 300", async () => {
    const c = await clinic();
    await prisma.knowledgeItem.createMany({
      data: Array.from({ length: 299 }, (_, i) => ({ workspaceId: c.workspaceId, kind: "FAQ" as const, title: `س${i}`, body: "ج" })),
    });
    const results = await Promise.all([
      code(createKnowledgeItem(c.owner, { kind: "FAQ", title: "أ", body: "ج" })),
      code(createKnowledgeItem(c.staff, { kind: "FAQ", title: "ب", body: "ج" })),
    ]);
    expect(results.sort()).toEqual(["CONFLICT", "OK"]);
    expect(await prisma.knowledgeItem.count({ where: { status: "ACTIVE" } })).toBe(300);
  });

  test("another workspace's item id → NOT_FOUND for update and archive", async () => {
    const a = await clinic("a");
    const b = await clinic("b");
    const item = await createKnowledgeItem(a.owner, { kind: "FAQ", title: "س", body: "ج" });
    expect(await code(updateKnowledgeItem(b.owner, item.id, { kind: "FAQ", title: "x", body: "y" }))).toBe("NOT_FOUND");
    expect(await code(archiveKnowledgeItem(b.staff, item.id))).toBe("NOT_FOUND");
    expect(await listKnowledgeItems(b.owner)).toEqual([]);
    expect((await prisma.knowledgeItem.findUniqueOrThrow({ where: { id: item.id } })).title).toBe("س");
  });

  test("audit entries carry no titles or bodies", async () => {
    const c = await clinic();
    const item = await createKnowledgeItem(c.owner, { kind: "FAQ", title: "عنوان سري", body: "جواب سري 0551234567" });
    await updateKnowledgeItem(c.owner, item.id, { kind: "FAQ", title: "عنوان سري ٢", body: "جواب سري" });
    await archiveKnowledgeItem(c.owner, item.id);
    await saveAgentProfile(c.owner, { businessDescription: "وصف سري", openingHours: HOURS, alwaysOpen: false });
    const rows = await prisma.auditLog.findMany({ where: { workspaceId: c.workspaceId } });
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(["knowledge.created", "knowledge.updated", "knowledge.archived", "agent.profile_updated"]),
    );
    expectNoPii(rows.map((r) => ({ data: r.metadata })), ["عنوان سري", "جواب سري", "وصف سري"]);
  });
});
