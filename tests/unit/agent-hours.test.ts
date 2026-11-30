import { describe, expect, test } from "vitest";
import { EMPTY_HOURS, openingHoursSchema, wallClock } from "@/modules/agent/hours";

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
