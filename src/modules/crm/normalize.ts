import { parsePhoneNumberFromString as parseWithMetadata, type CountryCode } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/min/metadata";
import { z } from "zod";
import { asciiDigits, foldText as fold } from "@/modules/crm/fold";

// The default "libphonenumber-js" entry loses its bundled metadata under tsx's CommonJS loader (db:seed);
// passing the metadata explicitly works everywhere (tests/unit/normalize-runtime.test.ts).
function parsePhoneNumberFromString(text: string, defaultCountry?: CountryCode) {
  return defaultCountry ? parseWithMetadata(text, defaultCountry, metadata) : parseWithMetadata(text, metadata);
}

/**
 * Phone number in E.164 ("+966551234567"), or null when it is not a valid number.
 * Local numbers use the workspace country; an explicit country code always wins.
 * "966551234567" (country code without "+") is accepted too.
 */
/** The national significant number of an E.164 phone ("+966501234567" → "501234567"), or null. */
export function nationalDigits(e164: string): string | null {
  return parsePhoneNumberFromString(e164)?.nationalNumber ?? null;
}

export function normalizePhone(raw: string, defaultCountry: string): string | null {
  const value = asciiDigits(raw).trim();
  // Digits and separators only: libphonenumber would read letters as an extension ("ext 12") or a keypad
  // word and drop them, silently saving a different number than the one typed.
  if (!/^[\d\s+\-().]+$/.test(value)) return null;

  const attempts = [value];
  const digits = value.replace(/\D/g, "");
  // 11+ digits: a country code and a number. A 10-digit run is a local number of some country, not a guessable one.
  if (!value.startsWith("+") && !value.startsWith("00") && digits.length >= 11) attempts.push(`+${digits}`);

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
