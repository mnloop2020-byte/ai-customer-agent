import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";

/** A client component rendered to HTML with the app's messages (no DOM needed; effects do not run). */
export function render(node: ReactNode, locale: "ar" | "en" = "ar"): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "ar" ? ar : en} timeZone="Asia/Riyadh" now={new Date("2026-12-07T12:00:00Z")}>
      {node}
    </NextIntlClientProvider>,
  );
}

export const count = (html: string, text: string) => html.split(text).length - 1;
