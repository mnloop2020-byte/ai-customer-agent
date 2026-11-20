import { describe, expect, test } from "vitest";
import { getClientIp } from "@/shared/security/client-ip";

describe("getClientIp", () => {
  test("ignores x-forwarded-for unless the proxy is trusted", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), false)).toBe("unknown");
  });

  test("uses the first forwarded hop when the proxy is trusted", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }), true)).toBe("1.2.3.4");
  });

  test("falls back to x-real-ip when trusted and no forwarded-for", () => {
    expect(getClientIp(new Headers({ "x-real-ip": "5.6.7.8" }), true)).toBe("5.6.7.8");
  });

  test("returns unknown when trusted but nothing is present or the value is empty", () => {
    expect(getClientIp(new Headers(), true)).toBe("unknown");
    expect(getClientIp(new Headers({ "x-forwarded-for": " , " }), true)).toBe("unknown");
  });
});
