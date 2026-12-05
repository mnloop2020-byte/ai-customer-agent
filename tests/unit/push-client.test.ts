import { describe, expect, test } from "vitest";
import { pushSupportOf, urlBase64ToUint8Array } from "@/shared/ui/push/client";

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

const full = { serviceWorker: true, pushManager: true, notification: true, standalone: false, touchPoints: 0 };

describe("push client helpers", () => {
  test("urlBase64ToUint8Array decodes a VAPID key", () => {
    // 65 bytes: an uncompressed P-256 public key starts with 0x04.
    const key = "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
    const bytes = urlBase64ToUint8Array(key);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(0x04);
    expect(Array.from(urlBase64ToUint8Array("AQID_-8"))).toEqual([1, 2, 3, 255, 239]); // "-" and "_", no padding
  });

  test("pushSupport: iPhone Safari not installed → ios-needs-install; installed → supported", () => {
    // Safari on iOS exposes no PushManager until the app is on the Home Screen.
    const notInstalled = { ...full, pushManager: false, notification: false, userAgent: IPHONE_SAFARI };
    expect(pushSupportOf(notInstalled)).toBe("ios-needs-install");
    expect(pushSupportOf({ ...full, userAgent: IPHONE_SAFARI, standalone: true })).toBe("supported");
    expect(pushSupportOf({ ...notInstalled, userAgent: IPAD_AS_MAC, touchPoints: 5 })).toBe("ios-needs-install"); // iPadOS
  });

  test("pushSupport: desktop Chrome → supported; no service worker or no Push API → unsupported", () => {
    expect(pushSupportOf({ ...full, userAgent: DESKTOP_CHROME })).toBe("supported");
    expect(pushSupportOf({ ...full, serviceWorker: false, userAgent: DESKTOP_CHROME })).toBe("unsupported");
    expect(pushSupportOf({ ...full, pushManager: false, userAgent: DESKTOP_CHROME })).toBe("unsupported");
    expect(pushSupportOf({ ...full, pushManager: false, userAgent: IPAD_AS_MAC, touchPoints: 0 })).toBe("unsupported"); // a real Mac
  });
});
