import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Next.js 16 Proxy (formerly Middleware). Runs before every matched request.
 * It only does an optimistic check (is there a session cookie?) to redirect quickly;
 * real authentication and authorization happen on the server in src/modules/*.
 */

const PUBLIC_PAGES = ["/sign-in", "/sign-up", "/verify-email", "/forgot-password", "/reset-password"];
// The installable app's files (Part 4b): the browser fetches them without a session.
const PUBLIC_FILES = ["/sw.js", "/manifest.webmanifest"];
const PUBLIC_PREFIXES = ["/invite/", "/chat/", "/api/"]; // API handlers return 401 themselves; no HTML redirects for API calls

export function securityHeaders(production: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Frame-Options": "DENY",
  };
  if (production) headers["Strict-Transport-Security"] = "max-age=63072000; includeSubDomains";
  return headers;
}

function isPublic(pathname: string): boolean {
  return (
    PUBLIC_PAGES.includes(pathname) ||
    PUBLIC_FILES.includes(pathname) ||
    PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function withSecurityHeaders(response: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(securityHeaders(process.env.NODE_ENV === "production"))) {
    response.headers.set(name, value);
  }
  return response;
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;

  if (!isPublic(pathname) && !getSessionCookie(request)) {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", `${pathname}${search}`);
    return withSecurityHeaders(NextResponse.redirect(signIn));
  }

  const response = withSecurityHeaders(NextResponse.next());
  // The public chat page shows one visitor's messages: no browser, proxy or CDN may keep a copy.
  if (pathname.startsWith("/chat/")) response.headers.set("Cache-Control", "private, no-store");
  // The service worker: always revalidated, so a fix reaches every device; it may control the whole app.
  if (pathname === "/sw.js") {
    response.headers.set("Cache-Control", "no-cache");
    response.headers.set("Service-Worker-Allowed", "/");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
