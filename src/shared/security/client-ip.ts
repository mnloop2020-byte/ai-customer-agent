import { env } from "@/shared/config/env";

/**
 * The client's IP for rate limiting.
 * Forwarding headers are client-controlled unless a trusted proxy (the hosting platform)
 * overwrites them, so they are only read when TRUST_PROXY is enabled. Otherwise every
 * request shares the "unknown" bucket, which is safe (stricter), never spoofable.
 */
export function getClientIp(headers: Headers, trustProxy: boolean = env.TRUST_PROXY): string {
  if (!trustProxy) return "unknown";

  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}
