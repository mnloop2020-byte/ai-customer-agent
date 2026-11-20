import { auth } from "@/modules/identity/auth";
import { getMemoryOutbox, type EmailMessage } from "@/shared/email/send";

export const TEST_PASSWORD = "correct-horse-1";

/** The most recent email sent to `email` (memory transport). Throws if none. */
export function lastEmailTo(email: string): EmailMessage {
  const matches = getMemoryOutbox().filter((m) => m.to.toLowerCase() === email.toLowerCase());
  const last = matches.at(-1);
  if (!last) throw new Error(`No email sent to ${email}`);
  return last;
}

/** First http(s) link in the plain-text body. */
export function extractLink(message: EmailMessage): string {
  const match = message.text.match(/https?:\/\/\S+/);
  if (!match) throw new Error("No link in email");
  return match[0];
}

/** "http://host/api/auth/verify-email?token=x" → "/verify-email?token=x" (for callAuth). */
export function authPathOf(link: string): string {
  const url = new URL(link);
  return url.pathname.replace("/api/auth", "") + url.search;
}

/** Turns Set-Cookie response headers into a Cookie request header. */
export function cookieHeaderFrom(responseHeaders: Headers): Headers {
  const cookies = responseHeaders
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie: cookies });
}

/** Sends a request through the real Better Auth HTTP handler (exercises rate limits, redirects, cookies). */
export function callAuth(path: string, init?: RequestInit): Promise<Response> {
  return auth.handler(new Request(`http://localhost:3000/api/auth${path}`, init));
}

export async function signIn(email: string, password: string = TEST_PASSWORD): Promise<Headers> {
  const { headers } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  return cookieHeaderFrom(headers);
}

/** Signs up, follows the verification link, signs in. Returns the session cookie headers. */
export async function signUpVerified(
  email: string,
  password: string = TEST_PASSWORD,
  name = "Test User",
): Promise<{ userId: string; headers: Headers }> {
  const { user } = await auth.api.signUpEmail({ body: { email, password, name } });
  const verify = await callAuth(authPathOf(extractLink(lastEmailTo(email))));
  if (verify.status >= 400) throw new Error(`Verification failed: ${verify.status}`);
  return { userId: user.id, headers: await signIn(email, password) };
}
