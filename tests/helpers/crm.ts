import { expect } from "vitest";

const EMAIL = /[^\s@"]+@[^\s@"]+\.[^\s@"]+/;
/** 7+ digits (spaces, dashes and a leading + allowed) not glued to letters, so ids like "cmw6070012tg" do not count. */
const PHONE_DIGITS = /(?<![A-Za-z0-9])\+?\d(?:[\s-]?\d){6,}(?![A-Za-z0-9])/;
/** UUIDs are ids, not phones: "62e79fac-3967-4631-…" would otherwise read as an 8-digit number. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * Asserts that activity entries carry no personal data: no email-like or phone-like values,
 * and none of the given strings (names, note bodies, ...). Reused by the CRM tests of later tasks.
 */
export function expectNoPii(entries: Array<{ data: unknown }>, forbidden: string[] = []): void {
  for (const entry of entries) {
    // Arabic-Indic (٠-٩) and Persian (۰-۹) digits as ASCII, so "٠٥٥…" is caught like "055…".
    const json = JSON.stringify(entry.data ?? null)
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
    expect(json, "activity data contains an email").not.toMatch(EMAIL);
    expect(json.replace(UUID, "<uuid>"), "activity data contains a phone number").not.toMatch(PHONE_DIGITS);
    for (const value of forbidden) expect(json).not.toContain(value);
  }
}
