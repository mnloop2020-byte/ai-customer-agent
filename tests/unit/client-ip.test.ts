import { describe, expect, test } from "vitest";
import { getClientIp, proxyTrustWarning } from "@/shared/security/client-ip";

describe("getClientIp", () => {
  test("ignores x-forwarded-for unless the proxy is trusted", () => {
    expect(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4" }), false)).toBe("unknown");
  });

  test("uses the hop appended by our trusted proxy (the last one), not values the client sent", () => {
    // The client sent "6.6.6.6" itself; the platform proxy appended the real address at the end.
    expect(getClientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }), true)).toBe("203.0.113.9");
    expect(getClientIp(new Headers({ "x-forwarded-for": "203.0.113.9" }), true)).toBe("203.0.113.9");
  });

  test("falls back to x-real-ip when trusted and no forwarded-for", () => {
    expect(getClientIp(new Headers({ "x-real-ip": "5.6.7.8" }), true)).toBe("5.6.7.8");
  });

  test("returns unknown when trusted but nothing is present or the value is empty", () => {
    expect(getClientIp(new Headers(), true)).toBe("unknown");
    expect(getClientIp(new Headers({ "x-forwarded-for": " , " }), true)).toBe("unknown");
  });
});

describe("proxyTrustWarning", () => {
  test("warns in production when forwarding headers are not trusted (everyone would share one bucket)", () => {
    expect(proxyTrustWarning({ NODE_ENV: "production", TRUST_PROXY: false })).toMatch(/TRUST_PROXY/);
  });

  test("is silent when trusted, or outside production", () => {
    expect(proxyTrustWarning({ NODE_ENV: "production", TRUST_PROXY: true })).toBeNull();
    expect(proxyTrustWarning({ NODE_ENV: "development", TRUST_PROXY: false })).toBeNull();
    expect(proxyTrustWarning({ NODE_ENV: "test", TRUST_PROXY: false })).toBeNull();
  });
});
