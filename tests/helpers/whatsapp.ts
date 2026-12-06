import { createHmac } from "node:crypto";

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
