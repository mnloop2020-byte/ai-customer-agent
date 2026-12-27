import { ArrowLeft, ArrowRight, MessageCircleQuestion } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { catalogCurrency, listKnowledgeItems } from "@/modules/agent/knowledge";
import { countOpenUnanswered } from "@/modules/agent/unanswered";
import { KnowledgeTabs } from "./knowledge-tabs";

/**
 * The business catalog the agent answers from (owner and staff edit it). The open unanswered questions lead
 * the page (answering them is what teaches the agent); the four sections are tabs.
 */
export default async function KnowledgePage() {
  const requestHeaders = await headers();
  const [items, defaultCurrency, openCount, t, locale] = await Promise.all([
    listKnowledgeItems(requestHeaders),
    catalogCurrency(requestHeaders),
    countOpenUnanswered(requestHeaders),
    getTranslations("knowledge"),
    getLocale(),
  ]);
  const Forward = locale === "ar" ? ArrowLeft : ArrowRight;

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-6 sm:px-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{t("subtitle")}</p>
      </header>

      {openCount > 0 ? (
        <section className="flex flex-wrap items-center gap-4 rounded-2xl bg-night px-5 py-4 text-night-ink shadow-[0_14px_30px_-16px_rgba(18,26,58,0.7)]">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/10 text-dawn" aria-hidden>
            <MessageCircleQuestion className="size-5.5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t("unansweredBanner", { count: openCount })}</p>
            <p className="mt-0.5 text-sm opacity-75">{t("unansweredBannerHint")}</p>
          </div>
          <Link
            href="/knowledge/unanswered"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-dawn px-4 text-sm font-semibold text-dawn-ink transition-colors hover:bg-dawn/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dawn"
          >
            {t("unansweredAction")}
            <Forward aria-hidden className="size-4" />
          </Link>
        </section>
      ) : (
        <Link href="/knowledge/unanswered" className="justify-self-start text-sm font-medium text-brand hover:underline">
          {t("unansweredLink", { count: 0 })}
        </Link>
      )}

      <KnowledgeTabs items={items} defaultCurrency={defaultCurrency} />
    </div>
  );
}
