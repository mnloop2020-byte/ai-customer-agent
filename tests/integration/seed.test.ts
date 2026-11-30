import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { DEMO_CUSTOMERS, SEED_ACCOUNTS, SEED_PASSWORD, seedDevelopment } from "@/modules/dev/seed";
import { listAppointmentRequests } from "@/modules/crm/appointments";
import { listContacts } from "@/modules/crm/contacts";
import { getWorkspaceContext } from "@/modules/workspaces/context";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signIn } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("seedDevelopment", () => {
  test("creates a clinic and a real-estate office, each with a verified owner and staff", async () => {
    await seedDevelopment();
    expect(await prisma.organization.count()).toBe(2);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.user.count({ where: { emailVerified: false } })).toBe(0);

    const ownerHeaders = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect(await getWorkspaceContext(ownerHeaders)).toMatchObject({ role: "owner" });
    const staffHeaders = await signIn(SEED_ACCOUNTS.realEstateStaff, SEED_PASSWORD);
    expect(await getWorkspaceContext(staffHeaders)).toMatchObject({ role: "staff" });
  });

  test("is idempotent: running it twice changes nothing", async () => {
    await seedDevelopment();
    await seedDevelopment();
    expect(await prisma.organization.count()).toBe(2);
    expect(await prisma.user.count()).toBe(4);
    expect(await prisma.member.count()).toBe(4);
    expect(await prisma.contact.count()).toBe(DEMO_CUSTOMERS);
    expect(await prisma.lead.count()).toBe(DEMO_CUSTOMERS);
    expect(await prisma.appointmentRequest.count()).toBe(1);
  });

  test("adds demo customers to both workspaces: open, won and lost interests, facts, a note, a step due today", async () => {
    await seedDevelopment();
    for (const owner of [SEED_ACCOUNTS.clinicOwner, SEED_ACCOUNTS.realEstateOwner]) {
      const headers = await signIn(owner, SEED_PASSWORD);
      const list = await listContacts(headers, {});
      expect(list.counts.CONVERTED).toBeGreaterThanOrEqual(1);
      expect(list.counts.LOST).toBeGreaterThanOrEqual(1);
      expect(list.counts.NEW + list.counts.QUALIFIED).toBeGreaterThanOrEqual(1);
      expect(list.dueTodayCount).toBeGreaterThanOrEqual(1);
      const withFacts = await prisma.lead.count({ where: { contact: { id: { in: list.items.map((i) => i.id) } }, NOT: { details: { equals: {} } } } });
      expect(withFacts).toBeGreaterThanOrEqual(1);
    }
    const clinic = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    expect((await listAppointmentRequests(clinic)).pending).toHaveLength(1);
    expect(await prisma.contactNote.count()).toBeGreaterThanOrEqual(2);
  });

  test("customers go to the seeded workspace, not whichever one the owner has active", async () => {
    await seedDevelopment();
    const owner = await signIn(SEED_ACCOUNTS.clinicOwner, SEED_PASSWORD);
    const { id: personalId } = await createWorkspace(owner, { name: "Personal" }); // now active and newest

    await seedDevelopment();
    expect(await prisma.contact.count({ where: { workspaceId: personalId } })).toBe(0);
    expect(await prisma.contact.count()).toBe(DEMO_CUSTOMERS);
  });

  test("refuses to run in production", async () => {
    await expect(seedDevelopment({ nodeEnv: "production" })).rejects.toThrow(/production/i);
    expect(await prisma.user.count()).toBe(0);
  });
});
