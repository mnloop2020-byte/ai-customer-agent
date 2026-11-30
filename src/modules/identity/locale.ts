import { auth } from "@/modules/identity/auth";
import { AppError } from "@/shared/errors/app-error";
import { isLocale } from "@/shared/i18n/config";

/**
 * Saves the dashboard language on the signed-in user's account (through Better Auth, so its
 * session cache is refreshed too). Returns false when nobody is signed in (the caller still sets
 * the cookie). Unsupported languages → VALIDATION.
 */
export async function saveUserLocale(headers: Headers, locale: string): Promise<boolean> {
  if (!isLocale(locale)) throw new AppError("VALIDATION");
  const session = await auth.api.getSession({ headers });
  if (!session) return false;
  await auth.api.updateUser({ headers, body: { locale } });
  return true;
}
