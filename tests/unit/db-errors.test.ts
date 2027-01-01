import { describe, expect, test } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { isDeadlock } from "@/shared/db/errors";

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "test", meta });
const adapterError = (originalCode: string) => Object.assign(new Error("failed"), { name: "DriverAdapterError", cause: { originalCode } });

// The three shapes seen from PostgreSQL's 40P01, depending on which call was waiting for the lock.
describe("isDeadlock", () => {
  test("a model query", () => expect(isDeadlock(known("P2034"))).toBe(true));
  test("the driver adapter's own error", () => expect(isDeadlock(adapterError("40P01"))).toBe(true));
  test("a raw query", () => expect(isDeadlock(known("P2010", { driverAdapterError: adapterError("40P01") }))).toBe(true));

  test("anything else is not", () => {
    for (const error of [known("P2002"), known("P2010"), known("P2010", { driverAdapterError: adapterError("42601") }), adapterError("23503"), new Error("x"), null, undefined, "x"]) {
      expect(isDeadlock(error)).toBe(false);
    }
  });
});
