"use client";

import { useEffect, useRef } from "react";

// "A person is at this pane" (spec §5.1.1): the tab is visible, the window has focus, and there was input in the
// last 2 minutes. Only then does the pane's poll ask the server to mark the conversation as watched, so a pane
// left open on an idle computer does not mute alerts.

const INPUT_WINDOW_MS = 2 * 60 * 1000;
const INPUT_EVENTS = ["pointerdown", "keydown", "touchstart", "scroll", "wheel"] as const;

export function isAttended(s: { visible: boolean; focused: boolean; lastInputAt: number; now: number }): boolean {
  return s.visible && s.focused && s.now - s.lastInputAt <= INPUT_WINDOW_MS;
}

/** `current()` answers "is a person at this pane right now?". Opening the pane counts as input. */
export function useAttendedRef(): { current: () => boolean } {
  const lastInputAt = useRef(0);
  const ref = useRef<() => boolean>(() => false);
  useEffect(() => {
    lastInputAt.current = Date.now();
    const onInput = () => {
      lastInputAt.current = Date.now();
    };
    for (const type of INPUT_EVENTS) window.addEventListener(type, onInput, { passive: true, capture: true });
    ref.current = () =>
      isAttended({
        visible: document.visibilityState === "visible",
        focused: document.hasFocus(),
        lastInputAt: lastInputAt.current,
        now: Date.now(),
      });
    return () => {
      for (const type of INPUT_EVENTS) window.removeEventListener(type, onInput, { capture: true });
    };
  }, []);
  return ref;
}
