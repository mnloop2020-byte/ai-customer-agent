// web-push 4 is ESM with named exports only (no default export).
import { sendNotification, WebPushError } from "web-push";
import { env } from "@/shared/config/env";

// The Push channel (spec §5.4). `notify()` talks to a PushSender, so tests inject a fake (tests/helpers/push.ts)
// and never reach a real push service. The payload is encrypted by web-push; push services cannot read it.

export type PushPayload = { title: string; body: string; url: string; tag: string; silent: boolean; vibrate?: number[] };
export type PushResult = { ok: true } | { ok: false; gone: boolean; status: number | null };

export interface PushSender {
  send(
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: PushPayload,
    opts: { urgency: "high" | "normal"; ttl: number },
  ): Promise<PushResult>;
}

/** A slow push service must not hold the after() work for long. */
const SEND_TIMEOUT_MS = 10_000;

function vapid(): { publicKey: string; privateKey: string; subject: string } | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
}

/** The browser needs this to subscribe; null when Push is not configured. */
export function vapidPublicKey(): string | null {
  return vapid()?.publicKey ?? null;
}

/**
 * web-push with the VAPID keys from env; null when they are not set (Push unavailable).
 * 404/410 → `gone` (the subscription no longer exists). Other HTTP errors → their status; network errors → null.
 * Errors are turned into results, never rethrown: web-push errors carry the endpoint, which must not be logged.
 */
export function defaultPushSender(): PushSender | null {
  const keys = vapid();
  return keys ? webPushSender(keys) : null;
}

/** The web-push adapter for the given VAPID keys. `send` is web-push's sendNotification (a parameter for tests). */
export function webPushSender(
  keys: { publicKey: string; privateKey: string; subject: string },
  send: typeof sendNotification = sendNotification,
): PushSender {
  return {
    async send(sub, payload, opts) {
      try {
        await send(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: opts.ttl, urgency: opts.urgency, timeout: SEND_TIMEOUT_MS, vapidDetails: keys },
        );
        return { ok: true };
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : null;
        return { ok: false, gone: status === 404 || status === 410, status };
      }
    },
  };
}
