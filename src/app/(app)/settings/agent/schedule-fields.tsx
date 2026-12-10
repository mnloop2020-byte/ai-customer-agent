"use client";

import { useTranslations } from "next-intl";
import type { OpeningHours } from "@/modules/agent/hours";
import { cn } from "@/shared/ui/cn";
import { HoursEditor } from "./hours-editor";

/**
 * The opening hours: an "always open (24 hours)" switch above the week grid (Part 4c). When on, the grid is
 * hidden: the stored hours are kept, so turning the switch off brings them back.
 */
export function ScheduleFields(props: {
  openingHours: OpeningHours;
  alwaysOpen: boolean;
  onHoursChange: (next: OpeningHours) => void;
  onAlwaysOpenChange: (next: boolean) => void;
}) {
  const t = useTranslations("agentSettings");
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">{t("hoursTitle")}</legend>
      <div className="flex items-start gap-3 rounded-lg border border-black/7 bg-white px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p id="always-open-label" className="text-sm font-medium">
            {t("alwaysOpen")}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("alwaysOpenHint")}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={props.alwaysOpen}
          aria-labelledby="always-open-label"
          onClick={() => props.onAlwaysOpenChange(!props.alwaysOpen)}
          className={cn(
            "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            props.alwaysOpen ? "bg-primary" : "bg-black/15",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-5 rounded-full bg-white shadow-sm transition-transform",
              props.alwaysOpen ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0",
            )}
          />
        </button>
      </div>
      {!props.alwaysOpen && (
        <>
          <p className="text-xs text-muted-foreground">{t("hoursHint")}</p>
          <HoursEditor value={props.openingHours} onChange={props.onHoursChange} />
        </>
      )}
    </fieldset>
  );
}
