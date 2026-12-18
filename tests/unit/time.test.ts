import { describe, expect, test } from "vitest";
import { instantFromWallClock, startOfDayIn, startOfMonthIn } from "@/modules/crm/time";

describe("instantFromWallClock: what staff type is clinic time, not browser time", () => {
  test("17:00 in Riyadh (UTC+3) is 14:00 UTC, whatever zone the server or browser runs in", () => {
    expect(instantFromWallClock("Asia/Riyadh", "2026-11-29T17:00")?.toISOString()).toBe("2026-11-29T14:00:00.000Z");
  });

  test("the same typed time means a different instant in another workspace zone", () => {
    expect(instantFromWallClock("Europe/Istanbul", "2026-11-29T17:00")?.toISOString()).toBe("2026-11-29T14:00:00.000Z");
    expect(instantFromWallClock("Asia/Dubai", "2026-11-29T17:00")?.toISOString()).toBe("2026-11-29T13:00:00.000Z");
    expect(instantFromWallClock("UTC", "2026-11-29T17:00")?.toISOString()).toBe("2026-11-29T17:00:00.000Z");
  });

  test("daylight saving is applied for the typed date (New York: winter UTC−5, summer UTC−4)", () => {
    expect(instantFromWallClock("America/New_York", "2026-01-15T09:30")?.toISOString()).toBe("2026-01-15T14:30:00.000Z");
    expect(instantFromWallClock("America/New_York", "2026-07-15T09:30")?.toISOString()).toBe("2026-07-15T13:30:00.000Z");
  });

  test("seconds from browsers that send them are accepted", () => {
    expect(instantFromWallClock("Asia/Riyadh", "2026-11-29T17:00:00")?.toISOString()).toBe("2026-11-29T14:00:00.000Z");
  });

  test.each(["", "nope", "2026-11-29", "2026-11-29 17:00", "2026-02-30T10:00", "2026-11-29T24:00", "2026-11-29T17:00Z", "2026-11-29T17:00+03:00"])(
    "%j is not a wall-clock date and time → null",
    (value) => {
      expect(instantFromWallClock("Asia/Riyadh", value)).toBeNull();
    },
  );
});

describe("startOfDayIn / startOfMonthIn: today and this month are the workspace's, not the server's", () => {
  test("01:30 on Dec 15 in Riyadh: today started at local midnight (21:00 UTC the day before)", () => {
    expect(startOfDayIn("Asia/Riyadh", new Date("2026-12-14T22:30:00Z")).toISOString()).toBe("2026-12-14T21:00:00.000Z");
  });

  test("00:30 on Dec 1 in Riyadh is already December", () => {
    expect(startOfMonthIn("Asia/Riyadh", new Date("2026-11-30T21:30:00Z")).toISOString()).toBe("2026-11-30T21:00:00.000Z");
  });

  test("UTC+14 is already in January while UTC is still in December", () => {
    expect(startOfMonthIn("Pacific/Kiritimati", new Date("2026-12-31T10:30:00Z")).toISOString()).toBe("2026-12-31T10:00:00.000Z");
  });
});
