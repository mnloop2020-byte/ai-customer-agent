import { expect } from "vitest";

const EMAIL = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/;
/** 7+ digits (spaces, dashes and a leading + allowed) not glued to letters, so ids like "cmw6070012tg" do not count. */
const PHONE_DIGITS = /(?<![A-Za-z0-9])\+?\d(?:[\s-]?\d){6,}(?![A-Za-z0-9])/;

/**
 * Asserts that activity entries carry no personal data: no email-like or phone-like values,
 * and none of the given strings (names, note bodies, ...). Reused by the CRM tests of later tasks.
 */
export function expectNoPii(entries: Array<{ data: unknown }>, forbidden: string[] = []): void {
  for (const entry of entries) {
    const json = JSON.stringify(entry.data ?? null);
    expect(json, "activity data contains an email").not.toMatch(EMAIL);
    expect(json, "activity data contains a phone number").not.toMatch(PHONE_DIGITS);
    for (const value of forbidden) expect(json).not.toContain(value);
  }
}
