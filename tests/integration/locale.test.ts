import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { auth } from "@/modules/identity/auth";
import { saveUserLocale } from "@/modules/identity/locale";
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

describe("saveUserLocale", () => {
  test("stores the preference on the signed-in user and the session reflects it", async () => {
    const { userId, headers } = await signUpVerified("lang@x.com");
    expect(await saveUserLocale(headers, "en")).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).locale).toBe("en");
    const session = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
    expect((session?.user as { locale?: string }).locale).toBe("en");
  });

  test("returns false (and stores nothing) when nobody is signed in", async () => {
    expect(await saveUserLocale(new Headers(), "en")).toBe(false);
  });

  test("Better Auth's public update-user endpoint also refuses unsupported languages", async () => {
    const { userId, headers } = await signUpVerified("direct@x.com");
    await expect(auth.api.updateUser({ headers, body: { locale: "xx" } as never })).rejects.toThrow();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).locale).toBe("ar");
  });

  test("rejects unsupported languages", async () => {
    const { headers } = await signUpVerified("bad@x.com");
    await expect(saveUserLocale(headers, "tr")).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "VALIDATION",
    );
  });
});
