import { z } from "zod";
import type { MessageContentType } from "@/generated/prisma/enums";

// Parses Meta's WhatsApp Cloud API webhook (field "messages") into the events we act on. Zod objects drop
// unknown keys, so fields Meta adds later are accepted. Pure: no logging, no I/O.

export type InboundEvent = {
  kind: "message";
  phoneNumberId: string;
  wamid: string;
  timestamp: Date;
  /** Business-scoped user id; null when BSUIDs are not enabled for the business. */
  bsuid: string | null;
  /** The sender's phone as Meta sends it (digits, no "+"); null when the user hides it behind a username. */
  phone: string | null;
  profileName: string | null;
  contentType: MessageContentType;
  /** The text for TEXT; the caption (or "") otherwise. */
  text: string;
  /** An image or voice note we keep (Part 3d); null for every other type, or when Meta sent no media id. */
  media: InboundMedia | null;
};

export type InboundMedia = { kind: "IMAGE" | "AUDIO"; id: string; mimeType: string | null; sha256: string | null };

export type StatusEvent = {
  kind: "status";
  phoneNumberId: string;
  wamid: string;
  status: "sent" | "delivered" | "read" | "failed";
  errorCode: string | null;
};

export type UserIdChangeEvent = { kind: "userIdChange"; phoneNumberId: string; oldBsuid: string; newBsuid: string };

/** An item we could not read (signed by Meta, so our parser is behind): the webhook answers 500 so Meta retries. */
export type InvalidEvent = { kind: "invalid"; phoneNumberId: string | null };

export type WebhookEvent = InboundEvent | StatusEvent | UserIdChangeEvent | InvalidEvent;

const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.unknown() })) })),
});

const messagesValue = z.object({
  metadata: z.object({ phone_number_id: z.string().min(1) }),
  contacts: z.array(z.unknown()).optional(),
  messages: z.array(z.unknown()).optional(),
  statuses: z.array(z.unknown()).optional(),
});

const contactSchema = z.object({
  profile: z.object({ name: z.string().optional() }).optional(),
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
});
type MetaContact = z.infer<typeof contactSchema>;

const messageBase = z.object({
  id: z.string().min(1),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string().min(1),
  from: z.string().min(1).optional(),
  from_user_id: z.string().min(1).optional(),
});

const textPart = z.object({ text: z.object({ body: z.string() }) });
const captioned = z.object({ caption: z.string().optional() }).optional();
/** The media fields of an image/audio item; parsed loosely so a missing id never rejects the message. */
const mediaFields = z.object({ id: z.string().min(1).optional(), mime_type: z.string().optional(), sha256: z.string().optional() });
const keptMediaPart = z.object({ image: mediaFields.optional(), audio: mediaFields.optional() });
const KEPT_MEDIA = { image: "IMAGE", audio: "AUDIO" } as const;
const mediaPart = z.object({ image: captioned, video: captioned, document: captioned });
const systemPart = z.object({
  system: z.object({ type: z.string(), user_id: z.string().min(1).optional(), previous_user_id: z.string().min(1).optional() }),
});

const statusSchema = z.object({
  id: z.string().min(1),
  status: z.string(),
  errors: z.array(z.object({ code: z.union([z.number(), z.string()]) })).optional(),
});

const NO_CAPTION_TYPES: Record<string, MessageContentType> = {
  audio: "AUDIO",
  sticker: "STICKER",
  location: "LOCATION",
  contacts: "CONTACTS",
  unsupported: "UNSUPPORTED",
};
const CAPTION_TYPES = { image: "IMAGE", video: "VIDEO", document: "DOCUMENT" } as const;
const STATUSES = new Set(["sent", "delivered", "read", "failed"]);

