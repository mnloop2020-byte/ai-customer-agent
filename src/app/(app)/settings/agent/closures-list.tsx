"use client";

import { Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ClosureView } from "@/modules/agent/closures";
import { Button } from "@/shared/ui/components/button";

/** A `YYYY-MM-DD` date as a calendar day (UTC, so it never shifts with the browser's time zone). */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Upcoming and current holidays, then the past ones folded under a count. Presentational. */
export function ClosuresList(props: { closures: ClosureView[]; onDelete: (id: string) => void; pending: boolean }) {
  const t = useTranslations("agentSettings.holidays");
  const format = useFormatter();
  const range = (c: ClosureView) =>
    c.startDate === c.endDate
      ? format.dateTime(day(c.startDate), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
      : format.dateTimeRange(day(c.startDate), day(c.endDate), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const upcoming = props.closures.filter((c) => !c.past);
  const past = props.closures.filter((c) => c.past);

  const row = (c: ClosureView) => (
    <li key={c.id} className="flex items-start gap-3 border-b border-black/5 py-2.5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          <bdi>{c.name}</bdi>
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">{range(c)}</p>
        {c.note && (
          <p className="mt-0.5 text-xs text-ink-2">
            <bdi>{c.note}</bdi>
          </p>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        className="h-8 px-2 text-xs"
        disabled={props.pending}
        onClick={() => props.onDelete(c.id)}
      >
        <Trash2 aria-hidden />
        {t("delete")}
      </Button>
    </li>
  );

  return (
    <div className="grid gap-2">
      {upcoming.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : <ul>{upcoming.map(row)}</ul>}
      {past.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">{t("past", { count: past.length })}</summary>
          <ul className="mt-1">{past.map(row)}</ul>
        </details>
      )}
    </div>
  );
}
