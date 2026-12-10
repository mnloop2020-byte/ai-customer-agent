import { z } from "zod";

// A workspace's weekly opening hours, in its own time zone (organization.timezone). Structured, not free
// text, so the agent can say "open now?" and Part 4 can act outside working hours.

export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type DayKey = (typeof DAY_KEYS)[number];
export type Period = { open: string; close: string };
export type OpeningHours = Record<DayKey, Period[]>;

export const EMPTY_HOURS: OpeningHours = { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "HH:MM" → minutes since midnight. */
export const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const period = z
  .object({
    open: z.string().regex(HH_MM),
    close: z.union([z.string().regex(HH_MM), z.literal("24:00")]),
  })
  .strict()
  // Overnight periods (close before open) are not supported in 5a.
  .refine((p) => minutesOf(p.open) < minutesOf(p.close));

const day = z
  .array(period)
  .max(2)
  .transform((periods) => [...periods].sort((a, b) => minutesOf(a.open) - minutesOf(b.open)))
  .refine((periods) => periods.every((p, i) => i === 0 || minutesOf(periods[i - 1].close) <= minutesOf(p.open)));

/** 0–2 non-overlapping periods per day (0 = closed); close may be "24:00". Stored sorted by opening time. */
export const openingHoursSchema: z.ZodType<OpeningHours, unknown> = z
  .object({ sun: day, mon: day, tue: day, wed: day, thu: day, fri: day, sat: day })
  .strict();

const WEEKDAY: Record<string, DayKey> = { Sun: "sun", Mon: "mon", Tue: "tue", Wed: "wed", Thu: "thu", Fri: "fri", Sat: "sat" };

/** Local weekday, time and date of `now` in `timeZone`. */
export function wallClock(
  timeZone: string,
  now: Date,
): { day: DayKey; hour: number; minute: number; year: number; month: number; date: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: WEEKDAY[get("weekday")],
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    year: Number(get("year")),
    month: Number(get("month")),
    date: Number(get("day")),
  };
}

/**
 * Whether the workspace is open at `now` (wall clock in `timeZone`): inside a period, open ≤ t < close, where
 * "24:00" is the end of the day. A week with no periods at all counts as open (hours were never set), so alerts
 * are not muted for a business that has not filled them in. Kept only until notifications move to `isOpenAt`.
 */
export function isOpenAtLegacy(hours: OpeningHours, timeZone: string, now: Date): boolean {
  if (DAY_KEYS.every((day) => hours[day].length === 0)) return true;
  return insidePeriod(hours, wallClock(timeZone, now));
}

function insidePeriod(hours: OpeningHours, clock: { day: DayKey; hour: number; minute: number }): boolean {
  const t = clock.hour * 60 + clock.minute;
  return hours[clock.day].some((p) => minutesOf(p.open) <= t && t < minutesOf(p.close));
}

// ---- Part 4c: schedule = weekly hours + "always open" + holidays, in the workspace's time zone ----

/** A closed date range (holiday). Dates are `YYYY-MM-DD`, inclusive, workspace-local. */
export type Closure = { name: string; startDate: string; endDate: string; note: string | null };
export type Schedule = { openingHours: OpeningHours; alwaysOpen: boolean; closures: Closure[]; timeZone: string };

/** The agent treats the last 30 minutes before a closing time as closed (no promise the team cannot keep). */
export const CLOSING_MARGIN_MIN = 30;
/** How far `nextOpening` (and the closures shown to the model) look ahead. */
export const SEARCH_DAYS = 60;

const MINUTE = 60_000;
const DAY_MS = 24 * 60 * MINUTE;

type LocalDate = { year: number; month: number; date: number };

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: LocalDate) => `${d.year}-${pad(d.month)}-${pad(d.date)}`;

/** Calendar arithmetic on a local date (no time zone involved). */
function addDays(d: LocalDate, days: number): LocalDate {
  const utc = new Date(Date.UTC(d.year, d.month - 1, d.date + days));
  return { year: utc.getUTCFullYear(), month: utc.getUTCMonth() + 1, date: utc.getUTCDate() };
}

const dayKeyOf = (d: LocalDate): DayKey => DAY_KEYS[new Date(Date.UTC(d.year, d.month - 1, d.date)).getUTCDay()];

/**
 * Wall clock in `timeZone` → instant. Guess the instant as if the wall clock were UTC, subtract the zone's offset
 * at that guess, then repeat once with the offset at the result (so a DST change between guess and result is
 * honoured). `hh` may be 24 (= 00:00 of the next day).
 */
