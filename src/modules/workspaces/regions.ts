/**
 * Countries offered when creating a workspace, with their time zone (each has a single zone).
 * Names are shown with Intl.DisplayNames in the user's language, so no translation keys are needed.
 */
export const COUNTRY_TIMEZONES = {
  SA: "Asia/Riyadh",
  AE: "Asia/Dubai",
  KW: "Asia/Kuwait",
  QA: "Asia/Qatar",
  BH: "Asia/Bahrain",
  OM: "Asia/Muscat",
  YE: "Asia/Aden",
  JO: "Asia/Amman",
  EG: "Africa/Cairo",
  TR: "Europe/Istanbul",
} as const;

export type CountryCode = keyof typeof COUNTRY_TIMEZONES;

export const COUNTRIES = Object.keys(COUNTRY_TIMEZONES) as CountryCode[];

export function timezoneOf(country: string): string {
  return COUNTRY_TIMEZONES[country as CountryCode] ?? COUNTRY_TIMEZONES.SA;
}
