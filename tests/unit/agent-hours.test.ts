import { describe, expect, test } from "vitest";
import { EMPTY_HOURS, isOpenAt, openingHoursSchema, wallClock } from "@/modules/agent/hours";

const week = (overrides: Partial<typeof EMPTY_HOURS>) => ({ ...EMPTY_HOURS, ...overrides });
const ok = (value: unknown) => openingHoursSchema.safeParse(value).success;

describe("opening hours", () => {
  test("valid week with a closed day and a split day parses", () => {
    const value = week({
      sun: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
      mon: [{ open: "09:00", close: "21:00" }],
    });
    expect(openingHoursSchema.parse(value)).toEqual(value);
    expect(ok(EMPTY_HOURS)).toBe(true);
  });

  test("overlapping periods, close before open, bad HH:MM and 3 periods are rejected", () => {
    expect(ok(week({ sun: [{ open: "09:00", close: "14:00" }, { open: "13:00", close: "18:00" }] }))).toBe(false);
    expect(ok(week({ sun: [{ open: "16:00", close: "02:00" }] }))).toBe(false); // overnight: not in 5a
    expect(ok(week({ sun: [{ open: "09:00", close: "09:00" }] }))).toBe(false);
    expect(ok(week({ sun: [{ open: "9:00", close: "17:00" }] }))).toBe(false);
    expect(ok(week({ sun: [{ open: "09:60", close: "17:00" }] }))).toBe(false);
    expect(ok(week({ sun: [{ open: "25:00", close: "26:00" }] }))).toBe(false);
    const three = [
      { open: "08:00", close: "09:00" },
      { open: "10:00", close: "11:00" },
      { open: "12:00", close: "13:00" },
    ];
    expect(ok(week({ sun: three }))).toBe(false);
  });

  test("a missing day or an unknown key is rejected", () => {
    const missing: Record<string, unknown> = { ...EMPTY_HOURS };
    delete missing.sat;
    expect(ok(missing)).toBe(false);
    expect(ok({ ...EMPTY_HOURS, holiday: [] })).toBe(false);
    expect(ok(null)).toBe(false);
  });

  test("close 24:00 is allowed, open 24:00 is not", () => {
    expect(ok(week({ thu: [{ open: "18:00", close: "24:00" }] }))).toBe(true);
    expect(ok(week({ thu: [{ open: "24:00", close: "24:00" }] }))).toBe(false);
  });

  test("periods are stored in time order", () => {
    const parsed = openingHoursSchema.parse(week({ sun: [{ open: "16:00", close: "22:00" }, { open: "09:00", close: "13:00" }] }));
    expect(parsed.sun.map((p) => p.open)).toEqual(["09:00", "16:00"]);
  });
});

describe("wallClock", () => {
  test("gives Riyadh's day and time for a UTC instant", () => {
    expect(wallClock("Asia/Riyadh", new Date("2026-11-30T20:30:00Z"))).toEqual({
      day: "mon",
      hour: 23,
      minute: 30,
      year: 2026,
      month: 11,
      date: 30,
    });
  });

  test("crosses midnight into the next local day", () => {
    expect(wallClock("Asia/Riyadh", new Date("2026-11-29T22:15:00Z"))).toMatchObject({ day: "mon", hour: 1, minute: 15, date: 30 });
  });
});

describe("isOpenAt", () => {
  // 2026-11-30 is a Monday. Riyadh is UTC+3 all year.
  const riyadh = (hhmm: string, date = "2026-11-30") => new Date(`${date}T${hhmm}:00+03:00`);
  const monday = week({ mon: [{ open: "09:00", close: "17:00" }] });

  test("inside, at open, at close (open ≤ t < close)", () => {
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("08:59"))).toBe(false);
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("09:00"))).toBe(true);
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("12:30"))).toBe(true);
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("16:59"))).toBe(true);
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("17:00"))).toBe(false);
    expect(isOpenAt(monday, "Asia/Riyadh", riyadh("12:00", "2026-12-01"))).toBe(false); // Tuesday: closed
  });

  test("24:00 means the end of the day", () => {
    const late = week({ mon: [{ open: "18:00", close: "24:00" }] });
    expect(isOpenAt(late, "Asia/Riyadh", riyadh("23:59"))).toBe(true);
    expect(isOpenAt(late, "Asia/Riyadh", riyadh("00:00", "2026-12-01"))).toBe(false);
  });

  test("two periods: open in each, closed in the gap", () => {
    const split = week({ mon: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }] });
    expect(isOpenAt(split, "Asia/Riyadh", riyadh("10:00"))).toBe(true);
    expect(isOpenAt(split, "Asia/Riyadh", riyadh("14:00"))).toBe(false);
    expect(isOpenAt(split, "Asia/Riyadh", riyadh("21:59"))).toBe(true);
  });

  test("uses the workspace's time zone, not the server's", () => {
    // 07:00 UTC = 10:00 in Riyadh (open) and 08:00 in London (closed).
    const instant = new Date("2026-11-30T07:00:00Z");
    expect(isOpenAt(monday, "Asia/Riyadh", instant)).toBe(true);
    expect(isOpenAt(monday, "Europe/London", instant)).toBe(false);
  });

  test("no hours set at all counts as open", () => {
    expect(isOpenAt(EMPTY_HOURS, "Asia/Riyadh", riyadh("03:00"))).toBe(true);
  });
});
