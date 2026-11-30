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
  const none = <span className="text-muted-foreground">{t("none")}</span>;

  return (
    <tr className="border-b border-black/5 last:border-0 hover:bg-black/[0.015]">
      <td className="px-4 py-3">
        <Link href={`/customers/${item.id}`} className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-ring">
          <span className="relative shrink-0">
            <CustomerAvatar id={item.id} name={item.displayName} />
            {/* "Needs you" (the agent handed over) outranks "awaiting reply" and has its own colour. */}
            {item.needsHuman ? (
              <span className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full border-2 border-white bg-destructive" title={t("needsHumanRow")}>
                <span className="sr-only">{t("needsHumanRow")}</span>
              </span>
            ) : (
              item.awaitingReply && (
                <span className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full border-2 border-white bg-attention" title={t("awaitingReplyRow")}>
                  <span className="sr-only">{t("awaitingReplyRow")}</span>
                </span>
              )
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-semibold text-foreground">
              <bdi>{item.displayName}</bdi>
            </span>
            {item.webVisitor && <WebVisitorBadge className="mt-0.5" />}
            {(item.primaryPhone || item.email) && (
              <span className="block truncate text-xs text-muted-foreground" dir="ltr" style={{ textAlign: "start" }}>
                {item.primaryPhone ? displayPhone(item.primaryPhone) : item.email}
              </span>
            )}
          </span>
        </Link>
      </td>
      <td className="px-4 py-3">
        {item.lead ? (
          <span className="flex flex-wrap items-center gap-2">
            <bdi>{item.lead.title}</bdi>
            <LeadStatusChip status={item.lead.status} />
          </span>
        ) : (
          none
        )}
      </td>
      <td className="px-4 py-3 whitespace-nowrap tabular-nums">
        {item.lead?.valueAmount
          ? format.number(Number(item.lead.valueAmount), {
              style: "currency",
              currency: item.lead.currency,
              minimumFractionDigits: 0,
              maximumFractionDigits: 2,
            })
          : none}
      </td>
      <td className="px-4 py-3">{item.assigneeName ? <bdi>{item.assigneeName}</bdi> : none}</td>
      <td className={cn("px-4 py-3", due && "font-semibold text-attention")}>
        {item.nextStepText && item.nextStepDueAt ? (
          <>
            <bdi>{item.nextStepText}</bdi>
            {" · "}
            {format.dateTime(item.nextStepDueAt, { weekday: "short", day: "numeric", month: "short", timeZone })}
          </>
        ) : (
          none
        )}
      </td>
      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{format.relativeTime(item.lastActivityAt, now)}</td>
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

  const columns = ["customer", "interest", "value", "assignee", "nextStep", "lastActivity"] as const;
  return (
    <div className="grid gap-4">
      <div className="overflow-x-auto rounded-[14px] border border-black/7 bg-white">
        <table className="w-full min-w-[760px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-black/7 bg-[#fafbfc]">
              {columns.map((key) => (
                <th key={key} scope="col" className="px-4 py-2.5 text-start text-[11.5px] font-semibold text-muted-foreground">
                  {t(`customers.columns.${key}`)}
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
