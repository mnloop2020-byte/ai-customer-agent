import { describe, expect, test } from "vitest";
import { instantFromWallClock } from "@/modules/crm/time";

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
