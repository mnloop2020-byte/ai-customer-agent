"use client";

import { useLocale } from "next-intl";

/** Under a date-time input: the workspace zone the typed time is read in (e.g. "Arabian Standard Time"). */
export function TimeZoneHint({ timeZone }: { timeZone: string }) {
  const locale = useLocale();
  const name =
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")
      ?.value ?? timeZone;
  return <span className="text-[11px] text-muted-foreground">{name}</span>;
}
