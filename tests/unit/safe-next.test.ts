import { describe, expect, test } from "vitest";
import { safeNextPath } from "@/shared/security/safe-next";

describe("safeNextPath (open-redirect guard)", () => {
  test.each([
    ["/settings/members", "/settings/members"],
    ["/invite/abc?x=1#y", "/invite/abc?x=1#y"],
    ["/", "/"],
  ])("keeps internal path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  test.each([
    "https://evil.example/login",
    "//evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "javascript:alert(1)",
    "evil.example",
    " /settings",
    "/%2F%2Fevil.example",
    "",
  ])("rejects %s and falls back to /", (input) => {
    expect(safeNextPath(input)).toBe("/");
  });

  test("handles missing and array values", () => {
    expect(safeNextPath(undefined)).toBe("/");
    expect(safeNextPath(null)).toBe("/");
    expect(safeNextPath(["/a", "/b"])).toBe("/a");
  });

  test("uses the given fallback", () => {
    expect(safeNextPath("https://evil.example", "/onboarding/workspace")).toBe("/onboarding/workspace");
  });
});
