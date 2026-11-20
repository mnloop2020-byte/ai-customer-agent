import { describe, expect, test } from "vitest";
import { parseEnv } from "@/shared/config/env";

const valid = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  EMAIL_TRANSPORT: "memory",
  SMTP_HOST: "localhost",
  SMTP_PORT: "1025",
  EMAIL_FROM: "Test <no-reply@localhost>",
};

describe("parseEnv", () => {
  test("rejects a short auth secret", () => {
    expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(/BETTER_AUTH_SECRET/);
  });

  test("applies defaults", () => {
    const e = parseEnv(valid);
    expect(e.TRUST_PROXY).toBe(false);
    expect(e.LOG_LEVEL).toBe("info");
    expect(e.SMTP_PORT).toBe(1025);
  });

  test("rejects unknown email transport", () => {
    expect(() => parseEnv({ ...valid, EMAIL_TRANSPORT: "carrier-pigeon" })).toThrow(/EMAIL_TRANSPORT/);
  });

  test("reads TRUST_PROXY=true as a boolean", () => {
    expect(parseEnv({ ...valid, TRUST_PROXY: "true" }).TRUST_PROXY).toBe(true);
  });

  test("names every missing required key", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL[\s\S]*REDIS_URL/);
  });

  test("treats empty optional Google keys as absent", () => {
    const e = parseEnv({ ...valid, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" });
    expect(e.GOOGLE_CLIENT_ID).toBeUndefined();
  });
});
