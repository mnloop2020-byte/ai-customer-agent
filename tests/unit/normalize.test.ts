import { describe, expect, test } from "vitest";
import { normalizeEmail, normalizePhone, normalizeQuery, toSearchText } from "@/modules/crm/normalize";

describe("normalizePhone", () => {
  test.each(["0551234567", "+966 55 123 4567", "00966551234567", "966551234567", "٠٥٥١٢٣٤٥٦٧", "055-123-4567", "۰۵۵۱۲۳۴۵۶۷"])(
    "%s → +966551234567 in a Saudi workspace",
    (raw) => {
      expect(normalizePhone(raw, "SA")).toBe("+966551234567");
    },
  );

  // libphonenumber reads "ext 12" as an extension and letters as a keypad word (1-800-FLOWERS);
  // Gulf mobiles have neither, so any letter means a typo and the number is refused.
  test.each(["0551234567 ext 12", "0551234567x12", "055123abc4567", "05512345٦٧ب", "055-FLOWERS"])(
    "%s (letters) → null",
    (raw) => {
      expect(normalizePhone(raw, "SA")).toBeNull();
    },
  );

  test("a local Turkish number in a Turkish workspace", () => {
    expect(normalizePhone("0532 123 45 67", "TR")).toBe("+905321234567");
  });

  test("an explicit country code wins over the workspace country", () => {
    expect(normalizePhone("+905321234567", "SA")).toBe("+905321234567");
  });

  // A 10-digit local number of another country typed without its code ("5346092441", a Turkish mobile) was read as
  // "+53 46092441" (Cuba) and stored. A country code is at least 1 digit + an 8–9 digit number, so the "+digits"
  // guess needs 11 digits or more (owner browser acceptance A-3).
  test("a 10-digit number that is not local is refused, not guessed as another country", () => {
    expect(normalizePhone("5346092441", "SA")).toBeNull();
  });

  test.each(["123", "abc", "", "   ", "+9665", "0551234"])("invalid %j → null", (raw) => {
    expect(normalizePhone(raw, "SA")).toBeNull();
  });
});

describe("normalizeEmail", () => {
  test("trims and lowercases", () => {
    expect(normalizeEmail("  Sara@Clinic.COM ")).toBe("sara@clinic.com");
  });

  test.each(["nope", "", "a@", "@b.com"])("invalid %j → null", (raw) => {
    expect(normalizeEmail(raw)).toBeNull();
  });
});

describe("search folding", () => {
  test("Arabic letter variants fold together", () => {
    expect(toSearchText("سارة", "أحمد", "إيمان", "مُنى")).toContain("ساره احمد ايمان مني");
    expect(normalizeQuery("ساره")).toBe(normalizeQuery("سارة"));
    expect(normalizeQuery("احمد")).toBe(normalizeQuery("أحمد"));
  });

  // Tatweel (ـ) only stretches a word on screen ("محـــمد"); alef wasla (ٱ) appears in names pasted from
  // formal text ("عبدٱلله"). Neither changes the word, so both must match the plain spelling.
  test("tatweel is dropped and alef wasla folds to alef", () => {
    expect(normalizeQuery("محـــمد")).toBe(normalizeQuery("محمد"));
    expect(normalizeQuery("عبدٱلله")).toBe(normalizeQuery("عبدالله"));
    expect(toSearchText("ٱلعتيـبي")).toBe("العتيبي");
  });

  test("Latin text is lowercased and phone numbers keep their digits", () => {
    const text = toSearchText("Sara", "+966551234567", null, undefined);
    expect(text).toContain("sara");
    expect(text).toContain("966551234567");
  });

  test("a stored phone is findable by its local form too (people type 05… not 9665…)", () => {
    const text = toSearchText("+966551234567");
    expect(text).toContain("0551234567");
    expect(text).toContain(normalizeQuery("0551"));
  });

  test("a query typed with Arabic-Indic digits matches the stored digits", () => {
    expect(normalizeQuery("٠٥٥١٢٣")).toBe("055123");
  });

  test("whitespace is collapsed", () => {
    expect(normalizeQuery("  سارة   العتيبي ")).toBe("ساره العتيبي");
  });
});
