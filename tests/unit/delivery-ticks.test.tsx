import { describe, expect, test } from "vitest";
import type { MessageContentType, MessageStatus } from "@/generated/prisma/enums";
import ar from "@/shared/i18n/messages/ar.json";
import { DeliveryTicks } from "@/shared/ui/chat/delivery-ticks";
import { MessageList } from "@/shared/ui/chat/message-list";
import type { ChatMessage } from "@/shared/ui/chat/polling";
import { count, render } from "../helpers/render";

let seq = 0;
const msg = (over: Partial<ChatMessage> = {}): ChatMessage => {
  seq += 1;
  return {
    id: `m${seq}`,
    seq,
    direction: "OUTBOUND",
    senderType: "USER",
    senderName: "أحمد",
    body: `رد ${seq}`,
    status: "SENT",
    clientMessageId: null,
    createdAt: new Date("2026-12-07T11:00:00Z"),
    contentType: "TEXT",
    failureCode: null,
    ...over,
  };
};

const list = (messages: ChatMessage[], channel: "WEB_CHAT" | "WHATSAPP", onRetryFailed?: (id: string) => void) =>
  render(
    <MessageList messages={messages} own="OUTBOUND" ownLabel="أنت" aiLabel="الـAgent" onRetry={() => {}} channel={channel} onRetryFailed={onRetryFailed} />,
  );

describe("delivery ticks", () => {
  test("ticks: each status renders its icon and label; Web Chat messages show none", () => {
    const statuses: MessageStatus[] = ["PENDING", "SENT", "DELIVERED", "READ", "FAILED"];
    for (const status of statuses) {
      const html = render(<DeliveryTicks status={status} />);
      expect(html).toContain(`data-tick="${status}"`);
      expect(html).toContain(ar.chat.ticks[status as keyof typeof ar.chat.ticks]);
    }
    expect(render(<DeliveryTicks status="READ" />)).toContain("text-read"); // blue
    expect(render(<DeliveryTicks status="DELIVERED" />)).not.toContain("text-read"); // grey
    expect(render(<DeliveryTicks status="RECEIVED" />)).toBe(""); // a customer's message has no ticks

    const outbound = [msg({ status: "DELIVERED" }), msg({ senderType: "AI", senderName: null, status: "READ" })];
    expect(count(list(outbound, "WHATSAPP"), "data-tick=")).toBe(2);
    expect(count(list(outbound, "WEB_CHAT"), "data-tick=")).toBe(0);
    const inbound = [msg({ direction: "INBOUND", senderType: "CONTACT", status: "RECEIVED" })];
    expect(count(list(inbound, "WHATSAPP"), "data-tick=")).toBe(0);
  });

  test("non-text bubble shows the label and the caption", () => {
    const customer = (contentType: MessageContentType, body: string) =>
      msg({ direction: "INBOUND", senderType: "CONTACT", senderName: "سارة", status: "RECEIVED", contentType, body });
    const html = list([customer("AUDIO", ""), customer("IMAGE", "هل هذي متوفرة؟")], "WHATSAPP");
    expect(html).toContain(ar.chat.contentType.AUDIO);
    expect(html).toContain(ar.chat.contentType.IMAGE);
    expect(html).toContain("<bdi>هل هذي متوفرة؟</bdi>");
    expect(count(list([customer("TEXT", "مرحبا")], "WHATSAPP"), ar.chat.contentType.AUDIO)).toBe(0);
  });

  test("failed staff message shows retry; failed agent message does not", () => {
    const failed = [
      msg({ status: "FAILED", failureCode: "131026" }),
      msg({ senderType: "AI", senderName: null, status: "FAILED", failureCode: "WINDOW_CLOSED" }),
    ];
    const html = list(failed, "WHATSAPP", () => {});
    expect(count(html, `data-tick="FAILED"`)).toBe(2);
    expect(count(html, `>${ar.chat.retry}<`)).toBe(1);
    expect(count(list(failed, "WHATSAPP"), `>${ar.chat.retry}<`)).toBe(0); // no retry while the window is closed
  });
});
