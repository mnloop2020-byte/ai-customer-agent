"use server";

import { cookies, headers } from "next/headers";
import { saveUserLocale } from "@/modules/identity/locale";
import { isLocale, LOCALE_COOKIE } from "@/shared/i18n/config";

const ONE_YEAR_IN_SECONDS = 60 * 60 * 24 * 365;

/** Server action behind the language switcher: remembers the choice in a cookie and on the account. */
export async function setLocale(locale: string): Promise<{ ok: boolean }> {
  if (!isLocale(locale)) return { ok: false };
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: ONE_YEAR_IN_SECONDS, sameSite: "lax" });
  await saveUserLocale(await headers(), locale);
  return { ok: true };
}
