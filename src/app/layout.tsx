import type { Metadata } from "next";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, directionOf, isLocale } from "@/shared/i18n/config";
import { UiProviders } from "@/shared/ui/providers";
import "./globals.css";

// One family for Arabic and Latin text (see the approved visual direction).
const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return { title: t("name") };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const resolved = await getLocale();
  const locale = isLocale(resolved) ? resolved : DEFAULT_LOCALE;
  const dir = directionOf(locale);

  return (
    <html lang={locale} dir={dir} className={plexArabic.variable}>
      <body>
        <NextIntlClientProvider>
          <UiProviders dir={dir}>{children}</UiProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