/** The webhook's events in payload order, or null when the body is not a WhatsApp webhook at all. */
export function parseWebhook(json: unknown): WebhookEvent[] | null {
  const parsed = envelope.safeParse(json);
  if (!parsed.success) return null;

  const events: WebhookEvent[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const value = messagesValue.safeParse(change.value);
      if (!value.success) {
        events.push({ kind: "invalid", phoneNumberId: null });
        continue;
      }
      const phoneNumberId = value.data.metadata.phone_number_id;
      const contacts = (value.data.contacts ?? []).flatMap((c) => {
        const contact = contactSchema.safeParse(c);
        return contact.success ? [contact.data] : [];
      });
      for (const item of value.data.messages ?? []) {
        const event = parseMessage(phoneNumberId, item, contacts);
        if (event) events.push(event);
      }
      for (const item of value.data.statuses ?? []) {
        const event = parseStatus(phoneNumberId, item);
        if (event) events.push(event);
      }
    }
  }
  return events;
}

function parseMessage(phoneNumberId: string, item: unknown, contacts: MetaContact[]): WebhookEvent | null {
  const invalid: InvalidEvent = { kind: "invalid", phoneNumberId };
  const base = messageBase.safeParse(item);
  if (!base.success) return invalid;
  const m = base.data;

  if (m.type === "reaction") return null;
  if (m.type === "system") {
    const system = systemPart.safeParse(item);
    if (!system.success) return invalid;
    if (system.data.system.type !== "user_changed_user_id") return null; // other system events: nothing to do
    const oldBsuid = system.data.system.previous_user_id ?? m.from_user_id;
    const newBsuid = system.data.system.user_id;
    if (!oldBsuid || !newBsuid) return invalid;
    return { kind: "userIdChange", phoneNumberId, oldBsuid, newBsuid };
  }

  let contentType: MessageContentType;
  let text: string;
  if (m.type === "text") {
    const part = textPart.safeParse(item);
    if (!part.success) return invalid;
    contentType = "TEXT";
    text = part.data.text.body;
  } else if (m.type in CAPTION_TYPES) {
    const part = mediaPart.safeParse(item);
    if (!part.success) return invalid;
    const key = m.type as keyof typeof CAPTION_TYPES;
    contentType = CAPTION_TYPES[key];
    text = part.data[key]?.caption ?? "";
  } else {
    contentType = NO_CAPTION_TYPES[m.type] ?? "UNSUPPORTED";
    text = "";
  }

  // The contacts[] entry of this sender (by phone or BSUID); with a single entry, that one.
  const contact =
    contacts.find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id)) ??
    (contacts.length === 1 ? contacts[0] : undefined);

  return {
    kind: "message",
    phoneNumberId,
    wamid: m.id,
    timestamp: new Date(Number(m.timestamp) * 1000),
    bsuid: m.from_user_id ?? contact?.user_id ?? null,
    phone: m.from ?? contact?.wa_id ?? null,
    profileName: contact?.profile?.name ?? null,
    contentType,
    text,
    media: keptMedia(m.type, item),
  };
}

/** The media id of an image or voice note, or null (other types, or no id). */
function keptMedia(type: string, item: unknown): InboundMedia | null {
  if (!(type in KEPT_MEDIA)) return null;
  const key = type as keyof typeof KEPT_MEDIA;
  const part = keptMediaPart.safeParse(item);
  const fields = part.success ? part.data[key] : undefined;
  if (!fields?.id) return null;
  return { kind: KEPT_MEDIA[key], id: fields.id, mimeType: fields.mime_type ?? null, sha256: fields.sha256 ?? null };
}

function parseStatus(phoneNumberId: string, item: unknown): WebhookEvent | null {
  const parsed = statusSchema.safeParse(item);
  if (!parsed.success) return { kind: "invalid", phoneNumberId };
  const s = parsed.data;
  if (!STATUSES.has(s.status)) return null; // e.g. a status Meta adds later: nothing to move
  return {
    kind: "status",
    phoneNumberId,
    wamid: s.id,
    status: s.status as StatusEvent["status"],
    errorCode: s.errors?.[0] ? String(s.errors[0].code) : null,
  };
}
