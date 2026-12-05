import { describe, expect, test } from "vitest";
import { pickerMatches, pickerQuery } from "@/modules/inbox/picker";

const replies = [
  { id: "r1", title: "ترحيب" },
  { id: "r2", title: "الموقع" },
  { id: "r3", title: "سنعود إليك" },
  { id: "r4", title: "Opening Hours" },
];

describe("pickerQuery", () => {
  test.each([
    ["/", ""],
    ["/موعد", "موعد"],
    ["ظ", ""],
    ["ظ موقع", "موقع"],
    ["مرحبا", null],
    ["  /x", null],
    ["", null],
  ])("pickerQuery(%j) → %j", (draft, expected) => {
    expect(pickerQuery(draft)).toBe(expected);
  });

  test("a newline ends the trigger: a multi-line draft is a message, not a search", () => {
    expect(pickerQuery("/موعد\nغداً")).toBeNull();
  });
});

describe("pickerMatches", () => {
  test("'ظهراً' has no matching title → no matches (picker stays closed, Enter sends)", () => {
    // Review Focus 4: the Arabic key for "/" is "ظ", which also starts real words.
    const query = pickerQuery("ظهراً");
    expect(query).toBe("هراً");
    expect(pickerMatches(query!, replies)).toEqual([]);
  });

  test("an empty query lists every reply", () => {
    expect(pickerMatches("", replies)).toEqual(["r1", "r2", "r3", "r4"]);
  });

  test("matching ignores case and Arabic variants (أ/ا, ة/ه) and returns at most 8", () => {
    expect(pickerMatches("اليك", replies)).toEqual(["r3"]); // إ ↔ ا
    expect(pickerMatches("opening", replies)).toEqual(["r4"]);
    expect(pickerMatches("HOURS", replies)).toEqual(["r4"]);
    expect(pickerMatches("مدينه", [{ id: "x", title: "المدينة" }])).toEqual(["x"]); // ة ↔ ه
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}`, title: `رد ${i}` }));
    expect(pickerMatches("رد", many)).toHaveLength(8);
  });
});
