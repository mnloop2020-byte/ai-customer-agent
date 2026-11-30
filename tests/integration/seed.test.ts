import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { SEED_ACCOUNTS, SEED_PASSWORD, seedDevelopment } from "@/modules/dev/seed";
import { getWorkspaceContext } from "@/modules/workspaces/context";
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
  });

  test("refuses to run in production", async () => {
    await expect(seedDevelopment({ nodeEnv: "production" })).rejects.toThrow(/production/i);
    expect(await prisma.user.count()).toBe(0);
  });
});
