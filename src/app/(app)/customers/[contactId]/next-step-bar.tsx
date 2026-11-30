"use client";

import { Flag } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { completeNextStepAction, setNextStepAction } from "@/modules/crm/actions";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { cn } from "@/shared/ui/cn";
import { TimeZoneHint } from "@/shared/ui/crm/time-zone-hint";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Props = { contactId: string; nextStep: { text: string; dueAt: Date } | null; dueBefore: Date; timeZone: string };

/** The orange "next step" strip (mockup ".next"), or a small form to set one. */
export function NextStepBar({ contactId, nextStep, dueBefore, timeZone }: Props) {
  const t = useTranslations("customer.nextStep");
  const tCustomer = useTranslations("customer");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [adding, setAdding] = useState(false);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const due = String(form.get("dueAt") ?? "");
    run(
      () => setNextStepAction(contactId, { text: String(form.get("text") ?? ""), dueAt: due }),
      () => setAdding(false),
    );
  }

  if (nextStep && !adding) {
    const due = nextStep.dueAt < dueBefore;
    return (
      <div
        className={cn(
          "flex flex-wrap items-center gap-2.5 rounded-xl border px-3.5 py-2.5",
          due ? "border-[#f6d6c3] bg-attention-soft text-[#7a3410]" : "border-black/7 bg-white text-ink-2",
        )}
      >
        <Flag className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          {t("label")} <b className="font-bold">{nextStep.text}</b>
        </span>
        <span className="text-xs">{format.dateTime(nextStep.dueAt, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone })}</span>
        <Button variant="outline" className="h-7 bg-white" disabled={pending} onClick={() => run(() => completeNextStepAction(contactId))}>
          {t("done")} ✓
        </Button>
      </div>
    );
  }

  if (!adding) {
    return (
      <button
        type="button"
        onClick={() => setAdding(true)}
        className="w-full rounded-xl border border-dashed border-[#cfd5df] bg-[#fbfcfd] px-3.5 py-2.5 text-start text-sm text-muted-foreground hover:bg-white"
      >
        + {t("add")}
      </button>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2 rounded-xl border border-black/7 bg-white p-3">
      <label className="grid min-w-48 flex-1 gap-1 text-xs text-muted-foreground">
        {t("text")}
        <Input name="text" required maxLength={200} defaultValue={nextStep?.text} className="h-9 bg-white text-sm text-foreground" />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        {t("due")}
        <Input name="dueAt" type="datetime-local" required className="h-9 bg-white text-sm text-foreground" dir="ltr" />
        <TimeZoneHint timeZone={timeZone} />
      </label>
      <Button type="submit" className="h-9 px-4" disabled={pending}>
        {t("save")}
      </Button>
      <Button type="button" variant="ghost" className="h-9" onClick={() => setAdding(false)}>
        {tCustomer("cancel")}
      </Button>
    </form>
  );
}
