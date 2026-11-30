import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { auth } from "@/modules/identity/auth";
import { LOCALE_COOKIE, resolveLocale } from "@/shared/i18n/config";

/**
 * next-intl request configuration (no locale in the URL).
 * The language comes from the signed-in user's saved preference, then the cookie, then the browser.
 */
export default getRequestConfig(async () => {
  const requestHeaders = await headers();
  const cookieStore = await cookies();
  const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);

  const locale = resolveLocale({
    userLocale: (session?.user as { locale?: string } | undefined)?.locale,
    cookieLocale: cookieStore.get(LOCALE_COOKIE)?.value,
    acceptLanguage: requestHeaders.get("accept-language"),
  });

  return {
    locale,
    messages: (await import(`./messages/${locale}.json`)).default,
  };
});
