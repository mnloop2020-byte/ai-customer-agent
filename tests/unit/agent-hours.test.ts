import { describe, expect, test } from "vitest";
import {
  EMPTY_HOURS,
  closuresUntil,
  hasSchedule,
  isClosedForCustomer,
  isOpenAt,
  nextOpening,
  openingHoursSchema,
  wallClock,
  zonedInstant,
  type Closure,
  type Schedule,
} from "@/modules/agent/hours";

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

describe("isOpenAt (weekly hours)", () => {
  const weekly = (openingHours: typeof EMPTY_HOURS, timeZone: string): Schedule => ({
    openingHours,
    alwaysOpen: false,
    closures: [],
    timeZone,
  });
  // 2026-11-30 is a Monday. Riyadh is UTC+3 all year.
  const riyadh = (hhmm: string, date = "2026-11-30") => new Date(`${date}T${hhmm}:00+03:00`);
  const monday = week({ mon: [{ open: "09:00", close: "17:00" }] });

  test("inside, at open, at close (open ≤ t < close)", () => {
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("08:59"))).toBe(false);
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("09:00"))).toBe(true);
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("12:30"))).toBe(true);
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("16:59"))).toBe(true);
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("17:00"))).toBe(false);
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), riyadh("12:00", "2026-12-01"))).toBe(false); // Tuesday: closed
  });

  test("24:00 means the end of the day", () => {
    const late = week({ mon: [{ open: "18:00", close: "24:00" }] });
    expect(isOpenAt(weekly(late, "Asia/Riyadh"), riyadh("23:59"))).toBe(true);
    expect(isOpenAt(weekly(late, "Asia/Riyadh"), riyadh("00:00", "2026-12-01"))).toBe(false);
  });

  test("two periods: open in each, closed in the gap", () => {
    const split = week({ mon: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }] });
    expect(isOpenAt(weekly(split, "Asia/Riyadh"), riyadh("10:00"))).toBe(true);
    expect(isOpenAt(weekly(split, "Asia/Riyadh"), riyadh("14:00"))).toBe(false);
    expect(isOpenAt(weekly(split, "Asia/Riyadh"), riyadh("21:59"))).toBe(true);
  });

  test("uses the workspace's time zone, not the server's", () => {
    // 07:00 UTC = 10:00 in Riyadh (open) and 08:00 in London (closed).
    const instant = new Date("2026-11-30T07:00:00Z");
    expect(isOpenAt(weekly(monday, "Asia/Riyadh"), instant)).toBe(true);
    expect(isOpenAt(weekly(monday, "Europe/London"), instant)).toBe(false);
  });

  test("no hours set at all counts as open", () => {
    expect(isOpenAt(weekly(EMPTY_HOURS, "Asia/Riyadh"), riyadh("03:00"))).toBe(true);
  });
});

// ---- Part 4c: schedule (margin, holidays, next opening) ----

// Local Riyadh wall clock (UTC+3, no DST) → instant. 2026-12-17 is a Thursday.
const at = (local: string) => new Date(`${local}:00+03:00`);
const splitWeek = week({
  sun: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
  mon: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
  tue: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
  wed: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
  thu: [{ open: "09:00", close: "13:00" }, { open: "16:00", close: "22:00" }],
  sat: [{ open: "09:00", close: "13:00" }],
});
const eid: Closure = { name: "إجازة", startDate: "2026-12-19", endDate: "2026-12-20", note: "كل عام وأنتم بخير" };
const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  openingHours: splitWeek,
  alwaysOpen: false,
  closures: [],
  timeZone: "Asia/Riyadh",
  ...over,
});

describe("zonedInstant", () => {
  test("wall clock in a zone → instant", () => {
    expect(zonedInstant("Asia/Riyadh", 2026, 12, 17, 9, 0).toISOString()).toBe("2026-12-17T06:00:00.000Z");
    expect(zonedInstant("Europe/Berlin", 2027, 3, 29, 9, 0).toISOString()).toBe("2027-03-29T07:00:00.000Z"); // CEST
    expect(zonedInstant("Europe/Berlin", 2027, 3, 26, 9, 0).toISOString()).toBe("2027-03-26T08:00:00.000Z"); // CET
  });
});

describe("hasSchedule", () => {
  test("periods or alwaysOpen", () => {
    expect(hasSchedule(schedule())).toBe(true);
    expect(hasSchedule(schedule({ openingHours: EMPTY_HOURS, alwaysOpen: true }))).toBe(true);
    expect(hasSchedule(schedule({ openingHours: EMPTY_HOURS }))).toBe(false);
  });
});

