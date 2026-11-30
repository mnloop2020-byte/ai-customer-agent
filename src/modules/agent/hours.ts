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
