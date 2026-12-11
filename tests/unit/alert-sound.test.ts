import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { shouldPlay } from "@/shared/ui/shell/alert-sound";

// Spec §5.7: a sound when the number of conversations with an alert pending rises — not the attention count
// (that one is briefly up while the agent is still answering). Never on the first load.

describe("shouldPlay", () => {
  test("shouldPlay: rises → true; same/falls/first load/disabled → false", () => {
    expect(shouldPlay(0, 1, true)).toBe(true);
    expect(shouldPlay(2, 3, true)).toBe(true);
    expect(shouldPlay(2, 2, true)).toBe(false);
    expect(shouldPlay(3, 1, true)).toBe(false);
    expect(shouldPlay(null, 4, true)).toBe(false); // first load
    expect(shouldPlay(0, 1, false)).toBe(false); // sound off in this browser
  });
});

describe("workspace switch", () => {
  // The app shell keeps its poll state (attention, last alert count) across router.refresh(); after a switch the next
  // poll reports another workspace, whose higher pending count would read as a rise and play the sound.
  test("the app shell is keyed by the active workspace, so a switch starts its state fresh (no false sound)", () => {
    const layout = readFileSync("src/app/(app)/layout.tsx", "utf8");
    expect(layout).toMatch(/<AppShell\s+key=\{ctx\.workspaceId\}/);
  });
});
