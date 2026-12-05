"use client";

import { useEffect, useRef } from "react";
import { readSoundEnabled } from "@/shared/ui/push/sound-setting";

// In-app alert sound (spec §5.7): plays when the number of conversations with an alert pending rises — the
// same moment Push and email go out — not on the attention count, which is briefly up while the agent answers.
// Only system notifications come from Push, so a device with Push never shows two notifications.

const SOUND_URL = "/sounds/alert.wav";

/** True only for a rise after the first load, with the sound on. */
export function shouldPlay(prev: number | null, next: number, enabled: boolean): boolean {
  return prev !== null && next > prev && enabled;
}

/** Plays the alert sound when `alerts` rises. Browsers may block sound before any interaction: ignored. */
export function useAlertSound(alerts: number): void {
  const previous = useRef<number | null>(null);
  useEffect(() => {
    if (shouldPlay(previous.current, alerts, readSoundEnabled())) {
      void new Audio(SOUND_URL).play().catch(() => undefined);
    }
    previous.current = alerts;
  }, [alerts]);
}
