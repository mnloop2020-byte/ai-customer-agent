import { CalendarClock, CircleHelp, Clock, Hand, ListTodo, MessageCircle, Moon, Sparkles, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { HomeSummary, MoneyTotal } from "@/modules/home/summary";
import { cn } from "@/shared/ui/cn";

type CardKey = keyof HomeSummary["waiting"];

const CARDS: { key: CardKey; href: string; icon: LucideIcon; urgent?: boolean }[] = [
  { key: "needsYou", href: "/customers?needs=1", icon: Hand, urgent: true },
  { key: "awaitingReply", href: "/customers?awaiting=1", icon: MessageCircle, urgent: true },
  { key: "pendingAppointments", href: "/appointments", icon: CalendarClock },
  { key: "dueToday", href: "/customers?due=today", icon: ListTodo },
  { key: "unanswered", href: "/knowledge/unanswered", icon: CircleHelp },
];

const panel = "rounded-2xl border border-black/7 bg-white p-5";

/** The Home page body (server-rendered from getHomeSummary). Sections with nothing to say are left out. */
export function HomeSections({ summary }: { summary: HomeSummary }) {
  const t = useTranslations("home");
  const format = useFormatter();
  const cards = CARDS.filter((c) => (summary.waiting[c.key] ?? 0) > 0);
  const hasToday = (summary.todayAppointments?.total ?? 0) > 0;

  return (
    <div className="grid gap-6">
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold">
          <bdi>{t(`greeting.${summary.greeting}`, { name: summary.firstName })}</bdi>
        </h1>
        <p className="text-sm text-muted-foreground">{t("waitingLine", { count: summary.waitingTotal })}</p>
      </header>

      <section aria-labelledby="waiting-heading" className="grid gap-3">
        <h2 id="waiting-heading" className="text-[15px] font-semibold">
          {t("waitingTitle")}
        </h2>
        {cards.length === 0 ? (
          <p className="flex items-center gap-2.5 rounded-2xl border border-dashed border-black/10 px-4 py-5 text-sm text-muted-foreground">
            <Sparkles className="size-4 shrink-0 text-dawn" aria-hidden />
            {t("allClear")}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {cards.map(({ key, href, icon: Icon, urgent }) => (
              <li key={key}>
                <Link
                  href={href}
                  className={cn(
                    "grid h-full gap-2 rounded-2xl border p-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    urgent ? "border-[#fbe0b8] bg-[#fff6ea] hover:bg-[#ffefd9]" : "border-black/7 bg-white hover:bg-canvas",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-2xl font-semibold tabular-nums">{format.number(summary.waiting[key] ?? 0)}</span>
                    <Icon className={cn("size-5", urgent ? "text-[#b26a10]" : "text-muted-foreground")} aria-hidden />
                  </span>
                  <span className={cn("text-[13px] leading-5", urgent ? "text-[#7a4a0b]" : "text-ink-2")}>{t(`cards.${key}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className={cn("grid items-start gap-6", hasToday && "lg:grid-cols-2")}>
        {hasToday && <TodaySection today={summary.todayAppointments!} timeZone={summary.timeZone} />}
        <AgentSection week={summary.agentWeek} />
      </div>

      {summary.deals && <DealsSection deals={summary.deals} />}
    </div>
  );
}

function TodaySection({ today, timeZone }: { today: NonNullable<HomeSummary["todayAppointments"]>; timeZone: string }) {
  const t = useTranslations("home.today");
  const format = useFormatter();
  if (today.total === 0) return null;
  return (
    <section aria-labelledby="today-heading" className={cn(panel, "grid gap-3")}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="today-heading" className="text-[15px] font-semibold">
          {t("title")}
        </h2>
        <Link href="/appointments" className="text-[13px] font-medium text-brand hover:underline">
          {t("all")}
        </Link>
      </div>
      <ul className="grid gap-1.5">
        {today.items.map((a) => (
          <li key={a.id} className="flex items-center gap-3">
            <span className="w-16 shrink-0 rounded-lg bg-night px-2 py-1.5 text-center text-[12.5px] font-semibold text-night-ink tabular-nums">
              {format.dateTime(a.at, { hour: "numeric", minute: "2-digit", timeZone })}
            </span>
            <div className="min-w-0 flex-1">
              <Link href={`/customers/${a.contactId}`} className="block truncate text-sm font-semibold hover:underline">
                <bdi>{a.contactName}</bdi>
              </Link>
              <p className="truncate text-[12.5px] text-muted-foreground">
                <bdi>{a.service}</bdi>
              </p>
            </div>
          </li>
        ))}
      </ul>
      {today.total > today.items.length && (
        <p className="text-[12.5px] text-muted-foreground">{t("more", { count: today.total - today.items.length })}</p>
      )}
    </section>
  );
}

function AgentSection({ week }: { week: HomeSummary["agentWeek"] }) {
  const t = useTranslations("home.agent");
  const format = useFormatter();
  const empty = week.answered === 0 && week.handedOff === 0;
  return (
    <section aria-labelledby="agent-heading" className="grid gap-3 rounded-2xl bg-night p-5 text-night-ink">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="agent-heading" className="flex items-center gap-2 text-[15px] font-semibold">
          <Sparkles className="size-4 text-dawn" aria-hidden />
          {t("title")}
        </h2>
        <span className="text-[12.5px] opacity-70">{t("period")}</span>
      </div>
      {empty ? (
        <p className="text-sm leading-7 opacity-85">
          {t("empty")}{" "}
          <Link href="/settings/agent" className="font-semibold text-dawn hover:underline">
            {t("emptyAction")}
          </Link>
        </p>
      ) : (
        <dl className="grid grid-cols-3 gap-3">
          {[
            { key: "answered", value: week.answered, icon: MessageCircle },
            { key: "handedOff", value: week.handedOff, icon: Hand },
            { key: "whileClosed", value: week.answeredWhileClosed, icon: Moon },
          ].map(({ key, value, icon: Icon }) => (
            <div key={key} className="grid gap-1 rounded-xl bg-white/6 p-3">
              <dd className="flex items-center gap-1.5 text-2xl font-semibold tabular-nums">
                {format.number(value)}
                <Icon className={cn("size-4", key === "whileClosed" ? "text-dawn" : "opacity-60")} aria-hidden />
              </dd>
              <dt className="text-[12.5px] leading-5 opacity-75">{t(key)}</dt>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function DealsSection({ deals }: { deals: NonNullable<HomeSummary["deals"]> }) {
  const t = useTranslations("home.deals");
  const format = useFormatter();
  const money = (totals: MoneyTotal[]) =>
    totals.length === 0
      ? t("none")
      : totals
          .map((m) => format.number(Number(m.amount), { style: "currency", currency: m.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }))
          .join(" · ");
  return (
    <section aria-labelledby="deals-heading" className={cn(panel, "grid gap-4")}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="deals-heading" className="flex items-center gap-2 text-[15px] font-semibold">
          <Wallet className="size-4 text-muted-foreground" aria-hidden />
          {t("title")}
        </h2>
        <span className="text-[12.5px] text-muted-foreground">{t("ownerOnly")}</span>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1">
          <dt className="text-[12.5px] text-muted-foreground">{t("closed")}</dt>
          <dd className="text-xl font-semibold tabular-nums">{money(deals.closed)}</dd>
          <dd className="text-[12.5px] text-muted-foreground">{t("closedCount", { count: deals.closedCount })}</dd>
        </div>
        <div className="grid gap-1">
          <dt className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <Clock className="size-3.5" aria-hidden />
            {t("expected")}
          </dt>
          <dd className="text-xl font-semibold tabular-nums">{money(deals.expected)}</dd>
        </div>
      </dl>
    </section>
  );
}
