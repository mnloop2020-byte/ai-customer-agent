import { describe, expect, test } from "vitest";
import { PendingCard } from "@/app/(app)/appointments/pending-card";
import type { AppointmentItem } from "@/modules/crm/appointments";
import type { AgentState } from "@/modules/messaging/staff";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { ConversationPane, type PaneConversation } from "@/shared/ui/chat/conversation-pane";
import { render } from "../helpers/render";

// Agent writes to the CRM: the handoff summary in the conversation banner, and the expired chip and call link on
// pending appointment requests. Rendered to HTML (no clicks).

const NOW = new Date("2026-12-07T12:00:00Z");

describe("conversation banner: the assistant's summary", () => {
  const pane = (agent: Partial<AgentState>, locale: "ar" | "en" = "ar") => {
    const conversation: PaneConversation = {
      conversationId: "c1",
      channel: "WEB_CHAT",
      messages: [],
      lastSeq: 0,
      windowOpenUntil: null,
      agent: { needsHuman: true, needsHumanReason: "CUSTOMER_REQUEST", agentPaused: true, arrivedClosed: false, handoffSummary: null, ...agent },
    };
    return render(<ConversationPane conversation={conversation} />, locale);
  };

  test("needs you + a summary → the label and the text isolated in <bdi>", () => {
    const html = pane({ handoffSummary: "يبغى يكلم موظف عن موعد التنظيف" });
    expect(html).toContain(ar.conversation.handoffSummary);
    expect(html).toContain("<bdi>يبغى يكلم موظف عن موعد التنظيف</bdi>");
    expect(pane({ handoffSummary: "Wants a cleaning" }, "en")).toContain(en.conversation.handoffSummary.replace("'", "&#x27;")); // HTML-escaped
  });

  test("no summary → no label", () => {
    expect(pane({})).not.toContain(ar.conversation.handoffSummary);
  });
});

describe("pending appointment card: expired chip and call link", () => {
  const item = (extra: Partial<AppointmentItem>): AppointmentItem => ({
    id: "a1",
    contactId: "k1",
    contactName: "سارة",
    service: "تنظيف",
    preferredTimeText: "الخميس العصر",
    status: "PENDING",
    confirmedFor: null,
    declineReason: null,
    source: "AGENT",
    decidedByName: null,
    decidedAt: null,
    createdAt: NOW,
    windowExpired: false,
    callbackPhone: null,
    contactPhone: null,
    ...extra,
  });
  const card = (extra: Partial<AppointmentItem>) => render(<PendingCard item={item(extra)} timeZone="Asia/Riyadh" now={NOW} />);

  test("windowExpired → the chip; otherwise none", () => {
    expect(card({ windowExpired: true })).toContain(ar.appointments.windowExpired);
    expect(card({})).not.toContain(ar.appointments.windowExpired);
  });

  test("the callback phone is preferred over the contact's phone, as a tel: link shown left-to-right", () => {
    const html = card({ callbackPhone: "+966501234567", contactPhone: "+966553334444" });
    expect(html).toContain('href="tel:+966501234567"');
    expect(html).not.toContain("+966553334444");
    expect(html).toContain('dir="ltr"');
    expect(html).toContain(ar.appointments.call);
    expect(card({ contactPhone: "+966553334444" })).toContain('href="tel:+966553334444"');
  });

  test("neither phone → «لا يوجد رقم», no link", () => {
    const html = card({});
    expect(html).toContain(ar.appointments.noPhone);
    expect(html).not.toContain("tel:");
  });
});
