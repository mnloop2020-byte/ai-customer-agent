import { describe, expect, test } from "vitest";
import { parseWebhook } from "@/modules/whatsapp/payload";
import { messageItem, text, webhookBody } from "../helpers/whatsapp";

const PNID = "106540352242922";
const ahmad = { phone: "966501234567", bsuid: "SA.1234abcd", name: "أحمد" };
const at = new Date("2026-12-06T10:00:00Z");

function one(content: Record<string, unknown>) {
  const events = parseWebhook(webhookBody(PNID, { senders: [ahmad], messages: [messageItem(ahmad, content, { id: "wamid.A", timestamp: at })] }));
  expect(events).toHaveLength(1);
  return events?.[0];
}

describe("webhook payload parsing", () => {
  test("payload: text, image+caption, audio, sticker, location, unsupported, reaction (skipped), status failed with code, user_changed_user_id; unknown extra fields accepted", () => {
    expect(one(text("كم سعر الشقة؟"))).toEqual({
      kind: "message",
      phoneNumberId: PNID,
      wamid: "wamid.A",
      timestamp: at,
      bsuid: "SA.1234abcd",
      phone: "966501234567",
      profileName: "أحمد",
      contentType: "TEXT",
      text: "كم سعر الشقة؟",
      media: null,
    });
    expect(one({ type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "هل هذه متاحة؟" } })).toMatchObject({ contentType: "IMAGE", text: "هل هذه متاحة؟" });
    expect(one({ type: "video", video: { id: "m2" } })).toMatchObject({ contentType: "VIDEO", text: "" });
    expect(one({ type: "document", document: { id: "m3", filename: "x.pdf", caption: "عقد" } })).toMatchObject({ contentType: "DOCUMENT", text: "عقد" });
    expect(one({ type: "audio", audio: { id: "m4", voice: true } })).toMatchObject({ contentType: "AUDIO", text: "" });
    expect(one({ type: "sticker", sticker: { id: "m5" } })).toMatchObject({ contentType: "STICKER", text: "" });
    expect(one({ type: "location", location: { latitude: 24.7, longitude: 46.6 } })).toMatchObject({ contentType: "LOCATION", text: "" });
    expect(one({ type: "contacts", contacts: [{ name: { formatted_name: "x" } }] })).toMatchObject({ contentType: "CONTACTS", text: "" });
    expect(one({ type: "unsupported", errors: [{ code: 131051 }] })).toMatchObject({ contentType: "UNSUPPORTED", text: "" });
    expect(one({ type: "a_type_meta_adds_later", a_type_meta_adds_later: {} })).toMatchObject({ contentType: "UNSUPPORTED" });

    const reaction = webhookBody(PNID, { senders: [ahmad], messages: [messageItem(ahmad, { type: "reaction", reaction: { message_id: "wamid.X", emoji: "👍" } })] });
    expect(parseWebhook(reaction)).toEqual([]);

    const status = webhookBody(PNID, {
      statuses: [{ id: "wamid.B", status: "failed", timestamp: "1765015200", recipient_id: "966501234567", errors: [{ code: 131047, title: "Re-engagement message" }] }],
    });
    expect(parseWebhook(status)).toEqual([{ kind: "status", phoneNumberId: PNID, wamid: "wamid.B", status: "failed", errorCode: "131047" }]);
    const delivered = webhookBody(PNID, { statuses: [{ id: "wamid.C", status: "delivered", timestamp: "1765015200", recipient_id: "966501234567", pricing: { billable: false } }] });
    expect(parseWebhook(delivered)).toEqual([{ kind: "status", phoneNumberId: PNID, wamid: "wamid.C", status: "delivered", errorCode: null }]);

    const changed = webhookBody(PNID, {
      messages: [messageItem({ bsuid: "SA.old" }, { type: "system", system: { type: "user_changed_user_id", body: "User changed", user_id: "SA.new", previous_user_id: "SA.old" } })],
    });
    expect(parseWebhook(changed)).toEqual([{ kind: "userIdChange", phoneNumberId: PNID, oldBsuid: "SA.old", newBsuid: "SA.new" }]);

    const extra = webhookBody(PNID, { senders: [ahmad], messages: [messageItem(ahmad, { ...text("hi"), context: { forwarded: true }, brand_new_field: 1 })] });
    (extra.entry as Array<Record<string, unknown>>)[0].another = "field";
    expect(parseWebhook(extra)).toHaveLength(1);
  });

  test("payload: BSUID-only sender (no wa_id/from) and phone-only sender (no user_id)", () => {
    const bsuidOnly = { bsuid: "SA.9999", name: "user" };
    const a = parseWebhook(webhookBody(PNID, { senders: [bsuidOnly], messages: [messageItem(bsuidOnly, text("hi"))] }));
    expect(a?.[0]).toMatchObject({ bsuid: "SA.9999", phone: null, profileName: "user" });

    const phoneOnly = { phone: "966551112222" };
    const b = parseWebhook(webhookBody(PNID, { senders: [phoneOnly], messages: [messageItem(phoneOnly, text("hi"))] }));
    expect(b?.[0]).toMatchObject({ bsuid: null, phone: "966551112222", profileName: null });
  });

  test("payload: two senders in one batch get their own profile names", () => {
    const sara = { phone: "966552223333", name: "سارة" };
    const events = parseWebhook(webhookBody(PNID, { senders: [ahmad, sara], messages: [messageItem(sara, text("1")), messageItem(ahmad, text("2"))] }));
    expect(events?.map((e) => (e.kind === "message" ? e.profileName : null))).toEqual(["سارة", "أحمد"]);
  });

  test("payload: not a webhook envelope → null; a malformed item → an invalid event, the others still parsed", () => {
    expect(parseWebhook(null)).toBeNull();
    expect(parseWebhook({ hello: "world" })).toBeNull();
    expect(parseWebhook({ object: "whatsapp_business_account", entry: "nope" })).toBeNull();

    const batch = webhookBody(PNID, { senders: [ahmad], messages: [{ type: "text", text: { body: "no id" } }, messageItem(ahmad, text("ok"))] });
    const events = parseWebhook(batch);
    expect(events?.map((e) => e.kind)).toEqual(["invalid", "message"]);

    const missingText = webhookBody(PNID, { senders: [ahmad], messages: [messageItem(ahmad, { type: "text" })] });
    expect(parseWebhook(missingText)?.map((e) => e.kind)).toEqual(["invalid"]);
  });

  test("payload: other webhook fields are ignored", () => {
    const body = webhookBody(PNID, {});
    ((body.entry as Array<{ changes: Array<{ field: string }> }>)[0].changes[0]).field = "account_update";
    expect(parseWebhook(body)).toEqual([]);
  });

  describe("media ids (Part 3d)", () => {
    test("image with id + mime + caption → media {kind:'IMAGE', id, mimeType}; text = caption", () => {
      expect(one({ type: "image", image: { id: "m1", mime_type: "image/jpeg", sha256: "abc", caption: "هل هذه متاحة؟" } })).toMatchObject({
        contentType: "IMAGE",
        text: "هل هذه متاحة؟",
        media: { kind: "IMAGE", id: "m1", mimeType: "image/jpeg", sha256: "abc" },
      });
    });

    test("audio with id → media {kind:'AUDIO'}; audio without id → media null, still a message (no 500)", () => {
      expect(one({ type: "audio", audio: { id: "m4", mime_type: "audio/ogg; codecs=opus", voice: true } })).toMatchObject({
        contentType: "AUDIO",
        text: "",
        media: { kind: "AUDIO", id: "m4", mimeType: "audio/ogg; codecs=opus", sha256: null },
      });
      expect(one({ type: "audio", audio: { voice: true } })).toMatchObject({ kind: "message", contentType: "AUDIO", media: null });
      expect(one({ type: "image", image: { caption: "بدون رقم" } })).toMatchObject({ kind: "message", contentType: "IMAGE", text: "بدون رقم", media: null });
    });

    test("video/document/sticker → media null (3b placeholder unchanged)", () => {
      expect(one({ type: "video", video: { id: "m2", mime_type: "video/mp4" } })).toMatchObject({ contentType: "VIDEO", media: null });
      expect(one({ type: "document", document: { id: "m3", mime_type: "application/pdf" } })).toMatchObject({ contentType: "DOCUMENT", media: null });
      expect(one({ type: "sticker", sticker: { id: "m5", mime_type: "image/webp" } })).toMatchObject({ contentType: "STICKER", media: null });
    });
  });
});
