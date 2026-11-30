import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { redis } from "@/shared/redis/client";
import { checkRateLimit } from "@/shared/security/rate-limit";

beforeEach(async () => {
  const keys = await redis.keys("rl:*");
  if (keys.length) await redis.del(...keys);
});

afterAll(async () => {
  await redis.quit();
});

describe("checkRateLimit", () => {
  test("allows up to the limit then blocks", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await checkRateLimit("login:1.2.3.4", { limit: 3, windowSec: 60 });
      expect(r.allowed).toBe(true);
      expect(r.remaining).toBe(2 - i);
    }
    const blocked = await checkRateLimit("login:1.2.3.4", { limit: 3, windowSec: 60 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(60);
  });

  test("keys are independent", async () => {
    for (let i = 0; i < 2; i++) await checkRateLimit("a", { limit: 2, windowSec: 60 });
    expect((await checkRateLimit("a", { limit: 2, windowSec: 60 })).allowed).toBe(false);
    expect((await checkRateLimit("b", { limit: 2, windowSec: 60 })).allowed).toBe(true);
  });

  test("the window resets after it expires", async () => {
    await checkRateLimit("short", { limit: 1, windowSec: 1 });
    expect((await checkRateLimit("short", { limit: 1, windowSec: 1 })).allowed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await checkRateLimit("short", { limit: 1, windowSec: 1 })).allowed).toBe(true);
  });

  test("blocked attempts do not extend the window", async () => {
    await checkRateLimit("ext", { limit: 1, windowSec: 2 });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const blocked = await checkRateLimit("ext", { limit: 1, windowSec: 2 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeLessThanOrEqual(1);
  });
});
