import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { auth } from "@/modules/identity/auth";
import { prisma } from "@/shared/db/client";
import { clearMemoryOutbox, getMemoryOutbox } from "@/shared/email/send";
import { redis } from "@/shared/redis/client";
import { resetDatabase } from "../setup/db";
import { authPathOf, callAuth, extractLink, lastEmailTo, signIn, signUpVerified, TEST_PASSWORD } from "../helpers/auth";

beforeEach(async () => {
  await resetDatabase();
  await redis.flushdb(); // test Redis DB only (REDIS_URL .../1)
  clearMemoryOutbox();
});

afterAll(async () => {
  await redis.quit();
});

describe("email and password sign-up", () => {
  test("sign-up sends a verification email and blocks sign-in until verified", async () => {
    await auth.api.signUpEmail({ body: { email: "sara@clinic.com", password: TEST_PASSWORD, name: "Sara" } });
    const email = lastEmailTo("sara@clinic.com");
    expect(email.subject.length).toBeGreaterThan(0);
    expect(extractLink(email)).toContain("/verify-email?token=");
    await expect(
      auth.api.signInEmail({ body: { email: "sara@clinic.com", password: TEST_PASSWORD } }),
    ).rejects.toThrow();
  });

  test("verified user can sign in and gets a session cookie", async () => {
    const { headers } = await signUpVerified("a@x.com");
    expect(headers.get("cookie")).toContain("session_token");
    const session = await auth.api.getSession({ headers });
    expect(session?.user.email).toBe("a@x.com");
    expect(session?.user.emailVerified).toBe(true);
  });

  test("verification email uses the user's language (Arabic by default)", async () => {
    await auth.api.signUpEmail({ body: { email: "b@x.com", password: TEST_PASSWORD, name: "B" } });
    expect(lastEmailTo("b@x.com").subject).toBe("أكّد بريدك الإلكتروني");
  });

  test("passwords shorter than 10 characters are rejected", async () => {
    await expect(
      auth.api.signUpEmail({ body: { email: "c@x.com", password: "short1234", name: "C" } }),
    ).rejects.toThrow();
    expect(await prisma.user.count()).toBe(0);
  });

  test("email letter case does not create a second account", async () => {
    await signUpVerified("Sara@Clinic.com");
    expect((await prisma.user.findFirstOrThrow()).email).toBe("sara@clinic.com");
    // Better Auth answers a duplicate sign-up like a normal one (no "already registered" error),
    // so attackers cannot discover which emails have accounts. What matters: nothing new is created.
    await auth.api
      .signUpEmail({ body: { email: "sara@clinic.com", password: "other-password-9", name: "Dup" } })
      .catch(() => undefined);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.account.count()).toBe(1);
    await expect(signIn("sara@clinic.com", "other-password-9")).rejects.toThrow(); // password not replaced
    await expect(signIn("SARA@CLINIC.COM")).resolves.toBeInstanceOf(Headers);
  });

  test("reusing a verification link does not create extra users or accounts", async () => {
    await auth.api.signUpEmail({ body: { email: "d@x.com", password: TEST_PASSWORD, name: "D" } });
    const link = authPathOf(extractLink(lastEmailTo("d@x.com")));
    expect((await callAuth(link)).status).toBeLessThan(400);
    await callAuth(link);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.account.count()).toBe(1);
  });
});

describe("password reset", () => {
  test("reset link works once and the old password stops working", async () => {
    await signUpVerified("e@x.com");
    clearMemoryOutbox();
    await auth.api.requestPasswordReset({ body: { email: "e@x.com", redirectTo: "/reset-password" } });
    const link = extractLink(lastEmailTo("e@x.com"));
    const token = new URL(link).pathname.split("/").pop()!;

    await auth.api.resetPassword({ body: { token, newPassword: "brand-new-pass-2" } });
    await expect(signIn("e@x.com", "brand-new-pass-2")).resolves.toBeInstanceOf(Headers);
    await expect(signIn("e@x.com", TEST_PASSWORD)).rejects.toThrow();

    await expect(auth.api.resetPassword({ body: { token, newPassword: "attacker-pass-3" } })).rejects.toThrow();
    await expect(signIn("e@x.com", "brand-new-pass-2")).resolves.toBeInstanceOf(Headers);
  });

  test("requesting a reset for an unknown email reveals nothing and sends nothing", async () => {
    await expect(
      auth.api.requestPasswordReset({ body: { email: "nobody@x.com", redirectTo: "/reset-password" } }),
    ).resolves.toBeTruthy();
    expect(getMemoryOutbox()).toHaveLength(0);
  });
});

describe("rate limiting", () => {
  test("sign-in is limited to 5 attempts per minute", async () => {
    await signUpVerified("f@x.com");
    const attempt = () =>
      callAuth("/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "f@x.com", password: "wrong-password-0" }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});
