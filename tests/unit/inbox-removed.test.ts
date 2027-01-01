import { expect, test } from "vitest";
import { listShrank } from "@/modules/inbox/merge";

// A conversation disappears only when its customer is deleted; the poll returns changed rows, never missing ones.
test("the inbox starts over when the workspace has fewer conversations than before, and only then", () => {
  expect(listShrank(8, 7)).toBe(true);
  expect(listShrank(1, 0)).toBe(true);
  expect(listShrank(8, 8)).toBe(false);
  expect(listShrank(8, 9)).toBe(false);
  expect(listShrank(0, 0)).toBe(false);
});
