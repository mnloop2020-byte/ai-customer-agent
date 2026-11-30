import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { workspaceInstant } from "@/modules/crm/workspace-template";
import { createWorkspace } from "@/modules/workspaces/create-workspace";
import { clearMemoryOutbox } from "@/shared/email/send";
import { AppError } from "@/shared/errors/app-error";
import { redis } from "@/shared/redis/client";
import { resetDatabase, resetRedis } from "../setup/db";
import { signUpVerified } from "../helpers/auth";

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

beforeEach(async () => {
  await resetDatabase();
  await resetRedis();
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("workspaceInstant: a typed date and time is read in the active workspace's time zone", () => {
  test("Riyadh clinic: 17:00 typed → 14:00 UTC stored", async () => {
    const { headers } = await signUpVerified("o@x.com");
    await createWorkspace(headers, { name: "Clinic", timezone: "Asia/Riyadh" });
    expect((await workspaceInstant(headers, "2026-11-29T17:00")).toISOString()).toBe("2026-11-29T14:00:00.000Z");
  });

  test("Dubai workspace: the same typed 17:00 → 13:00 UTC", async () => {
    const { headers } = await signUpVerified("o@x.com");
    await createWorkspace(headers, { name: "Dubai office", timezone: "Asia/Dubai" });
    expect((await workspaceInstant(headers, "2026-11-29T17:00")).toISOString()).toBe("2026-11-29T13:00:00.000Z");
  });

  test("a malformed or impossible value → VALIDATION", async () => {
    const { headers } = await signUpVerified("o@x.com");
    await createWorkspace(headers, { name: "Clinic" });
    await expectAppError(workspaceInstant(headers, "nope"), "VALIDATION");
    await expectAppError(workspaceInstant(headers, "2026-02-30T10:00"), "VALIDATION");
  });

  test("no workspace session → refused", async () => {
    await expectAppError(workspaceInstant(new Headers(), "2026-11-29T17:00"), "UNAUTHENTICATED");
  });
});
