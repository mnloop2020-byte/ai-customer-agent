"use client";

import { useSyncExternalStore } from "react";

// The in-app alert sound is a per-browser setting (spec §5.7), default on. Read by the sound player (Part 4b
// Task 6) and changed on the notification settings page.

export const SOUND_SETTING_KEY = "notify.sound";
const CHANGED = "notify-sound-changed"; // same-tab updates ("storage" fires only in other tabs)

export function readSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(SOUND_SETTING_KEY) !== "off";
  } catch {
    return true; // storage blocked: keep the default
  }
}

export function writeSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_SETTING_KEY, enabled ? "on" : "off");
  } catch {
    // storage blocked: the setting simply does not persist
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** The current setting, kept in sync across tabs. The server render assumes the default (on). */
export function useSoundEnabled(): boolean {
  return useSyncExternalStore(subscribe, readSoundEnabled, () => true);
}
