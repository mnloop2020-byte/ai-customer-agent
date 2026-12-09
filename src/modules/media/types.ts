// What media we keep (Part 3d): WhatsApp images and voice notes, for staff and for voice-to-text.

/** Types we store and serve. Anything else (SVG, HTML, video…) is never stored, so never served. */
export const MEDIA_MIME_ALLOW: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/amr",
]);

/** "audio/ogg; codecs=opus" → "audio/ogg" (lowercase, parameters dropped). */
export function baseMime(mime: string): string {
  return mime.split(";")[0].trim().toLowerCase();
}

/** Meta's limits for inbound media (Cloud API reference: Media). */
export const MEDIA_MAX_BYTES = { IMAGE: 5_242_880, AUDIO: 16_777_216 } as const;

/** Longest transcript kept (characters). */
export const TRANSCRIPT_MAX = 4000;
