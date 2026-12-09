import { describe, expect, test, vi } from "vitest";
import { metaWhatsAppClient } from "@/modules/whatsapp/client";

const TOKEN = "EAAG-very-secret-access-token";

/** A fetch that answers from a queue (a Response, an Error to throw, or "hang" until aborted) and records requests. */
function queuedFetch(queue: Array<Response | Error | "hang">) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (next === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    if (next instanceof Error) throw next;
    if (!next) throw new Error("no more responses");
    return next;
  });
  return { fn: fn as unknown as typeof fetch, requests };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sent = (id: string) => json({ messaging_product: "whatsapp", contacts: [{ input: "x", wa_id: "x" }], messages: [{ id }] });
const metaError = (code: number, status = 400) => json({ error: { message: "(#" + code + ") something", type: "OAuthException", code, fbtrace_id: "A" } }, status);

function client(queue: Array<Response | Error | "hang">, timeoutMs = 10_000) {
  const f = queuedFetch(queue);
  return { c: metaWhatsAppClient({ accessToken: TOKEN, graphVersion: "v23.0", fetchFn: f.fn, timeoutMs }), requests: f.requests };
}

describe("Meta WhatsApp client", () => {
  test("client: success → wamid; 503 → retryable; 131047 → permanent; timeout → retryable; token absent from thrown/returned values", async () => {
    const ok = client([sent("wamid.OUT1")]);
    expect(await ok.c.sendText("1001", { phone: "+966501234567" }, "مرحبا")).toEqual({ ok: true, wamid: "wamid.OUT1" });
    expect(ok.requests[0].url).toBe("https://graph.facebook.com/v23.0/1001/messages");
    expect(ok.requests[0].init.method).toBe("POST");
    expect(new Headers(ok.requests[0].init.headers).get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(ok.requests[0].init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "966501234567",
      type: "text",
      text: { preview_url: false, body: "مرحبا" },
    });

    const results = [
      await client([new Response("busy", { status: 503 })]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(131047)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client(["hang"], 20).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([new TypeError("fetch failed")]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(130429)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(131048)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(131056)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(131000, 500)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(131030)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(190, 401)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([metaError(10, 403)]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([new Response("not json", { status: 400 })]).c.sendText("1001", { phone: "+966501234567" }, "x"),
      await client([json({ messaging_product: "whatsapp" })]).c.sendText("1001", { phone: "+966501234567" }, "x"),
    ];
    expect(results).toEqual([
      { ok: false, retryable: true, code: "http_503" },
      { ok: false, retryable: false, code: "131047" },
      { ok: false, retryable: true, code: "timeout" },
      { ok: false, retryable: true, code: "network" },
      { ok: false, retryable: true, code: "130429" },
      { ok: false, retryable: true, code: "131048" },
      { ok: false, retryable: true, code: "131056" },
      { ok: false, retryable: true, code: "131000" },
      { ok: false, retryable: false, code: "131030" },
      { ok: false, retryable: false, code: "190" },
      { ok: false, retryable: false, code: "10" },
      { ok: false, retryable: false, code: "http_400" },
      { ok: false, retryable: false, code: "invalid_response" }, // accepted but unreadable: never resend (could duplicate)
    ]);
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });

  test("a BSUID-only customer is addressed with recipient, not to", async () => {
    const ok = client([sent("wamid.OUT2")]);
    await ok.c.sendText("1001", { bsuid: "SA.ahmad0001" }, "hi");
    const body = JSON.parse(String(ok.requests[0].init.body));
    expect(body.recipient).toBe("SA.ahmad0001");
    expect(body.to).toBeUndefined();
  });

  test("markRead posts status read for the wamid; any failure → false, never throws", async () => {
    const ok = client([json({ success: true })]);
    expect(await ok.c.markRead("1001", "wamid.IN1")).toBe(true);
    expect(JSON.parse(String(ok.requests[0].init.body))).toEqual({ messaging_product: "whatsapp", status: "read", message_id: "wamid.IN1" });
    expect(await client([metaError(100)]).c.markRead("1001", "wamid.IN1")).toBe(false);
    expect(await client([new TypeError("fetch failed")]).c.markRead("1001", "wamid.IN1")).toBe(false);
  });
});
