import { ArrowRight, MessageCircleQuestion } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listOpenUnanswered } from "@/modules/agent/unanswered";
import { UnansweredRow } from "./unanswered-row";

/** Questions the agent could not answer, newest first: answer once (adds an FAQ) or dismiss. */
export default async function UnansweredPage() {
  const requestHeaders = await headers();
  const [questions, t] = await Promise.all([listOpenUnanswered(requestHeaders), getTranslations("unanswered")]);
  const now = new Date();

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-5 px-4 py-5 sm:px-6.5">
      <header>
        <Link href="/knowledge" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowRight aria-hidden className="size-3.5 ltr:-scale-x-100" />
          {t("back")}
        </Link>
        <h1 className="mt-2 text-xl font-semibold">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </header>

      {questions.length === 0 ? (
        <section className="grid min-h-[40dvh] place-items-center">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-accent text-primary" aria-hidden>
              <MessageCircleQuestion className="size-6" strokeWidth={1.8} />
            </span>
            <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
            <p className="text-sm leading-7 text-muted-foreground">{t("emptyBody")}</p>
          </div>
        </section>
      ) : (
        <ul className="grid gap-2.5">
          {questions.map((q) => (
            <UnansweredRow key={q.id} question={q} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}
