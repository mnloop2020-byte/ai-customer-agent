import { describe, expect, test } from "vitest";
import { validatePushEndpoint } from "@/modules/notifications/endpoint";
import { AppError } from "@/shared/errors/app-error";

// SSRF guard (spec §5.4): the server only ever sends to known browser push services over https.

function expectValidation(endpoint: string) {
  expect(() => validatePushEndpoint(endpoint), endpoint).toThrow(
    expect.objectContaining({ code: "VALIDATION" }) as unknown as AppError,
  );
}

describe("validatePushEndpoint", () => {
  test("accepts https endpoints of known push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:APA91b-x",
      "https://web.push.apple.com/QGx1Y2t5",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
    ]) {
      expect(validatePushEndpoint(endpoint).href, endpoint).toBe(new URL(endpoint).href);
    }
  });

  test("rejects http, other hosts, look-alike hosts, userinfo, ports and long URLs", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/x",
      "https://localhost/x",
      "https://127.0.0.1/x",
      "https://169.254.169.254/latest/meta-data",
      "https://fcm.googleapis.com.evil.io/x",
      "https://evilfcm.googleapis.com/x",
      "https://evil.example/fcm.googleapis.com",
      "https://notify.windows.com.evil.io/x",
      "https://a@fcm.googleapis.com/x",
      "https://a:b@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "javascript:alert(1)",
      "not a url",
      "",
      `https://fcm.googleapis.com/fcm/send/${"x".repeat(1024)}`,
    ]) {
      expectValidation(endpoint);
    }
  });
});
