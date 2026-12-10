import { describe, expect, test } from "vitest";
import { AgentEntry } from "@/app/(app)/settings/agent/agent-entry";
import { ClosuresList } from "@/app/(app)/settings/agent/closures-list";
import { ScheduleFields } from "@/app/(app)/settings/agent/schedule-fields";
import { InboxRow } from "@/app/(app)/inbox/inbox-row";
import { EMPTY_HOURS } from "@/modules/agent/hours";
import type { InboxItem } from "@/modules/inbox/list";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { count, render } from "../helpers/render";

// Part 4c screens, rendered to HTML (no clicks: add/delete are checked in the browser).

const noop = () => {};
const NOW = new Date("2026-12-07T12:00:00Z");

function item(extra: Partial<InboxItem>): InboxItem {
  return {
    conversationId: "c1",
    contactId: "k1",
    contactName: "سارة",
    webVisitor: false,
    channel: "WHATSAPP",
    preview: null,
    unreadCount: 0,
    awaitingReply: true,
    needsHuman: true,
    needsHumanReason: "CUSTOMER_REQUEST",
    agentPaused: true,
    lastMessageAt: NOW,
    inView: true,
    arrivedClosed: false,
    windowExpired: false,
    ...extra,
  };
}

describe("inbox row chips", () => {
  test("«وصل خارج الدوام» and «انتهت المهلة» only when flagged (ar and en)", () => {
    const row = (extra: Partial<InboxItem>, locale: "ar" | "en" = "ar") =>
      render(<InboxRow item={item(extra)} href="/inbox/c1" open={false} now={NOW} />, locale);
    expect(row({})).not.toContain(ar.inbox.arrivedClosed);
    expect(row({})).not.toContain(ar.inbox.windowExpired);
    expect(row({ arrivedClosed: true })).toContain(ar.inbox.arrivedClosed);
    expect(row({ windowExpired: true })).toContain(ar.inbox.windowExpired);
    expect(row({ arrivedClosed: true, windowExpired: true }, "en")).toContain(en.inbox.arrivedClosed);
    expect(row({ arrivedClosed: true, windowExpired: true }, "en")).toContain(en.inbox.windowExpired);
  });
});

describe("always open", () => {
  test("on: the switch is checked and the week grid is hidden; off: the grid is shown", () => {
    const on = render(<ScheduleFields openingHours={EMPTY_HOURS} alwaysOpen onHoursChange={noop} onAlwaysOpenChange={noop} />);
    expect(on).toContain(ar.agentSettings.alwaysOpen);
    expect(on).toContain('aria-checked="true"');
    expect(on).not.toContain(ar.agentSettings.days.sun);
    const off = render(<ScheduleFields openingHours={EMPTY_HOURS} alwaysOpen={false} onHoursChange={noop} onAlwaysOpenChange={noop} />);
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain(ar.agentSettings.days.sun);
  });
});

describe("holidays list", () => {
  const closure = (id: string, name: string, past: boolean, note: string | null = null) => ({
    id,
    name,
    startDate: "2026-12-19",
    endDate: "2026-12-20",
    note,
    past,
  });

  test("upcoming listed with their note and a delete button; past ones folded under a count; empty text", () => {
    const html = render(
      <ClosuresList
        closures={[closure("a", "إجازة قديمة", true), closure("b", "إجازة عيد الفطر", false, "كل عام وأنتم بخير")]}
        onDelete={noop}
        pending={false}
      />,
    );
    expect(html).toContain("إجازة عيد الفطر");
    expect(html).toContain("كل عام وأنتم بخير");
    expect(html).toContain("<details");
    expect(html.indexOf("إجازة قديمة")).toBeGreaterThan(html.indexOf("<details"));
    expect(count(html, ar.agentSettings.holidays.delete)).toBe(2);
    expect(render(<ClosuresList closures={[]} onDelete={noop} pending={false} />)).toContain(ar.agentSettings.holidays.empty);
  });
});

describe("playground reply", () => {
  const result = (closedNow: boolean) => ({ outcome: "HANDOFF" as const, reply: "نص", sources: [], closedNow });

  test("a closed note above the reply only when closed now", () => {
    expect(render(<AgentEntry body="نص" result={result(true)} />)).toContain(ar.agentReplies.closedPreview);
    expect(render(<AgentEntry body="نص" result={result(false)} />)).not.toContain(ar.agentReplies.closedPreview);
  });
});
