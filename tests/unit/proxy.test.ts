import { NextRequest } from "next/server";
import { describe, expect, test } from "vitest";
import { proxy, securityHeaders } from "@/proxy";

const SESSION_COOKIE = "better-auth.session_token=abc.def";

function request(path: string, cookie?: string): NextRequest {
  return new NextRequest(new URL(path, "http://localhost:3000"), {
    headers: cookie ? { cookie } : undefined,
  });
}

describe("securityHeaders", () => {
  test("always sets the baseline headers", () => {
    const h = securityHeaders(false);
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(h["X-Frame-Options"]).toBe("DENY");
  });

  test("adds HSTS only in production", () => {
    expect(securityHeaders(false)["Strict-Transport-Security"]).toBeUndefined();
    expect(securityHeaders(true)["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains");
  });
});

describe("proxy", () => {
  test("app pages without a session cookie redirect to sign-in and remember where to return", () => {
    const res = proxy(request("/settings/members?tab=invites"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe("/settings/members?tab=invites");
  });

  test("the home page without a cookie redirects too", () => {
    expect(proxy(request("/")).status).toBe(307);
  });

  test.each(["/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password", "/invite/abc123", "/api/auth/sign-in/email", "/chat/x", "/chat/clinic-al-noor"])(
    "public path %s is not redirected",
    (path) => {
      const res = proxy(request(path));
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    },
  );

  test("public chat pages are never cached; other pages keep the default", () => {
    expect(proxy(request("/chat/clinic")).headers.get("Cache-Control")).toBe("private, no-store");
    expect(proxy(request("/sign-in")).headers.get("Cache-Control")).toBeNull();
  });

  test("other API routes are not redirected (handlers answer 401 themselves)", () => {
    expect(proxy(request("/api/anything")).headers.get("location")).toBeNull();
  });

  test("a session cookie lets the request through with security headers", () => {
    const res = proxy(request("/", SESSION_COOKIE));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test("the production __Secure- cookie is recognised", () => {
    expect(proxy(request("/", `__Secure-${SESSION_COOKIE}`)).headers.get("location")).toBeNull();
  });

  test("a look-alike path is not treated as public", () => {
    expect(proxy(request("/sign-in-admin")).status).toBe(307);
    expect(proxy(request("/invitex")).status).toBe(307);
    expect(proxy(request("/chatx")).status).toBe(307);
    expect(proxy(request("/chat")).status).toBe(307);
  });

  test("a signed-in user visiting sign-in is not redirected (they may want to switch account)", () => {
    expect(proxy(request("/sign-in", SESSION_COOKIE)).headers.get("location")).toBeNull();
  });
});
