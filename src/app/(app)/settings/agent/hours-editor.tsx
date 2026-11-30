"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { DayKey, OpeningHours, Period } from "@/modules/agent/hours";
import { Button } from "@/shared/ui/components/button";

const DAYS: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const FIRST_PERIOD: Period = { open: "09:00", close: "17:00" };
const SECOND_PERIOD: Period = { open: "18:00", close: "22:00" };

const timeInput =
  "h-8 rounded-lg border border-input bg-white px-2 text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/** Seven rows: open or closed, then one or two periods. The module checks order and overlaps. */
export function HoursEditor({ value, onChange }: { value: OpeningHours; onChange: (next: OpeningHours) => void }) {
  const t = useTranslations("agentSettings");
  const setDay = (day: DayKey, periods: Period[]) => onChange({ ...value, [day]: periods });

  return (
    <div className="grid">
      {DAYS.map((day) => {
        const periods = value[day];
        const dayName = t(`days.${day}`);
        const setTime = (i: number, key: keyof Period, time: string) =>
          setDay(day, periods.map((p, j) => (j === i ? { ...p, [key]: time } : p)));
        return (
          <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-black/5 py-2 last:border-b-0">
            <label className="flex w-32 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={periods.length > 0}
                onChange={(e) => setDay(day, e.target.checked ? [FIRST_PERIOD] : [])}
                className="size-4 accent-primary"
              />
              <span className="font-medium">{dayName}</span>
            </label>
            {periods.length === 0 ? (
              <span className="text-sm text-muted-foreground">{t("closed")}</span>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                {periods.map((period, i) => (
                  // Follows the page direction, so "from" is read first in Arabic too.
                  <div key={i} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="time"
                      required
                      aria-label={`${dayName} ${t("from")}`}
                      value={period.open}
                      onChange={(e) => setTime(i, "open", e.target.value)}
                      className={timeInput}
                    />
                    <span aria-hidden>–</span>
                    <input
                      type="time"
                      required
                      aria-label={`${dayName} ${t("to")}`}
                      value={period.close}
                      onChange={(e) => setTime(i, "close", e.target.value)}
                      className={timeInput}
                    />
                    {periods.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={t("removePeriod")}
                        onClick={() => setDay(day, periods.filter((_, j) => j !== i))}
                      >
                        <X aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
                {periods.length < 2 && (
                  <Button type="button" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setDay(day, [...periods, SECOND_PERIOD])}>
                    <Plus aria-hidden />
                    {t("addPeriod")}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
