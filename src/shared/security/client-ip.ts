import { env, type Env } from "@/shared/config/env";

/**
 * The client's IP for rate limiting.
 * Forwarding headers are client-controlled unless a trusted proxy (the hosting platform) writes them,
 * so they are only read when TRUST_PROXY is enabled. The proxy APPENDS the address it saw, so the
 * last X-Forwarded-For entry is the trustworthy one; earlier entries may be invented by the client.
 * Without TRUST_PROXY every request shares the "unknown" bucket (strict, never spoofable).
 */
export function getClientIp(headers: Headers, trustProxy: boolean = env.TRUST_PROXY): string {
  if (!trustProxy) return "unknown";

  const hops = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  const lastHop = hops.at(-1);
  if (lastHop) return lastHop;

  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;

  return "unknown";
}

/**
 * In production without TRUST_PROXY, every visitor shares one rate-limit bucket, so a few failed
 * sign-ins from anyone would lock sign-in for everyone. Returned as a message to log loudly at startup.
 */
export function proxyTrustWarning(config: Pick<Env, "NODE_ENV" | "TRUST_PROXY">): string | null {
  if (config.NODE_ENV !== "production" || config.TRUST_PROXY) return null;
  return "TRUST_PROXY is false in production: all visitors share one rate-limit bucket. Set TRUST_PROXY=true behind the hosting proxy.";
}
