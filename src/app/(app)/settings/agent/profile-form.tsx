"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAgentProfileAction } from "@/modules/agent/actions";
import type { OpeningHours } from "@/modules/agent/hours";
import { Button } from "@/shared/ui/components/button";
import { ScheduleFields } from "./schedule-fields";

const textarea =
  "min-h-24 w-full resize-y rounded-[10px] border border-input bg-white px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * The business profile (owner and staff), shown in two places: `part="description"` on the agent page and
 * `part="hours"` on the hours page. Both save the whole profile in one action; the part that is not shown is
 * sent as loaded. A VALIDATION failure is explained in the form.
 */
export function ProfileForm(props: {
  part: "description" | "hours";
  businessDescription: string;
  openingHours: OpeningHours;
  alwaysOpen: boolean;
  /** The agent is on: an empty schedule is refused, and the form says why. */
  agentEnabled: boolean;
}) {
  const t = useTranslations();
  const [description, setDescription] = useState(props.businessDescription);
  const [hours, setHours] = useState(props.openingHours);
  const [alwaysOpen, setAlwaysOpen] = useState(props.alwaysOpen);
  const noSchedule =
    !alwaysOpen &&
    Object.values(hours).every((periods) => periods.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await saveAgentProfileAction({
        businessDescription: description,
        openingHours: hours,
        alwaysOpen,
      });
      if (result.ok) toast.success(t("agentSettings.saved"));
      else if (result.code === "VALIDATION")
        setError(
          t(
            props.agentEnabled && noSchedule
              ? "agentSettings.scheduleRequired"
              : "agentSettings.invalidProfile",
          ),
        );
      else toast.error(t(`errors.${result.code}`));
    });
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-5 rounded-2xl border border-black/7 bg-white p-5"
    >
      {props.part === "description" && (
        <h2 className="text-base font-semibold">
          {t("agentSettings.profileTitle")}
        </h2>
      )}

      {props.part === "description" && (
        <div className="grid gap-1.5">
          <label htmlFor="agent-description" className="text-sm font-medium">
            {t("agentSettings.description")}
          </label>
          <textarea
            id="agent-description"
            value={description}
            maxLength={1000}
            onChange={(e) => setDescription(e.target.value)}
            aria-describedby="agent-description-hint"
            className={textarea}
          />
          <p
            id="agent-description-hint"
            className="text-xs text-muted-foreground"
          >
            {t("agentSettings.descriptionHint")}
          </p>
        </div>
      )}

      {props.part === "hours" && (
        <ScheduleFields
          openingHours={hours}
          alwaysOpen={alwaysOpen}
          onHoursChange={setHours}
          onAlwaysOpenChange={setAlwaysOpen}
        />
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" className="h-9 px-5" disabled={pending}>
          {t("agentSettings.save")}
        </Button>
      </div>
    </form>
  );
}
