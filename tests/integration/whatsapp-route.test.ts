import { describe, expect, test } from "vitest";
import { GET, POST } from "@/app/api/whatsapp/webhook/route";
import { whatsappConfigured } from "@/shared/config/env";
import { signedText } from "../helpers/whatsapp";

// .env.test has no WhatsApp keys: the route behaves as on a server where WhatsApp is not configured.
// The configured paths are covered through processWebhook / verifyChallenge, which the route only calls.
describe("WhatsApp webhook route", () => {
  test("not configured → 404 for GET and POST, nothing read", async () => {
    expect(whatsappConfigured()).toBe(false);
    const get = await GET(new Request("http://x.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=t&hub.challenge=1"));
    expect(get.status).toBe(404);
    const [raw, signature] = signedText("1001", { phone: "966501234567" }, "hi");
    const post = await POST(new Request("http://x.test/api/whatsapp/webhook", { method: "POST", body: new Uint8Array(raw), headers: { "x-hub-signature-256": signature } }));
    expect(post.status).toBe(404);
  });
});
