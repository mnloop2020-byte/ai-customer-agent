import { createHmac, timingSafeEqual } from "node:crypto";

const PREFIX = "sha256=";

/**
 * Whether `header` (X-Hub-Signature-256) is "sha256=" + the lowercase hex HMAC-SHA256 of the exact raw
 * body bytes with the app secret. Checked before anything is parsed; constant-time compare.
 */
export function verifySignature(raw: Buffer, header: string | null, secret: string): boolean {
  if (!secret || typeof header !== "string" || !header.startsWith(PREFIX)) return false;
  const given = header.slice(PREFIX.length);
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(Buffer.from(given, "hex"), expected);
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Meta's webhook verification (GET): hub.mode=subscribe and hub.verify_token equal to ours → the
 * hub.challenge to echo back; anything else → null (answer 403).
 */
export function verifyChallenge(params: URLSearchParams, token: string): string | null {
  const challenge = params.get("hub.challenge");
  const given = params.get("hub.verify_token");
  if (!token || params.get("hub.mode") !== "subscribe" || given === null || !challenge) return null;
  return sameText(given, token) ? challenge : null;
}
