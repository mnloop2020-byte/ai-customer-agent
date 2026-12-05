import { AppError } from "@/shared/errors/app-error";

// SSRF guard for Web Push (spec §5.4): our server sends requests to subscription endpoints, so an endpoint is
// accepted only when it is https on the default port, has no userinfo, and belongs to a known browser push
// service. Hosts (checked 2026-12-05): Chrome/Edge-on-Android FCM, Firefox autopush, Safari/Apple, Edge on
// Windows (WNS). A new browser push service means adding its host here.

const MAX_ENDPOINT_LENGTH = 1024;

const EXACT_HOSTS = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com"]);
const HOST_SUFFIXES = [".push.apple.com", ".notify.windows.com"];

function knownHost(hostname: string): boolean {
  return EXACT_HOSTS.has(hostname) || HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/** Returns the parsed endpoint, or throws VALIDATION. Never echoes the endpoint (it is a secret). */
export function validatePushEndpoint(endpoint: string): URL {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) {
    throw new AppError("VALIDATION");
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new AppError("VALIDATION");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !knownHost(url.hostname)) {
    throw new AppError("VALIDATION");
  }
  return url;
}
