import { describe, expect, test } from "vitest";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { MessageList } from "@/shared/ui/chat/message-list";
import { applyMedia, type ChatMessage, type MediaView } from "@/shared/ui/chat/polling";
import { render } from "../helpers/render";

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "m1",
  seq: 1,
  direction: "INBOUND",
  senderType: "CONTACT",
  senderName: "سارة",
  body: "",
  status: "RECEIVED",
  clientMessageId: null,
  createdAt: new Date("2026-12-07T11:00:00Z"),
  contentType: "AUDIO",
  failureCode: null,
  ...over,
});
const media = (over: Partial<MediaView> = {}): MediaView => ({ status: "STORED", transcriptStatus: "DONE", transcript: "عندكم شقة؟", mimeType: "audio/ogg", ...over });
const list = (m: ChatMessage, locale: "ar" | "en" = "ar") =>
  render(<MessageList messages={[m]} own="OUTBOUND" ownLabel="أنت" aiLabel="الـAgent" onRetry={() => {}} channel="WHATSAPP" />, locale);

describe("media in message bubbles", () => {
  test("message-list: image renders <img> with /api/media/<id>; audio renders <audio> + transcript + label", () => {
    const image = list(msg({ id: "img1", contentType: "IMAGE", body: "هذي؟", media: media({ transcriptStatus: "NONE", transcript: null, mimeType: "image/jpeg" }) }));
    expect(image).toContain('src="/api/media/img1"');
    expect(image).toContain('loading="lazy"');
    expect(image).toContain('href="/api/media/img1"');
    expect(image).toContain('target="_blank"');
    expect(image).toContain("هذي؟");

    const audio = list(msg({ id: "ogg1", media: media() }));
    expect(audio).toContain("<audio");
    expect(audio).toContain('src="/api/media/ogg1"');
    expect(audio).toContain('preload="none"');
    expect(audio).toContain("<bdi>عندكم شقة؟</bdi>");
    expect(audio).toContain(ar.chat.media.autoTranscript);
  });

  test("message-list: PENDING / transcribing / failed states show their labels (ar and en)", () => {
    for (const [locale, t] of [["ar", ar.chat.media], ["en", en.chat.media]] as const) {
      const downloading = list(msg({ media: media({ status: "PENDING", transcriptStatus: "PENDING", transcript: null }) }), locale);
      expect(downloading).toContain(t.downloading);
      expect(downloading).not.toContain("<audio");

      const transcribing = list(msg({ media: media({ transcriptStatus: "PENDING", transcript: null }) }), locale);
      expect(transcribing).toContain("<audio");
      expect(transcribing).toContain(t.transcribing);

      for (const status of ["FAILED", "TOO_LARGE"] as const) {
        expect(list(msg({ media: media({ status, transcriptStatus: "FAILED", transcript: null }) }), locale)).toContain(t.failed);
      }
      const off = list(msg({ media: media({ transcriptStatus: "OFF", transcript: null }) }), locale);
      expect(off).toContain("<audio");
      expect(off).not.toContain(t.autoTranscript);
    }
  });

  test("message-list: a message without media (3b placeholder) renders as before", () => {
    const html = list(msg({ contentType: "VIDEO" }));
    expect(html).toContain(ar.chat.contentType.VIDEO);
    expect(html).not.toContain("/api/media/");
  });
});

describe("applyMedia", () => {
  test("patches shown messages by id; unknown ids ignored; nothing changed → same array", () => {
    const current = [msg({ id: "a", media: media({ status: "PENDING", transcriptStatus: "PENDING", transcript: null }) }), msg({ id: "b", contentType: "TEXT", body: "x" })];
    const next = applyMedia(current, [{ id: "a", media: media() }, { id: "zz", media: media() }]);
    expect(next[0].media).toEqual(media());
    expect(next[1]).toBe(current[1]);
    expect(applyMedia(next, [{ id: "a", media: media() }])).toBe(next);
  });
});
