import { describe, expect, test } from "vitest";
import { isSameOrigin } from "@/shared/security/same-origin";

const APP = "http://localhost:3000";
const h = (origin?: string) => new Headers(origin === undefined ? {} : { origin });

describe("isSameOrigin", () => {
  test("the app's own origin is accepted", () => {
    expect(isSameOrigin(h("http://localhost:3000"), APP)).toBe(true);
    expect(isSameOrigin(h("https://app.example.com"), "https://app.example.com/some/path")).toBe(true);
  });

  test("a missing Origin is refused", () => {
    expect(isSameOrigin(h(), APP)).toBe(false);
    expect(isSameOrigin(h(""), APP)).toBe(false);
  });

  test("another origin, scheme or port is refused", () => {
    expect(isSameOrigin(h("https://evil.example"), APP)).toBe(false);
    expect(isSameOrigin(h("https://localhost:3000"), APP)).toBe(false);
    expect(isSameOrigin(h("http://localhost:3001"), APP)).toBe(false);
    expect(isSameOrigin(h("http://localhost:3000.evil.example"), APP)).toBe(false);
    expect(isSameOrigin(h("null"), APP)).toBe(false);
  });
});