export function zonedInstant(timeZone: string, y: number, m: number, d: number, hh: number, mm: number): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offsetAt = (t: number) => {
    const c = wallClock(timeZone, new Date(t));
    return Date.UTC(c.year, c.month - 1, c.date, c.hour, c.minute) - Math.floor(t / MINUTE) * MINUTE;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

const localDateOf = (timeZone: string, now: Date): LocalDate => {
  const c = wallClock(timeZone, now);
  return { year: c.year, month: c.month, date: c.date };
};

const hasPeriods = (hours: OpeningHours) => DAY_KEYS.some((day) => hours[day].length > 0);

/** The agent can only be turned on with a schedule: at least one period, or "always open". */
export const hasSchedule = (s: Schedule): boolean => s.alwaysOpen || hasPeriods(s.openingHours);

function isHoliday(s: Schedule, date: string): boolean {
  return s.closures.some((c) => c.startDate <= date && date <= c.endDate);
}

/**
 * Continuous open runs [start, end) over the local days `from`..`from + days - 1`: each non-holiday day's periods
 * (whole day when always open), merged when one ends exactly where the next begins (a "24:00" close followed by a
 * next-day "00:00" open is one run). Holidays break runs.
 */
function openRuns(s: Schedule, from: LocalDate, days: number): Array<{ start: number; end: number }> {
  const runs: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    if (isHoliday(s, isoDate(day))) continue;
    const periods = s.alwaysOpen ? [{ open: "00:00", close: "24:00" }] : s.openingHours[dayKeyOf(day)];
    for (const p of periods) {
      const at = (time: string) =>
        zonedInstant(s.timeZone, day.year, day.month, day.date, Number(time.slice(0, 2)), Number(time.slice(3, 5))).getTime();
      const start = at(p.open);
      const end = at(p.close);
      const last = runs[runs.length - 1];
      if (last && last.end === start) last.end = end;
      else runs.push({ start, end });
    }
  }
  return runs;
}

/**
 * Open for alerts (notifications): holiday → closed; always open → open; no periods → open (alerts are never muted
 * by missing data); else inside a period. No closing margin.
 */
export function isOpenAt(s: Schedule, now: Date): boolean {
  const clock = wallClock(s.timeZone, now);
  if (isHoliday(s, isoDate(clock))) return false;
  if (s.alwaysOpen || !hasPeriods(s.openingHours)) return true;
  return insidePeriod(s.openingHours, clock);
}

/**
 * Closed for the customer (what the agent may promise): holiday → closed; always open → open; outside every period
 * → closed; inside an open run that ends within 30 minutes → closed. No periods and not always open → open
 * (defensive: the agent cannot be on then).
 */
export function isClosedForCustomer(s: Schedule, now: Date): boolean {
  const today = localDateOf(s.timeZone, now);
  if (isHoliday(s, isoDate(today))) return true;
  if (s.alwaysOpen) return false;
  if (!hasPeriods(s.openingHours)) return false;
  const t = now.getTime();
  const run = openRuns(s, addDays(today, -1), 3).find((r) => r.start <= t && t < r.end);
  return !run || run.end - t <= CLOSING_MARGIN_MIN * MINUTE;
}

/**
 * The first instant after `now` at which the customer is no longer "closed": the start of the next open run longer
 * than the closing margin, on a non-holiday day. Null when none starts within 60 days.
 */
export function nextOpening(s: Schedule, now: Date): Date | null {
  if (!hasSchedule(s)) return null;
  const today = localDateOf(s.timeZone, now);
  const t = now.getTime();
  const limit = t + SEARCH_DAYS * DAY_MS;
  const run = openRuns(s, addDays(today, -1), SEARCH_DAYS + 2).find(
    (r) => r.start > t && r.start <= limit && r.end - r.start > CLOSING_MARGIN_MIN * MINUTE,
  );
  return run ? new Date(run.start) : null;
}

/** Closures overlapping the local dates [today, date of `until`] (`until` null → the next 60 days), by start. */
export function closuresUntil(s: Schedule, now: Date, until: Date | null): Closure[] {
  const today = localDateOf(s.timeZone, now);
  const from = isoDate(today);
  const to = isoDate(until ? localDateOf(s.timeZone, until) : addDays(today, SEARCH_DAYS));
  return s.closures
    .filter((c) => c.startDate <= to && c.endDate >= from)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}
