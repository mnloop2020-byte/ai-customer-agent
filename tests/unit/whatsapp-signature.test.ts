import { describe, expect, test } from "vitest";
import { verifyChallenge, verifySignature } from "@/modules/whatsapp/signature";
import { sign, TEST_APP_SECRET } from "../helpers/whatsapp";

describe("webhook signature and challenge", () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');

  test("signature: valid; wrong secret; missing header; 'sha256=' prefix required; one changed byte of body → false", () => {
    expect(verifySignature(raw, sign(raw), TEST_APP_SECRET)).toBe(true);
    expect(verifySignature(raw, sign(raw, "another-secret"), TEST_APP_SECRET)).toBe(false);
    expect(verifySignature(raw, null, TEST_APP_SECRET)).toBe(false);
    expect(verifySignature(raw, sign(raw).slice("sha256=".length), TEST_APP_SECRET)).toBe(false);
    expect(verifySignature(raw, sign(raw).toUpperCase(), TEST_APP_SECRET)).toBe(false);
    expect(verifySignature(raw, "sha256=zz", TEST_APP_SECRET)).toBe(false);
    const changed = Buffer.from(raw);
    changed[changed.length - 2] ^= 0x01; // flip one bit of one byte
    expect(verifySignature(changed, sign(raw), TEST_APP_SECRET)).toBe(false);
    expect(verifySignature(raw, sign(raw), "")).toBe(false); // no secret configured → never valid
  });

  test("challenge: subscribe + matching token → challenge; wrong token or mode → null", () => {
    const params = (mode: string, token: string) =>
      new URLSearchParams({ "hub.mode": mode, "hub.verify_token": token, "hub.challenge": "1158201444" });
    expect(verifyChallenge(params("subscribe", "my-token"), "my-token")).toBe("1158201444");
    expect(verifyChallenge(params("subscribe", "wrong"), "my-token")).toBeNull();
    expect(verifyChallenge(params("unsubscribe", "my-token"), "my-token")).toBeNull();
    expect(verifyChallenge(new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "my-token" }), "my-token")).toBeNull();
    expect(verifyChallenge(params("subscribe", ""), "")).toBeNull(); // no token configured
  });
});
