import { WebPushError } from "web-push";
import { describe, expect, test, vi } from "vitest";
import { defaultPushSender, vapidPublicKey, webPushSender } from "@/modules/notifications/push";

const keys = { publicKey: "BPublic", privateKey: "private", subject: "mailto:ops@example.com" };
const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "p", auth: "a" };
const payload = { title: "t", body: "b", url: "/open/w/c", tag: "c", silent: false };
const webPushError = (status: number) => new WebPushError("push failed", status, {}, "", sub.endpoint);

describe("web-push sender", () => {
  test("no VAPID keys in env → Push is unavailable", () => {
    expect(defaultPushSender()).toBeNull();
    expect(vapidPublicKey()).toBeNull();
  });

  test("sends the JSON payload with TTL, urgency, a timeout and the VAPID keys", async () => {
    const send = vi.fn().mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    expect(await webPushSender(keys, send).send(sub, payload, { urgency: "normal", ttl: 3600 })).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith(
      { endpoint: sub.endpoint, keys: { p256dh: "p", auth: "a" } },
      JSON.stringify(payload),
      expect.objectContaining({ TTL: 3600, urgency: "normal", timeout: expect.any(Number), vapidDetails: keys }),
    );
  });

  test("404 and 410 → gone; 500 → kept with its status; network error → status null", async () => {
    const send = vi.fn();
    const sender = webPushSender(keys, send);
    const opts = { urgency: "high", ttl: 3600 } as const;
    send.mockRejectedValueOnce(webPushError(410));
    expect(await sender.send(sub, payload, opts)).toEqual({ ok: false, gone: true, status: 410 });
    send.mockRejectedValueOnce(webPushError(404));
    expect(await sender.send(sub, payload, opts)).toEqual({ ok: false, gone: true, status: 404 });
    send.mockRejectedValueOnce(webPushError(500));
    expect(await sender.send(sub, payload, opts)).toEqual({ ok: false, gone: false, status: 500 });
    send.mockRejectedValueOnce(new Error("ECONNRESET"));
    expect(await sender.send(sub, payload, opts)).toEqual({ ok: false, gone: false, status: null });
  });
});
