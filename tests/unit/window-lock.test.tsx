import { describe, expect, test } from "vitest";
import ar from "@/shared/i18n/messages/ar.json";
import { ComposerGate, isWindowClosed } from "@/shared/ui/chat/window-lock";
import { render } from "../helpers/render";

const now = new Date("2026-12-07T12:00:00Z");
const gate = (channel: "WEB_CHAT" | "WHATSAPP", windowOpenUntil: string | null) =>
  render(
    <ComposerGate channel={channel} windowOpenUntil={windowOpenUntil} now={now}>
      <textarea />
    </ComposerGate>,
  );

describe("the 24-hour reply window", () => {
  test("composer locked with the explanation after windowOpenUntil; unlocked before", () => {
    const before = new Date(now.getTime() + 60e3).toISOString();
    const after = new Date(now.getTime() - 1).toISOString();

    expect(gate("WHATSAPP", before)).toContain("<textarea>");
    expect(gate("WHATSAPP", before)).not.toContain(ar.conversation.windowClosed);
    expect(gate("WHATSAPP", after)).toContain(ar.conversation.windowClosed);
    expect(gate("WHATSAPP", after)).not.toContain("<textarea>");
    expect(gate("WHATSAPP", null)).toContain(ar.conversation.windowClosed); // the customer never wrote
    expect(gate("WEB_CHAT", null)).toContain("<textarea>"); // Web Chat has no window

    expect(isWindowClosed("WHATSAPP", now.toISOString(), now)).toBe(true); // the end itself is closed
    expect(isWindowClosed("WHATSAPP", before, now)).toBe(false);
  });
});
