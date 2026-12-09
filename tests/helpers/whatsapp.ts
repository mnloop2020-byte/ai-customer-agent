import { createHmac } from "node:crypto";
import type { SendResult, WhatsAppClient } from "@/modules/whatsapp/client";

// Builders for Meta's WhatsApp webhook payloads (Cloud API, field "messages") and signing, for tests only.
// Shapes follow Meta's webhook reference; real payloads carry more fields, which the parser must accept.

export const TEST_APP_SECRET = "test-app-secret-0123456789abcdef";

/** X-Hub-Signature-256 for a raw body. */
export function sign(raw: Buffer | string, secret: string = TEST_APP_SECRET): string {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export type Sender = { phone?: string | null; bsuid?: string | null; name?: string | null };

let counter = 0;
/** A fresh wamid-like id. */
export function wamid(): string {
  counter += 1;
  return `wamid.TEST${Date.now()}${counter}`;
}

type MessageItem = Record<string, unknown>;

/** A message item from `sender`; `content` is the type-specific part, e.g. { type: "text", text: { body } }. */
export function messageItem(sender: Sender, content: MessageItem, opts: { id?: string; timestamp?: Date } = {}): MessageItem {
  return {
    ...(sender.phone ? { from: sender.phone } : {}),
    ...(sender.bsuid ? { from_user_id: sender.bsuid } : {}),
    id: opts.id ?? wamid(),
    timestamp: String(Math.floor((opts.timestamp ?? new Date()).getTime() / 1000)),
    ...content,
  };
}

export const text = (body: string) => ({ type: "text", text: { body } });
/** An image item part (Meta always sends id + mime_type + sha256 for media). */
export const image = (id: string, caption?: string) => ({
  type: "image",
  image: { id, mime_type: "image/jpeg", sha256: "sha-img", ...(caption !== undefined ? { caption } : {}) },
});
/** A voice note item part. */
export const audio = (id: string) => ({ type: "audio", audio: { id, mime_type: "audio/ogg; codecs=opus", sha256: "sha-ogg", voice: true } });

/** One webhook POST body with one change for `phoneNumberId`. */
export function webhookBody(
  phoneNumberId: string,
  value: { senders?: Sender[]; messages?: MessageItem[]; statuses?: MessageItem[] },
): Record<string, unknown> {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15550001111", phone_number_id: phoneNumberId },
              ...(value.senders
                ? {
                    contacts: value.senders.map((s) => ({
                      ...(s.name !== undefined && s.name !== null ? { profile: { name: s.name } } : {}),
                      ...(s.phone ? { wa_id: s.phone } : {}),
                      ...(s.bsuid ? { user_id: s.bsuid } : {}),
                    })),
                  }
                : {}),
              ...(value.messages ? { messages: value.messages } : {}),
              ...(value.statuses ? { statuses: value.statuses } : {}),
            },
          },
        ],
      },
    ],
  };
}

/** A text message from `sender` as one signed webhook POST: [raw body, signature header]. */
export function signedText(phoneNumberId: string, sender: Sender, body: string, opts: { id?: string; timestamp?: Date } = {}) {
  return signed(webhookBody(phoneNumberId, { senders: [sender], messages: [messageItem(sender, text(body), opts)] }));
}

export function signed(payload: unknown): [Buffer, string] {
  const raw = Buffer.from(JSON.stringify(payload));
  return [raw, sign(raw)];
}

// ───────────────────────────── Fake client ─────────────────────────────

/**
 * A WhatsAppClient that never touches the network. `answers` are returned in order (then success); every
 * send and read receipt is recorded. Each send waits 5 ms, so concurrent drains really interleave.
 * `beforeFirstSend` runs inside the first send (before it answers): a test can hold that send open to
 * make another drain run at exactly that moment.
 */
export function fakeWhatsApp(
  answers: SendResult[] = [],
  opts: { beforeFirstSend?: () => Promise<void> } = {},
): WhatsAppClient & {
  sent: Array<{ phoneNumberId: string; to: unknown; body: string }>;
  reads: string[];
} {
  const sent: Array<{ phoneNumberId: string; to: unknown; body: string }> = [];
  const reads: string[] = [];
  let n = 0;
  return {
    sent,
    reads,
    async sendText(phoneNumberId, to, body) {
      sent.push({ phoneNumberId, to, body });
      if (sent.length === 1 && opts.beforeFirstSend) await opts.beforeFirstSend();
      await new Promise((resolve) => setTimeout(resolve, 5)); // a real send takes time: lets concurrent drains interleave
      const answer = answers.shift();
      n += 1;
      return answer ?? { ok: true, wamid: `wamid.OUT${Date.now()}${n}` };
    },
    async markRead(_phoneNumberId, wamid) {
      reads.push(wamid);
      return true;
    },
  };
}
