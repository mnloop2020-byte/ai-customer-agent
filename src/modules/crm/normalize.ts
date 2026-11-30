import { parsePhoneNumberFromString as parseWithMetadata, type CountryCode } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/min/metadata";
import { z } from "zod";

// The default "libphonenumber-js" entry loses its bundled metadata under tsx's CommonJS loader (db:seed);
// passing the metadata explicitly works everywhere (tests/unit/normalize-runtime.test.ts).
function parsePhoneNumberFromString(text: string, defaultCountry?: CountryCode) {
  return defaultCountry ? parseWithMetadata(text, defaultCountry, metadata) : parseWithMetadata(text, metadata);
}

/** Arabic-Indic (٠-٩) and Extended/Persian (۰-۹) digits → ASCII, so "٠٥٥…" is the same number as "055…". */
function asciiDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Phone number in E.164 ("+966551234567"), or null when it is not a valid number.
 * Local numbers use the workspace country; an explicit country code always wins.
 * "966551234567" (country code without "+") is accepted too.
 */
export function normalizePhone(raw: string, defaultCountry: string): string | null {
  const value = asciiDigits(raw).trim();
  // Digits and separators only: libphonenumber would read letters as an extension ("ext 12") or a keypad
  // word and drop them, silently saving a different number than the one typed.
  if (!/^[\d\s+\-().]+$/.test(value)) return null;

  const attempts = [value];
  const digits = value.replace(/\D/g, "");
  if (!value.startsWith("+") && !value.startsWith("00") && digits.length >= 10) attempts.push(`+${digits}`);

  for (const attempt of attempts) {
    const parsed = parsePhoneNumberFromString(attempt, defaultCountry as CountryCode);
    if (parsed?.isValid()) return parsed.number;
  }
  return null;
}

const emailSchema = z.email();

/** Trimmed, lowercased email, or null when invalid. */
export function normalizeEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  return emailSchema.safeParse(value).success ? value : null;
}

/** Folds text for matching: lowercase, ASCII digits, no Arabic diacritics or tatweel, unified alef/ta marbuta/ya, single spaces. */
function fold(value: string): string {
  return asciiDigits(value)
    .toLowerCase()
    .replace(/[ً-ْٰ]/g, "") // tashkeel
    .replace(/ـ/g, "") // tatweel (stretching only)
    .replace(/[آأإٱ]/g, "ا") // آ أ إ ٱ → ا
    .replace(/ة/g, "ه") // ة → ه
    .replace(/ى/g, "ي") // ى → ي
    .replace(/\s+/g, " ")
    .trim();
}

/** International digits plus the local (national) digits, so "9665…" and "055…" both match. */
function phoneSearchForms(e164: string): string {
  const international = e164.replace(/\D/g, "");
  const national = parsePhoneNumberFromString(e164)?.formatNational().replace(/\D/g, "") ?? "";
  return [international, national].filter(Boolean).join(" ");
}

/** The stored search text of a contact: folded name/email plus phone digits in international and local form. */
export function toSearchText(...parts: Array<string | null | undefined>): string {
  return parts
    .filter((part): part is string => Boolean(part?.trim()))
    .map((part) => (part.trim().startsWith("+") ? phoneSearchForms(part.trim()) : fold(part)))
    .join(" ");
}

/** A search query folded the same way as toSearchText. */
export function normalizeQuery(query: string): string {
  return fold(query);
}
