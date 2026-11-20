import { describe, expect, test } from "vitest";
import { AppError, toHttpResponse } from "@/shared/errors/app-error";

describe("toHttpResponse", () => {
  test.each([
    ["UNAUTHENTICATED", 401],
    ["NOT_FOUND", 404],
    ["FORBIDDEN", 403],
    ["VALIDATION", 422],
    ["RATE_LIMITED", 429],
    ["CONFLICT", 409],
  ] as const)("%s maps to %i with the code in the body", async (code, status) => {
    const res = toHttpResponse(new AppError(code));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: code });
  });

  test("unknown errors become a generic 500 without internal details", async () => {
    const res = toHttpResponse(new Error("connection string postgres://secret@db"));
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).not.toContain("secret");
    expect(body).toContain("INTERNAL");
  });
});
