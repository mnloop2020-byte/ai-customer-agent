/**
 * Returns `value` only if it is a same-site path ("/something"), otherwise `fallback`.
 * Guards every "return to where you were" redirect (?next=) against open redirects:
 * absolute URLs, protocol-relative "//host", backslash tricks and encoded slashes are rejected.
 */
export function safeNextPath(value: string | string[] | null | undefined, fallback = "/"): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || !candidate.startsWith("/")) return fallback;
  if (/^\/[\\/]/.test(candidate) || candidate.includes("\\")) return fallback;

  let decoded: string;
  try {
    decoded = decodeURIComponent(candidate);
  } catch {
    return fallback;
  }
  if (/^\/[\\/]/.test(decoded) || decoded.includes("\\")) return fallback;

  // Final check: resolving against a dummy origin must stay on that origin.
  const resolved = new URL(candidate, "https://same-origin.invalid");
  if (resolved.origin !== "https://same-origin.invalid") return fallback;
  return candidate;
}
