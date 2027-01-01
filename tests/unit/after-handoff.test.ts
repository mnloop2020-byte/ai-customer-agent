import { describe, expect, it } from "vitest";
import { isHigher, reassureDueAt, staffPauseOver, stopsAgent } from "@/modules/agent/after-handoff";
import { EMPTY_HOURS, type Schedule } from "@/modules/agent/hours";

const NOW = new Date("2026-12-16T10:00:00+03:00"); // a Wednesday
const before = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3600_000;

describe("isHigher", () => {
  it("ranks unknown/error below a request for a person, and that below medical/complaint", () => {
    expect(isHigher("CUSTOMER_REQUEST", "AGENT_UNKNOWN")).toBe(true);
    expect(isHigher("NON_TEXT", "AGENT_ERROR")).toBe(true);
    expect(isHigher("MEDICAL", "CUSTOMER_REQUEST")).toBe(true);
    expect(isHigher("COMPLAINT", "NON_TEXT")).toBe(true);
    expect(isHigher("AGENT_UNKNOWN", "CUSTOMER_REQUEST")).toBe(false);
    expect(isHigher("CUSTOMER_REQUEST", "MEDICAL")).toBe(false);
  });
  it("an equal reason is not higher; the first reason always is", () => {
    expect(isHigher("AGENT_ERROR", "AGENT_UNKNOWN")).toBe(false);
    expect(isHigher("COMPLAINT", "MEDICAL")).toBe(false);
    expect(isHigher("AGENT_UNKNOWN", null)).toBe(true);
  });
});

describe("stopsAgent", () => {
  it("only medical and complaint", () => {
    const all = ["AGENT_UNKNOWN", "AGENT_ERROR", "CUSTOMER_REQUEST", "NON_TEXT", "MEDICAL", "COMPLAINT"] as const;
    expect(all.filter(stopsAgent)).toEqual(["MEDICAL", "COMPLAINT"]);
  });
});

describe("staffPauseOver", () => {
  it("ends exactly 24 hours after the last staff message", () => {
    expect(staffPauseOver(before(24 * HOUR - 1), NOW)).toBe(false);
    expect(staffPauseOver(before(24 * HOUR), NOW)).toBe(true);
  });
  it("never ends without a staff message", () => {
    expect(staffPauseOver(null, NOW)).toBe(false);
  });
});

describe("reassureDueAt", () => {
  const schedule: Schedule = {
    openingHours: { ...EMPTY_HOURS, wed: [{ open: "09:00", close: "19:00" }], thu: [{ open: "09:00", close: "19:00" }] },
    alwaysOpen: false,
    closures: [],
    timeZone: "Asia/Riyadh",
  };
  it("open: 10 minutes later", () => {
    expect(reassureDueAt(schedule, NOW)).toEqual(new Date("2026-12-16T10:10:00+03:00"));
  });
  it("closed, also in the last 30 minutes: 60 minutes after the next opening", () => {
    const due = new Date("2026-12-17T10:00:00+03:00");
    expect(reassureDueAt(schedule, new Date("2026-12-16T23:00:00+03:00"))).toEqual(due);
    expect(reassureDueAt(schedule, new Date("2026-12-16T18:40:00+03:00"))).toEqual(due);
  });
  it("closed with no opening ahead: never", () => {
    const closures = [{ name: "x", startDate: "2026-12-01", endDate: "2027-12-31", note: null }];
    expect(reassureDueAt({ ...schedule, closures }, NOW)).toBeNull();
  });
});
