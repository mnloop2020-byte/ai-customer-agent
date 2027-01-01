import { describe, expect, test } from "vitest";
import { nameMatches } from "@/modules/crm/name-match";

describe("nameMatches", () => {
  test.each([
    ["سارة", "🌸 سارة 🌸"],
    ["sara al-otaibi", "Sara  Al Otaibi"],
    ["ساره احمد", "سَارَة أحمد"],
    ["905551112233", "+90 555 111 22 33"],
    ["🌸🌸", "🌸🌸"], // no letters or digits: only an exact copy
    [" 🌸🌸 ", "🌸🌸"],
  ])("%j confirms %j", (typed, name) => expect(nameMatches(typed, name)).toBe(true));

  test.each([
    ["", "سارة"],
    ["   ", "سارة"],
    ["", "🌸"],
    ["🌸", "🌸🌸"],
    ["🌸", "سارة"],
    ["سار", "سارة"],
    ["سارة", "سارة أحمد"],
    ["نورة", "سارة"],
  ])("%j does not confirm %j", (typed, name) => expect(nameMatches(typed, name)).toBe(false));
});
