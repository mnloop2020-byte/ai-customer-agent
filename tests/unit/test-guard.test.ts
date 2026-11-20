import { describe, expect, test } from "vitest";
import { assertSafeTestTargets } from "../setup/guard";

const SAFE = { databaseUrl: "postgresql://u:p@localhost:5432/ai_agent_test", redisUrl: "redis://localhost:6379/1" };

describe("assertSafeTestTargets (destructive test resets only touch test stores)", () => {
  test("accepts a *_test database and a non-zero Redis DB", () => {
    expect(() => assertSafeTestTargets(SAFE)).not.toThrow();
  });

  test.each([
    "postgresql://u:p@localhost:5432/ai_agent_dev",
    "postgresql://u:p@localhost:5432/ai_agent_db",
    "postgresql://u:p@localhost:5432/test_but_not_suffix",
  ])("refuses database %s", (databaseUrl) => {
    expect(() => assertSafeTestTargets({ ...SAFE, databaseUrl })).toThrow(/test database/i);
  });

  test.each(["redis://localhost:6379", "redis://localhost:6379/0"])("refuses Redis %s (DB 0)", (redisUrl) => {
    expect(() => assertSafeTestTargets({ ...SAFE, redisUrl })).toThrow(/redis/i);
  });
});
