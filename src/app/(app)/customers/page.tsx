import { Plus, Search, Users } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import type { LeadStatus } from "@/generated/prisma/enums";
import { listContacts } from "@/modules/crm/contacts";
import { Button } from "@/shared/ui/components/button";
import { cn } from "@/shared/ui/cn";
import { CustomerTable } from "./customer-table";
import { PageRefresher } from "@/shared/ui/page-refresher";

const STATUSES: LeadStatus[] = ["NEW", "QUALIFIED", "CONVERTED", "LOST"];

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function filtersOf(params: Awaited<SearchParams>) {
  const statusParam = one(params.status);
  return {
    q: one(params.q)?.trim().slice(0, 100) || undefined,
    leadStatus: STATUSES.find((s) => s === statusParam),
    dueToday: one(params.due) === "today",
    awaitingReply: one(params.awaiting) === "1",
    needsHuman: one(params.needs) === "1",
  };
}

// The tab title's "(n)" comes from the app-wide attention count (rail), so a tab never shows two numbers.
const loadList = async (q?: string, leadStatus?: LeadStatus, dueToday?: boolean, awaitingReply?: boolean, needsHuman?: boolean) =>
  listContacts(await headers(), { q, leadStatus, dueToday, awaitingReply, needsHuman });

/** /customers?q=…&status=NEW|QUALIFIED|CONVERTED|LOST&due=today&awaiting=1&needs=1 */
export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const { q, leadStatus, dueToday, awaitingReply, needsHuman } = filtersOf(await searchParams);
  const list = await loadList(q, leadStatus, dueToday, awaitingReply, needsHuman);
  const t = await getTranslations();
  const format = await getFormatter();

  /** Filter links keep the search text; choosing a filter replaces the other one. */
  const hrefFor = (filter: { status?: LeadStatus; due?: boolean; awaiting?: boolean; needs?: boolean }) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (filter.status) search.set("status", filter.status);
    if (filter.due) search.set("due", "today");
    if (filter.awaiting) search.set("awaiting", "1");
    if (filter.needs) search.set("needs", "1");
    const query = search.toString();
    return query ? `/customers?${query}` : "/customers";
  };

  const chips = [
    { key: "all", label: t("customers.all"), count: list.totalCount, href: hrefFor({}), on: !leadStatus && !dueToday && !awaitingReply && !needsHuman },
    ...STATUSES.map((s) => ({
      key: s,
      label: t(`leadStatus.${s}`),
      count: list.counts[s],
      href: hrefFor({ status: s }),
      on: leadStatus === s,
    })),
    { key: "due", label: t("customers.dueToday"), count: list.dueTodayCount, href: hrefFor({ due: true }), on: dueToday, attention: true },
    {
      key: "awaiting",
      label: t("customers.awaitingReply"),
      count: list.awaitingReplyCount,
      href: hrefFor({ awaiting: true }),
      on: awaitingReply,
      attention: true,
    },
    {
      key: "needs",
      label: t("customers.needsHuman"),
      count: list.needsHumanCount,
      href: hrefFor({ needs: true }),
      on: needsHuman,
      attention: true,
    },
  ];

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-6 sm:px-8">
      <PageRefresher />
      <header className="flex flex-wrap items-center gap-2.5">
        <h1 className="flex-1 text-2xl font-semibold">
          {t("customers.title")}{" "}
          <span className="text-base font-normal text-muted-foreground tabular-nums">{format.number(list.totalCount)}</span>
        </h1>
        <form action="/customers" role="search" className="order-last w-full sm:order-none sm:w-auto sm:flex-1 sm:max-w-95">
          {leadStatus && <input type="hidden" name="status" value={leadStatus} />}
          {dueToday && <input type="hidden" name="due" value="today" />}
          {awaitingReply && <input type="hidden" name="awaiting" value="1" />}
          {needsHuman && <input type="hidden" name="needs" value="1" />}
          <label className="flex h-10 items-center gap-2 rounded-xl bg-canvas px-3 text-muted-foreground focus-within:bg-white focus-within:ring-2 focus-within:ring-ring/40">
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="sr-only">{t("customers.searchLabel")}</span>
            <input
              type="search"
              name="q"
              maxLength={100}
              defaultValue={q}
              placeholder={t("customers.searchPlaceholder")}
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>
        </form>
        <Button asChild className="h-10 rounded-xl px-4">
          <Link href="/customers/new">
            <Plus aria-hidden />
            {t("customers.add")}
          </Link>
        </Button>
      </header>

      {list.totalCount === 0 ? (
        <section className="grid min-h-[50dvh] place-items-center">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-night text-dawn" aria-hidden>
              <Users className="size-6" strokeWidth={1.8} />
            </span>
            <h2 className="text-lg font-semibold">{t("customers.emptyTitle")}</h2>
            <p className="text-sm leading-7 text-muted-foreground">{t("customers.emptyBody")}</p>
            <Button asChild className="h-9 px-4">
              <Link href="/customers/new">{t("customers.emptyAction")}</Link>
            </Button>
          </div>
        </section>
      ) : (
        <>
          <nav aria-label={t("customers.filtersLabel")} className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1 rounded-xl bg-canvas p-1">
              {chips
                .filter((chip) => !chip.attention)
                .map((chip) => (
                  <Link
                    key={chip.key}
                    href={chip.href}
                    aria-current={chip.on ? "page" : undefined}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      chip.on ? "bg-white font-semibold text-foreground shadow-sm" : "text-ink-2 hover:text-foreground",
                    )}
                  >
                    {chip.label} <span className="text-muted-foreground tabular-nums">{format.number(chip.count)}</span>
                  </Link>
                ))}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {chips
                .filter((chip) => chip.attention)
                .map((chip) => (
                  <Link
                    key={chip.key}
                    href={chip.href}
                    aria-current={chip.on ? "page" : undefined}
                    className={cn(
                      "rounded-xl border px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      chip.on
                        ? "border-night bg-night text-night-ink"
                        : chip.count > 0
                          ? "border-[#fbe0b8] bg-[#fff6ea] text-[#7a4a0b] hover:bg-[#ffefd9]"
                          : "border-black/7 text-ink-2 hover:bg-canvas",
                    )}
                  >
                    {chip.label} <span className="font-semibold tabular-nums">{format.number(chip.count)}</span>
                  </Link>
                ))}
            </div>
          </nav>

          {list.items.length === 0 ? (
            <div className="grid justify-items-center gap-2 rounded-[14px] border border-black/7 bg-white px-6 py-12 text-center">
              <p className="text-sm text-muted-foreground">{t("customers.noResults")}</p>
              <Link href="/customers" className="text-sm font-medium text-brand hover:underline">
                {t("customers.clearFilters")}
              </Link>
            </div>
          ) : (
            // key: a new search/filter starts the "Show more" list over.
            <CustomerTable
              key={`${q}|${leadStatus}|${dueToday}|${awaitingReply}|${needsHuman}`}
              initial={list}
              query={{ q, leadStatus, dueToday, awaitingReply, needsHuman }}
              now={new Date()}
            />
          )}
        </>
      )}
    </div>
  );
}
