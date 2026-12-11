import type { Metadata } from "next";
import { Noto_Sans, Noto_Sans_Arabic } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { DEFAULT_LOCALE, directionOf, isLocale } from "@/shared/i18n/config";
import { UiProviders } from "@/shared/ui/providers";
import "./globals.css";

// One family for Arabic and Latin text; chosen by the owner for reading conversations (2026-12-12).
// The signed-out screens use Readex Pro (auth-card.tsx).
// Arabic comes first in --font-sans (tokens.css). Its faces cover only Arabic (unicode-range), so Latin letters
// and digits fall through to Noto Sans. No size-adjusted fallback face for it: that face (local Arial, no
// unicode-range) would catch Latin text before Noto Sans.
const notoArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-arabic",
  display: "swap",
  adjustFontFallback: false,
});
const notoLatin = Noto_Sans({ subsets: ["latin"], variable: "--font-latin", display: "swap" });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return { title: t("name") };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const resolved = await getLocale();
  const locale = isLocale(resolved) ? resolved : DEFAULT_LOCALE;
  const dir = directionOf(locale);

  return (
    <html lang={locale} dir={dir} className={`${notoArabic.variable} ${notoLatin.variable}`}>
      <body>
        <NextIntlClientProvider>
          <UiProviders dir={dir}>{children}</UiProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
