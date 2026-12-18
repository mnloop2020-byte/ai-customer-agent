import { describe, expect, test } from "vitest";
import { HomeSections } from "@/app/(app)/home-sections";
import type { HomeSummary } from "@/modules/home/summary";
import ar from "@/shared/i18n/messages/ar.json";
import { count, render } from "../helpers/render";

function summary(extra: Partial<HomeSummary> = {}): HomeSummary {
  return {
    firstName: "محمد",
    greeting: "morning",
    timeZone: "Asia/Riyadh",
    waitingTotal: 0,
    waiting: { needsYou: 0, awaitingReply: 0, dueToday: 0, pendingAppointments: 0, unanswered: 0 },
    todayAppointments: { items: [], total: 0 },
    agentWeek: { answered: 0, handedOff: 0, answeredWhileClosed: 0, hasEverRun: false },
    deals: null,
    ...extra,
  };
}

const busy = summary({
  waitingTotal: 9,
  waiting: { needsYou: 2, awaitingReply: 1, dueToday: 3, pendingAppointments: 4, unanswered: 5 },
});

describe("Home page sections", () => {
  test("all zeros: no waiting card, the all-clear line instead", () => {
    const html = render(<HomeSections summary={summary()} />);
    expect(html).toContain(ar.home.allClear);
    expect(html).not.toContain("/customers?needs=1");
  });

  test("each non-zero card opens the list it counts", () => {
    const html = render(<HomeSections summary={busy} />);
    for (const href of ["/customers?needs=1", "/customers?awaiting=1", "/customers?due=today", "/appointments", "/knowledge/unanswered"]) {
      expect(html).toContain(`href="${href}"`);
    }
    expect(html).not.toContain(ar.home.allClear);
  });

  test("a zero card is hidden while the others show", () => {
    const html = render(<HomeSections summary={summary({ waitingTotal: 2, waiting: { ...busy.waiting, needsYou: 2, awaitingReply: 0, dueToday: 0, pendingAppointments: 0, unanswered: 0 } })} />);
    expect(html).toContain('href="/customers?needs=1"');
    expect(html).not.toContain('href="/customers?awaiting=1"');
  });

  test("staff (deals: null) get no deals section and no amount", () => {
    const html = render(<HomeSections summary={busy} />);
    expect(html).not.toContain(ar.home.deals.title);
    expect(html).not.toMatch(/ر\.س|SAR/);
  });

  test("the owner sees closed and expected values", () => {
    const html = render(
      <HomeSections summary={summary({ deals: { closedCount: 2, closed: [{ currency: "SAR", amount: "12400.00" }], expected: [{ currency: "SAR", amount: "30000.00" }] } })} />,
    );
    expect(html).toContain(ar.home.deals.title);
    expect(html).toMatch(/12[,٬]400/);
    expect(html).toMatch(/30[,٬]000/);
  });

  test("a workspace without appointments has no today section; a clinic lists today's", () => {
    expect(render(<HomeSections summary={summary({ todayAppointments: null })} />)).not.toContain(ar.home.today.title);
    const html = render(
      <HomeSections
        summary={summary({
          todayAppointments: { items: [{ id: "a1", contactId: "k1", contactName: "سارة", service: "تنظيف", at: new Date("2026-12-14T07:30:00Z") }], total: 1 },
        })}
      />,
    );
    expect(html).toContain(ar.home.today.title);
    expect(count(html, "سارة")).toBe(1);
    expect(html).toContain("تنظيف");
  });

  test("the assistant's week shows its numbers, or a pointer to its settings before any run", () => {
    expect(render(<HomeSections summary={summary({ agentWeek: { answered: 46, handedOff: 6, answeredWhileClosed: 18, hasEverRun: true } })} />)).toMatch(/46[\s\S]*6[\s\S]*18/);
    expect(render(<HomeSections summary={summary()} />)).toContain('href="/settings/agent"');
  });

  test("a quiet week after earlier work shows zeros, not the set-up pointer", () => {
    const html = render(<HomeSections summary={summary({ agentWeek: { answered: 0, handedOff: 0, answeredWhileClosed: 0, hasEverRun: true } })} />);
    expect(html).not.toContain('href="/settings/agent"');
    expect(html).toContain(ar.home.agent.answered);
  });
});
