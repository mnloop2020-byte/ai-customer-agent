import { env, whatsappConfigured } from "@/shared/config/env";

// Meta's WhatsApp Cloud API, reached only through this interface: tests inject fakeWhatsApp
// (tests/helpers/whatsapp.ts) and never call Meta. Plain fetch, no SDK.

export type SendResult = { ok: true; wamid: string } | { ok: false; retryable: boolean; code: string };

export interface WhatsAppClient {
  /** A text message to a customer: by phone (E.164) when known, else by BSUID. */
  sendText(phoneNumberId: string, to: { phone: string } | { bsuid: string }, body: string): Promise<SendResult>;
  /** Marks the customer's message (and earlier ones) as read: blue ticks. Never throws. */
  markRead(phoneNumberId: string, wamid: string): Promise<boolean>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Meta error codes worth retrying: rate limit (130429), spam rate limit (131048), pair rate limit (131056),
 * generic unknown error (131000). Everything else is permanent, e.g. 131047 (window closed), 131030
 * (number not on the test allow-list), 190 (expired token), 10/200 (permission).
 */
const RETRYABLE_CODES = new Set(["130429", "131048", "131056", "131000"]);

/** The client for the configured app (env), or null when WhatsApp is not configured. */
export function defaultWhatsAppClient(): WhatsAppClient | null {
  if (!whatsappConfigured() || !env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_GRAPH_VERSION) return null;
  return metaWhatsAppClient({ accessToken: env.WHATSAPP_ACCESS_TOKEN, graphVersion: env.WHATSAPP_GRAPH_VERSION });
}

/**
 * The Graph API client. Each request times out after `timeoutMs` (default 10 s). Results carry a code
 * only (Meta's error code, "http_<status>", "timeout", "network", "invalid_response") — never the token,
 * the request or Meta's message text.
 */
export function metaWhatsAppClient(opts: {
  accessToken: string;
  graphVersion: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): WhatsAppClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function post(phoneNumberId: string, payload: unknown): Promise<{ response: Response } | { failure: "timeout" | "network" }> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchFn(`https://graph.facebook.com/${opts.graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return { response };
    } catch {
      return { failure: timedOut ? "timeout" : "network" };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async sendText(phoneNumberId, to, body) {
      const address = "phone" in to ? { to: to.phone.replace(/^\+/, "") } : { recipient: to.bsuid };
      const result = await post(phoneNumberId, {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        ...address,
        type: "text",
        text: { preview_url: false, body },
      });
      if ("failure" in result) return { ok: false, retryable: true, code: result.failure };

      const { response } = result;
      const payload = (await response.json().catch(() => null)) as {
        messages?: Array<{ id?: unknown }>;
        error?: { code?: unknown };
      } | null;
      if (response.ok) {
        const wamid = payload?.messages?.[0]?.id;
        // Meta accepted the request: resending could deliver it twice, so an unreadable answer is final.
        return typeof wamid === "string" && wamid ? { ok: true, wamid } : { ok: false, retryable: false, code: "invalid_response" };
      }
      const metaCode = payload?.error?.code;
      if (typeof metaCode === "number" || (typeof metaCode === "string" && /^\d+$/.test(metaCode))) {
        const code = String(metaCode);
        return { ok: false, retryable: RETRYABLE_CODES.has(code) || response.status >= 500, code };
      }
      return { ok: false, retryable: response.status >= 500 || response.status === 429, code: `http_${response.status}` };
    },

    async markRead(phoneNumberId, wamid) {
      const result = await post(phoneNumberId, { messaging_product: "whatsapp", status: "read", message_id: wamid });
      if ("failure" in result) return false;
      await result.response.body?.cancel().catch(() => undefined);
      return result.response.ok;
    },
  };
}
