import { describe, expect, test } from "vitest";
import { isAttended } from "@/shared/ui/chat/attended";

// Spec §5.1.1: only a pane a person is actually at sets the watch mark — visible tab, focused window and user
// input in the last 2 minutes. A pane left open on an idle computer must not mute alerts.

describe("isAttended", () => {
  const now = 1_000_000_000;
  const base = { visible: true, focused: true, lastInputAt: now, now };

  test("attended only when visible, focused and input within 2 minutes", () => {
    expect(isAttended(base)).toBe(true);
    expect(isAttended({ ...base, lastInputAt: now - 119_000 })).toBe(true);
    expect(isAttended({ ...base, lastInputAt: now - 120_000 })).toBe(true);
    expect(isAttended({ ...base, lastInputAt: now - 121_000 })).toBe(false);
    expect(isAttended({ ...base, visible: false })).toBe(false);
    expect(isAttended({ ...base, focused: false })).toBe(false);
  });
});
