import { describe, expect, test } from "vitest";
import { faqTitleFrom, normalizePriceInput } from "@/modules/agent/input";

describe("normalizePriceInput (catalog form)", () => {
  test.each([
    ["800", "800"],
    ["٨٠٠", "800"],
    ["۸۰۰", "800"],
    ["1,500", "1500"],
    ["١٬٥٠٠", "1500"],
    ["1 500", "1500"],
    ["12٫5", "12.5"],
    ["1,500.50", "1500.50"],
    ["  350 ", "350"],
    ["", ""],
  ])("%s → %s", (input, expected) => {
    expect(normalizePriceInput(input)).toBe(expected);
  });

  test.each(["99,5", "1,50", "1,5000", "12 5"])("%s is ambiguous → null (never a silent 10x price)", (input) => {
    expect(normalizePriceInput(input)).toBeNull();
  });
});

describe("faqTitleFrom (answering an unanswered question)", () => {
  test("keeps short questions and cuts long ones to the FAQ title limit by code point", () => {
    expect(faqTitleFrom("هل يوجد مواقف؟")).toBe("هل يوجد مواقف؟");
    const long = "س".repeat(300);
    expect(Array.from(faqTitleFrom(long))).toHaveLength(200);
    expect(Array.from(faqTitleFrom("😀".repeat(250)))).toHaveLength(200);
  });
});
