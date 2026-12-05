import { z } from "zod";

// Control characters (C0, DEL, C1) except "\n", and the bidi embedding/override/isolate controls
// (U+202A–U+202E, U+2066–U+2069) that can flip how surrounding text is shown. ZWJ/ZWNJ (U+200D/U+200C)
// are kept: Arabic and Persian spelling and emoji rely on them.
const UNSAFE_CHARS = /(?!\n)\p{Cc}|[‪-‮⁦-⁩]/gu;

/** A string schema with the same cleaning as messages, then min..max characters (reused by the agent catalog). */
export function cleanedText(min: number, max: number): z.ZodType<string, unknown> {
  return cleaned(min, max);
}

function cleaned(min: number, max: number) {
  return z
    .string()
    .transform((s) => s.replace(UNSAFE_CHARS, "").trim())
    .pipe(z.string().min(min).max(max));
}

/** A chat message as typed, minus unsafe characters: 1–2000 characters after cleaning. HTML is kept as text. */
export const messageBody: z.ZodType<string, unknown> = cleaned(1, 2000);

/** A customer's WhatsApp text (Part 3b): same cleaning, 1–4096 characters (WhatsApp's own limit). */
export const inboundWhatsAppBody: z.ZodType<string, unknown> = cleaned(1, 4096);

/** The caption of a non-text WhatsApp message: same cleaning, 0–4096 characters ("" when there is none). */
export const caption: z.ZodType<string, unknown> = cleaned(0, 4096);

/** The name a web visitor gives: same cleaning, 1–60 characters. */
export const visitorName: z.ZodType<string, unknown> = cleaned(1, 60);

/** The browser-generated id of a send (a UUID), so a retried send is stored once. */
export const clientMessageId: z.ZodType<string, unknown> = z.uuid();
