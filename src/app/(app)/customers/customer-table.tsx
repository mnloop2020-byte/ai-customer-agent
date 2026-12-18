"use client";

import { parsePhoneNumberFromString } from "libphonenumber-js";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import type { LeadStatus } from "@/generated/prisma/enums";
import { listContactsAction } from "@/modules/crm/actions";
import type { ContactList, ContactListItem } from "@/modules/crm/contacts";
import { Button } from "@/shared/ui/components/button";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { WebVisitorBadge } from "./[contactId]/customer-header";
import { LeadStatusChip } from "@/shared/ui/crm/lead-status-chip";
import { cn } from "@/shared/ui/cn";
import { toast } from "sonner";

type Query = { q?: string; leadStatus?: LeadStatus; dueToday?: boolean; awaitingReply?: boolean; needsHuman?: boolean };

function displayPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

function Row({ item, dueBefore, timeZone, now }: { item: ContactListItem; dueBefore: Date; timeZone: string; now: Date }) {
  const t = useTranslations("customers");
  const format = useFormatter();
  const due = item.nextStepDueAt !== null && item.nextStepDueAt < dueBefore;
  const value = item.lead?.valueAmount
    ? format.number(Number(item.lead.valueAmount), {
        style: "currency",
        currency: item.lead.currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })
    : null;

  return (
    <tr className="group border-b border-black/5 last:border-0 hover:bg-canvas/70">
      <td className="px-4 py-3">
        <Link
          href={`/customers/${item.id}`}
          className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <CustomerAvatar id={item.id} name={item.displayName} className="size-10 text-sm" />
          <span className="min-w-0">
            <span className="block truncate text-[14.5px] font-semibold text-foreground">
              <bdi>{item.displayName}</bdi>
            </span>
            {item.primaryPhone || item.email ? (
              <span className="block truncate text-xs text-muted-foreground" dir="ltr" style={{ textAlign: "start" }}>
                {item.primaryPhone ? displayPhone(item.primaryPhone) : item.email}
              </span>
            ) : (
              item.webVisitor && <WebVisitorBadge className="mt-0.5" />
            )}
          </span>
        </Link>
      </td>
      <td className="px-4 py-3">
        {/* One status: "needs you" outranks "not replied", which outranks the lead status. */}
        {item.needsHuman ? (
          <span className="inline-flex rounded-full bg-attention-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-attention" title={t("needsHumanRow")}>
            {t("needsYouShort")}
          </span>
        ) : item.awaitingReply ? (
          <span className="inline-flex rounded-full bg-black/5 px-2.5 py-0.5 text-[11.5px] font-medium text-ink-2" title={t("awaitingReplyRow")}>
            {t("awaitingShort")}
          </span>
        ) : (
          item.lead && <LeadStatusChip status={item.lead.status} />
        )}
      </td>
      <td className="hidden px-4 py-3 md:table-cell">
        {item.lead && (
          <span className="grid">
            <bdi className="truncate font-medium">{item.lead.title}</bdi>
            {value && <span className="text-xs text-muted-foreground tabular-nums">{value}</span>}
          </span>
        )}
      </td>
      <td className={cn("hidden px-4 py-3 lg:table-cell", due && "font-semibold text-attention")}>
        {item.nextStepText && item.nextStepDueAt && (
          <span className="grid">
            <bdi className="truncate">{item.nextStepText}</bdi>
            <span className={cn("text-xs", due ? "text-attention" : "text-muted-foreground")}>
              {format.dateTime(item.nextStepDueAt, { weekday: "short", day: "numeric", month: "short", timeZone })}
            </span>
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-end whitespace-nowrap text-xs text-muted-foreground">{format.relativeTime(item.lastActivityAt, now)}</td>
    </tr>
  );
}

/**
 * The customers table. The first page comes from the server; "Show more" appends the next ones.
 * `now` is the server's clock at render time, so "5 minutes ago" is identical on server and client.
 */
export function CustomerTable({ initial, query, now }: { initial: ContactList; query: Query; now: Date }) {
  const t = useTranslations();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [shownInitial, setShownInitial] = useState(initial);

  // The list refreshes itself (router.refresh): take the fresh first page, keep rows loaded with "Show more".
  if (initial !== shownInitial) {
    setShownInitial(initial);
    const fresh = new Set(initial.items.map((i) => i.id));
    const extra = items.slice(shownInitial.items.length).filter((i) => !fresh.has(i.id));
    setItems([...initial.items, ...extra]);
    if (extra.length === 0) setCursor(initial.nextCursor);
  }
  const [pending, startTransition] = useTransition();

  function loadMore() {
    if (!cursor) return;
    startTransition(async () => {
      const result = await listContactsAction({ ...query, cursor });
      if (!result.ok) {
        toast.error(t(`errors.${result.code}`));
        return;
      }
      setItems((current) => [...current, ...result.value.items]);
      setCursor(result.value.nextCursor);
    });
  }

  // One team, no assignment (Part 4a): no "assignee" column. Interest and value share a column.
  const columns = [
    { key: "customer", className: "" },
    { key: "status", className: "" },
    { key: "interest", className: "hidden md:table-cell" },
    { key: "nextStep", className: "hidden lg:table-cell" },
    { key: "lastActivity", className: "text-end" },
  ] as const;
  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto rounded-2xl border border-black/7 bg-white">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-black/7">
              {columns.map((col) => (
                <th key={col.key} scope="col" className={cn("px-4 py-3 text-start text-xs font-medium text-muted-foreground", col.className)}>
                  {t(`customers.columns.${col.key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <Row key={item.id} item={item} dueBefore={initial.dueBefore} timeZone={initial.timeZone} now={now} />
            ))}
          </tbody>
        </table>
      </div>
      {cursor && (
        <Button variant="outline" className="h-9 justify-self-center px-4" onClick={loadMore} disabled={pending} aria-busy={pending}>
          {pending ? t("common.loading") : t("customers.loadMore")}
        </Button>
      )}
    </div>
  );
}
