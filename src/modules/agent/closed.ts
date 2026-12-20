import { closuresUntil, isClosedForCustomer, nextOpening, wallClock, type Schedule } from "@/modules/agent/hours";
import { appointmentCopy, closedCopy } from "@/modules/agent/replies";
import type { Locale } from "@/shared/i18n/config";

// What the customer receives while the business is closed for them (Part 4c, spec §5.3–§5.4.1). Every promise
// and every time is written here by code, never by the model: the next opening comes from the schedule, and on
// WhatsApp a reply that the 24-hour window would make impossible is never promised ("expired" texts).

export type ClosedKind = "handoff" | "medical" | "complaint" | "unknown" | "ack";

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;
/** On WhatsApp the team needs at least this long after opening, before the window closes, to reply. */
const REPLY_TIME_MS = 60 * MINUTE;

/** The customer's language from their latest message: any Arabic letter → ar; else any Latin letter → en. */
export function customerLocale(text: string, fallback: Locale): Locale {
  if (/(?=\p{L})\p{Script=Arabic}/u.test(text)) return "ar";
  if (/(?=\p{L})\p{Script=Latin}/u.test(text)) return "en";
  return fallback;
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

const dayNumber = (c: { year: number; month: number; date: number }) => Date.UTC(c.year, c.month - 1, c.date) / DAY_MS;

/**
 * "اليوم الساعة 4:00 مساءً" / "بكرة…" / "يوم السبت…" (within 6 days) / "يوم 3 أبريل…" — in the workspace's time
 * zone. Gregorian month names and the 12-hour clock come from i18n; digits are always Latin.
 */
export function formatWhen(at: Date, now: Date, timeZone: string, locale: Locale): string {
  const copy = closedCopy(locale);
  const target = wallClock(timeZone, at);
  const days = dayNumber(target) - dayNumber(wallClock(timeZone, now));
  const hour12 = target.hour % 12 === 0 ? 12 : target.hour % 12;
  const time = fill(copy.time, {
    hm: `${hour12}:${String(target.minute).padStart(2, "0")}`,
    period: target.hour < 12 ? copy.am : copy.pm,
  });
  const weekday = copy.weekdays[new Date(Date.UTC(target.year, target.month - 1, target.date)).getUTCDay()];
  if (days <= 0) return fill(copy.when.today, { time });
  if (days === 1) return fill(copy.when.tomorrow, { time });
  if (days <= 6) return fill(copy.when.weekday, { weekday, time });
  return fill(copy.when.date, { day: String(target.date), month: copy.months[target.month - 1], time });
}

const dayMonth = (iso: string, locale: Locale) => {
  const copy = closedCopy(locale);
  return fill(copy.dayMonth, { day: String(Number(iso.slice(8, 10))), month: copy.months[Number(iso.slice(5, 7)) - 1] });
};

/**
 * WhatsApp only: the 24-hour window closes before the team can reply (next opening + 1 h), or there is no next
 * opening at all. Web Chat (`windowEndsAt` null) has no window, so never.
 */
export function windowExpiresFirst(next: Date | null, windowEndsAt: Date | null): boolean {
  if (windowEndsAt === null) return false;
  return next === null || next.getTime() + REPLY_TIME_MS > windowEndsAt.getTime();
}

/**
 * The line appended to an ANSWERED reply when an appointment request was recorded (spec §3, Appointment rule 2).
 * Open → the team will contact you; closed (incl. the last 30 minutes and holidays) → with the next opening;
 * WhatsApp window closing first → "message us {when}" and `windowExpired` for the request. No emergency line.
 */
export function appointmentLine(input: { schedule: Schedule; now: Date; locale: Locale; windowEndsAt: Date | null }): {
  text: string;
  windowExpired: boolean;
} {
  const { schedule, now, locale } = input;
  const copy = appointmentCopy(locale);
  if (!isClosedForCustomer(schedule, now)) return { text: copy.open, windowExpired: false };
  const next = nextOpening(schedule, now);
  const when = next ? formatWhen(next, now, schedule.timeZone, locale) : closedCopy(locale).whenFallback;
  const windowExpired = windowExpiresFirst(next, input.windowEndsAt);
  return { text: fill(windowExpired ? copy.expired : copy.closed, { when }), windowExpired };
}

export type ClosedTextInput = {
  kind: ClosedKind;
  schedule: Schedule;
  now: Date;
  locale: Locale;
  /** A clinic: every closed text ends with the emergency line. */
  clinic: boolean;
  /** WhatsApp: when the 24-hour window closes (last inbound + 24 h); null on Web Chat (no window). */
  windowEndsAt: Date | null;
  /** A closed notice was already sent in this closed stretch (closedNoticeUntil > now). */
  noticeActive: boolean;
};

/**
 * The fixed text for a closed case, and the instant until which it counts as this stretch's notice
 * (`closedNoticeUntil` = next opening, or now + 24 h when there is none). Null only for "ack" when a notice is
 * already active (nothing to send).
 */
export function closedText(input: ClosedTextInput): { text: string; noticeUntil: Date } | null {
  const { kind, schedule, now, locale } = input;
  if (kind === "ack" && input.noticeActive) return null;
  const copy = closedCopy(locale);
  const next = nextOpening(schedule, now);
  const noticeUntil = next ?? new Date(now.getTime() + DAY_MS);
  const expired = windowExpiresFirst(next, input.windowEndsAt);
  const when = next ? formatWhen(next, now, schedule.timeZone, locale) : copy.whenFallback;
  const emergency = input.clinic || kind === "medical" ? [copy.emergency] : [];

  if (kind === "unknown" && input.noticeActive) {
    return { text: [expired ? copy.expiredUnknownAgain : copy.unknownAgain, ...emergency].join(" "), noticeUntil };
  }

  const holiday = closuresUntil(schedule, now, next)[0];
  const holidayLine = holiday
    ? [
        holiday.startDate === holiday.endDate
          ? fill(copy.holidayOneDay, { name: holiday.name, date: dayMonth(holiday.startDate, locale) })
          : fill(copy.holiday, { name: holiday.name, start: dayMonth(holiday.startDate, locale), end: dayMonth(holiday.endDate, locale) }),
        // The owner's note: a full stop when it ends in a letter or digit, so the next sentence does not run on.
        ...(holiday.note ? [/[\p{L}\p{N}]$/u.test(holiday.note) ? `${holiday.note}.` : holiday.note] : []),
      ]
    : [];

  const main = expired
    ? {
        handoff: [copy.expiredHandoff],
        medical: [copy.expiredHandoff],
        complaint: [copy.complaintApology, copy.expiredHandoff],
        unknown: [copy.expiredUnknown],
        ack: [copy.expiredAck],
      }[kind]
    : [copy[kind]];

  const text = [...holidayLine, ...main.map((t) => fill(t, { when })), ...emergency].join(" ");
  return { text, noticeUntil };
}

/**
 * Which closed text replaces a reply that is not ANSWERED: a handoff keeps its reason (request, medical,
 * complaint); UNKNOWN, GUARD_BLOCKED and FAILED are "unknown" (the agent keeps answering at night).
 */
export function closedKindOf(
  outcome: "UNKNOWN" | "HANDOFF" | "GUARD_BLOCKED" | "FAILED",
  handoffReason: "CUSTOMER_REQUEST" | "MEDICAL" | "COMPLAINT" | undefined,
): ClosedKind {
  if (outcome !== "HANDOFF") return "unknown";
  return handoffReason === "MEDICAL" ? "medical" : handoffReason === "COMPLAINT" ? "complaint" : "handoff";
}
