import { describe, expect, test } from "vitest";
import { customerAmounts, phonesIn } from "@/modules/agent/customer-numbers";

const has = (text: string, amount: number) => customerAmounts([text]).has(amount);

describe("customerAmounts", () => {
  test("a number with a thousand word counts as the full amount and as itself", () => {
    const amounts = customerAmounts(["ميزانيتي 800 ألف"]);
    expect(amounts.has(800000)).toBe(true);
    expect(amounts.has(800)).toBe(true);
  });

  test("Arabic multiplier words, with and without a space, in every spelling", () => {
    expect(has("1.5 مليون", 1500000)).toBe(true);
    expect(has("٨٠٠ الف", 800000)).toBe(true);
    expect(has("2 ملايين", 2000000)).toBe(true);
    expect(has("60 آلاف", 60000)).toBe(true);
    expect(has("ميزانيتي 800ألف", 800000)).toBe(true);
  });

  test("Latin k / m / million, any case", () => {
    expect(has("800k", 800000)).toBe(true);
    expect(has("800K", 800000)).toBe(true);
    expect(has("3 million", 3000000)).toBe(true);
    expect(has("3m", 3000000)).toBe(true);
    expect(has("3M", 3000000)).toBe(true);
  });

  test("thousands separators", () => {
    expect(has("1,200,000", 1200000)).toBe(true);
  });

  test("a dot before three digits is a thousands separator, as in Turkey", () => {
    expect(customerAmounts(["ميزانيتي 45.000 ليرة"])).toEqual(new Set([45000]));
    expect(has("1.250.000 TL", 1250000)).toBe(true);
    expect(has("99.50", 99.5)).toBe(true);
  });

  test("before a multiplier word the dot is a decimal point", () => {
    expect(has("1.250 مليون", 1250000)).toBe(true);
    expect(has("1.250 مليون", 1250000000)).toBe(false);
  });

  test("a Latin letter that starts a word is not a multiplier", () => {
    expect(has("3 meters", 3000000)).toBe(false);
    expect(has("800 kids", 800000)).toBe(false);
  });
});

describe("phonesIn", () => {
  test("a local Saudi number becomes E.164", () => {
    expect(phonesIn(["رقمي 0501234567"], "SA")).toEqual(new Set(["+966501234567"]));
  });

  test("Arabic-Indic digits with spaces are the same number", () => {
    expect(phonesIn(["٠٥٠ ١٢٣ ٤٥٦٧"], "SA")).toEqual(new Set(["+966501234567"]));
  });

  test("an international number with spaces", () => {
    expect(phonesIn(["+971 50 123 4567"], "SA")).toEqual(new Set(["+971501234567"]));
  });

  test("small numbers in a sentence are not phones", () => {
    expect(phonesIn(["عندي 3 أطفال وأبي موعد 5"], "SA")).toEqual(new Set());
  });
});
