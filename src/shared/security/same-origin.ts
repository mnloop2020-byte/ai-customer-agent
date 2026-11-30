import { env } from "@/shared/config/env";

/**
 * True when the request's Origin header is exactly the app's origin (scheme, host and port).
 * Public POST endpoints have no session to protect them from cross-site requests, so they require it.
 * A missing Origin is refused: browsers send it on every cross-origin and same-origin POST.
 */
export function isSameOrigin(headers: Headers, appUrl: string = env.BETTER_AUTH_URL): boolean {
  const origin = headers.get("origin");
  if (!origin) return false;
  return origin === new URL(appUrl).origin;
}