describe("isClosedForCustomer / nextOpening", () => {
  test("split shift, 30-minute margin, gap, Thursday night → Saturday", () => {
    const s = schedule();
    expect(isClosedForCustomer(s, at("2026-12-17T12:00"))).toBe(false);
    expect(isClosedForCustomer(s, at("2026-12-17T12:29"))).toBe(false);
    expect(isClosedForCustomer(s, at("2026-12-17T12:30"))).toBe(true); // ends in exactly 30 min
    expect(isClosedForCustomer(s, at("2026-12-17T12:45"))).toBe(true);
    expect(nextOpening(s, at("2026-12-17T12:45"))).toEqual(at("2026-12-17T16:00"));
    expect(isClosedForCustomer(s, at("2026-12-17T14:00"))).toBe(true);
    expect(nextOpening(s, at("2026-12-17T14:00"))).toEqual(at("2026-12-17T16:00"));
    expect(isClosedForCustomer(s, at("2026-12-17T21:40"))).toBe(true);
    expect(nextOpening(s, at("2026-12-17T21:40"))).toEqual(at("2026-12-19T09:00"));
    expect(nextOpening(s, at("2026-12-17T23:00"))).toEqual(at("2026-12-19T09:00"));
  });

  test("a period ending 24:00 followed by one starting 00:00 is one run (no margin at midnight)", () => {
    const s = schedule({
      openingHours: week({ mon: [{ open: "18:00", close: "24:00" }], tue: [{ open: "00:00", close: "08:00" }] }),
    });
    // 2026-12-14 is a Monday.
    expect(isClosedForCustomer(s, at("2026-12-14T23:45"))).toBe(false);
    expect(isClosedForCustomer(s, at("2026-12-15T07:40"))).toBe(true);
  });

  test("the run is broken by a holiday on the next day", () => {
    const s = schedule({
      openingHours: week({ mon: [{ open: "18:00", close: "24:00" }], tue: [{ open: "00:00", close: "08:00" }] }),
      closures: [{ name: "x", startDate: "2026-12-15", endDate: "2026-12-15", note: null }],
    });
    expect(isClosedForCustomer(s, at("2026-12-14T23:45"))).toBe(true);
  });

  test("a holiday skips its days", () => {
    const s = schedule({ closures: [eid] });
    expect(nextOpening(s, at("2026-12-17T21:40"))).toEqual(at("2026-12-21T09:00"));
    expect(isClosedForCustomer(s, at("2026-12-19T10:00"))).toBe(true);
    expect(isOpenAt(s, at("2026-12-19T12:00"))).toBe(false);
    expect(closuresUntil(s, at("2026-12-17T21:40"), at("2026-12-21T09:00"))).toEqual([eid]);
  });

  test("alwaysOpen with a holiday", () => {
    const s = schedule({ openingHours: EMPTY_HOURS, alwaysOpen: true, closures: [eid] });
    expect(isClosedForCustomer(s, at("2026-12-18T23:50"))).toBe(false);
    expect(isClosedForCustomer(s, at("2026-12-19T10:00"))).toBe(true);
    expect(nextOpening(s, at("2026-12-19T10:00"))).toEqual(at("2026-12-21T00:00"));
  });

  test("nothing open within 60 days → null", () => {
    const s = schedule({ openingHours: EMPTY_HOURS, closures: [eid] });
    expect(hasSchedule(s)).toBe(false);
    expect(nextOpening(s, at("2026-12-17T21:40"))).toBeNull();
    const farAway = schedule({ openingHours: week({ sat: [{ open: "09:00", close: "13:00" }] }), closures: [
      { name: "a", startDate: "2026-12-18", endDate: "2027-01-17", note: null },
      { name: "b", startDate: "2027-01-18", endDate: "2027-02-17", note: null },
    ] });
    expect(nextOpening(farAway, at("2026-12-17T21:40"))).toBeNull();
  });

  test("a period of 30 minutes or less never counts as open", () => {
    const s = schedule({ openingHours: week({ thu: [{ open: "20:00", close: "20:30" }], sat: [{ open: "09:00", close: "13:00" }] }) });
    expect(isClosedForCustomer(s, at("2026-12-17T20:10"))).toBe(true);
    expect(nextOpening(s, at("2026-12-17T19:00"))).toEqual(at("2026-12-19T09:00"));
  });

  test("time zone of the workspace, not of the host", () => {
    // 2026-12-17T20:50Z = Thursday 23:50 in Riyadh.
    const now = new Date("2026-12-17T20:50:00Z");
    expect(isClosedForCustomer(schedule(), now)).toBe(true);
    expect(nextOpening(schedule(), now)?.toISOString()).toBe("2026-12-19T06:00:00.000Z");
  });

  test("DST: Friday evening in Berlin → Monday 09:00 CEST", () => {
    const weekdays = { open: "09:00", close: "17:00" };
    const s = schedule({
      timeZone: "Europe/Berlin",
      openingHours: week({ mon: [weekdays], tue: [weekdays], wed: [weekdays], thu: [weekdays], fri: [weekdays] }),
    });
    expect(nextOpening(s, new Date("2027-03-26T18:00:00Z"))?.toISOString()).toBe("2027-03-29T07:00:00.000Z");
  });
});

describe("isOpenAt (schedule)", () => {
  test("no margin; holiday closed; alwaysOpen; empty week open", () => {
    expect(isOpenAt(schedule(), at("2026-12-17T12:45"))).toBe(true);
    expect(isOpenAt(schedule(), at("2026-12-17T14:00"))).toBe(false);
    expect(isOpenAt(schedule({ openingHours: EMPTY_HOURS, alwaysOpen: true }), at("2026-12-17T03:00"))).toBe(true);
    expect(isOpenAt(schedule({ openingHours: EMPTY_HOURS }), at("2026-12-17T03:00"))).toBe(true);
    expect(isOpenAt(schedule({ openingHours: EMPTY_HOURS, closures: [eid] }), at("2026-12-19T03:00"))).toBe(false);
  });
});

describe("closuresUntil", () => {
  test("overlapping [today, until], sorted; past ones dropped; null → 60 days", () => {
    const past: Closure = { name: "p", startDate: "2026-12-01", endDate: "2026-12-10", note: null };
    const later: Closure = { name: "l", startDate: "2027-01-20", endDate: "2027-01-21", note: null };
    const far: Closure = { name: "f", startDate: "2027-03-01", endDate: "2027-03-02", note: null };
    const s = schedule({ closures: [later, far, eid, past] });
    expect(closuresUntil(s, at("2026-12-17T21:40"), at("2026-12-19T09:00"))).toEqual([eid]);
    expect(closuresUntil(s, at("2026-12-17T21:40"), null)).toEqual([eid, later]);
  });
});
