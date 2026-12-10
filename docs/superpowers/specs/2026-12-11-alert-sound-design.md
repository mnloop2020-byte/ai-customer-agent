# In-app alert sound — louder, two rings (small change)

**Date:** 2026-12-11 · **Builds on:** Part 4b notifications (`src/shared/ui/shell/alert-sound.ts`)

## Why
The owner tested with the app open: the alert played but was far too quiet. In a busy clinic a staff member who is
not looking at the screen would miss a patient's message.

## Goal / non-goals
- **Goal:** two rings, clearly audible in a busy room, pleasant and "premium" — strong, not harsh or startling.
- **Non-goal:** the system notification sound of Push (app closed). The browser cannot set it; it is the operating
  system's sound and its volume.
- **Non-goal:** a volume setting or a choice of sounds (the existing on/off sound setting stays).

## Approaches
1. **Generate the sound in code (chosen).** Same script as before (`scripts/generate-alert-sound.mjs`), no licence
   to track, easy to adjust and regenerate.
2. A recorded sound from a site (Pixabay/Freesound): better for complex real-instrument sounds, but every file's
   licence must be checked; not needed for a chime.
3. Synthesising at play time (Web Audio): more client code for no benefit over a file.

## Decision
The owner listened to 13 generated candidates and chose **#9 "chord-chime"**; I recommended it over #13 (soft gong)
because its notes (523–1046 Hz) sit above room speech, survive small laptop/phone speakers, and read as "attention".

- Two rings 0.95 s apart; each ring = four rising notes C5 E5 G5 C6 (70 ms apart), 2.6 s with the tail.
- Bell colour (partials ×2, ×3), soft 12 ms attack (no click), two copies ±0.2 % apart (gentle chorus), small
  Schroeder room reverb, 0.3 s fade-out.
- Normalised to a peak of 85 % of full scale (the old sound peaked ≈ 40 % and lasted 0.4 s).
- File grows from ≈ 18 KB to ≈ 115 KB (WAV) — negligible.

Playing logic (`useAlertSound`, `shouldPlay`) is unchanged.
