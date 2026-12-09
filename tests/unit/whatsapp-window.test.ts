import { describe, expect, test } from "vitest";
import { isWindowOpen, windowOpenUntil } from "@/modules/whatsapp/window";

describe("24-hour customer service window", () => {
  test("window: open at +23h54m, closed at +23h56m, null lastInboundAt → closed", () => {
    const last = new Date("2026-12-06T10:00:00Z");
    const at = (h: number, m: number) => new Date(last.getTime() + (h * 60 + m) * 60_000);
    expect(isWindowOpen(last, at(0, 0))).toBe(true);
    expect(isWindowOpen(last, at(23, 54))).toBe(true);
    expect(isWindowOpen(last, at(23, 56))).toBe(false);
    expect(isWindowOpen(last, at(30, 0))).toBe(false);
    expect(isWindowOpen(null, at(0, 0))).toBe(false);
    expect(windowOpenUntil(last)).toEqual(at(23, 55));
    expect(windowOpenUntil(null)).toBeNull();
  });
});
