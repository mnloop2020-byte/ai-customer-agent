"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { confirmAppointmentAction, declineAppointmentAction } from "@/modules/crm/actions";
import type { AppointmentItem } from "@/modules/crm/appointments";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { TimeZoneHint } from "@/shared/ui/crm/time-zone-hint";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";
import { cn } from "@/shared/ui/cn";

const STATUS_TONE = {
  PENDING: "bg-attention-soft text-attention",
  CONFIRMED: "bg-success-soft text-success",
  DECLINED: "bg-black/5 text-ink-2",
  CANCELLED: "bg-black/5 text-ink-2",
} as const;

/** One request (mockup ".ap"): pending ones get Confirm (date + time) and Decline (optional reason). */
export function AppointmentRow({ item, timeZone, now }: { item: AppointmentItem; timeZone: string; now: Date }) {
  const t = useTranslations();
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [mode, setMode] = useState<"view" | "confirm" | "decline">("view");

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const back = () => setMode("view");
    if (mode === "confirm") run(() => confirmAppointmentAction(item.id, String(form.get("when") ?? "")), back);
    else run(() => declineAppointmentAction(item.id, String(form.get("reason") ?? "") || undefined), back);
  }

  const when =
    item.status === "CONFIRMED" && item.confirmedFor
      ? format.dateTime(item.confirmedFor, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone })
      : item.preferredTimeText;
  const origin =
    item.status === "PENDING"
      ? t(item.source === "AGENT" ? "appointments.byAgent" : "appointments.byStaff", { when: format.relativeTime(item.createdAt, now) })
      : item.decidedByName
        ? t(item.status === "CONFIRMED" ? "appointments.confirmedBy" : "appointments.declinedBy", { name: item.decidedByName })
        : null;

  return (
    <li className={cn("rounded-[14px] border border-black/7 bg-white px-4 py-3", item.status !== "PENDING" && "opacity-90")}>
      <div className="flex flex-wrap items-center gap-3.5">
        <CustomerAvatar id={item.contactId} name={item.contactName} className="size-9.5 text-sm" />
        <div className="min-w-0 flex-1">
          <Link href={`/customers/${item.contactId}`} className="text-sm font-bold hover:underline">
            <bdi>{item.contactName}</bdi>
          </Link>
          <p className="text-[12.5px] text-muted-foreground">
            <bdi>{item.service}</bdi> · <span className="font-semibold text-ink-2">{when}</span>
            {origin && <> · {origin}</>}
          </p>
        </div>
        {item.status === "PENDING" && mode === "view" ? (
          <>
            <Button className="h-8" onClick={() => setMode("confirm")}>
              {t("customer.appointment.confirm")}
            </Button>
            <Button variant="outline" className="h-8 bg-white" onClick={() => setMode("decline")}>
              {t("customer.appointment.decline")}
            </Button>
          </>
        ) : item.status !== "PENDING" ? (
          <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", STATUS_TONE[item.status])}>
            <span className="size-1.5 rounded-full bg-current" aria-hidden />
            {t(`customer.appointment.status.${item.status}`)}
          </span>
        ) : null}
      </div>

      {mode !== "view" && (
        <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-2 border-t border-black/7 pt-3">
          <label className="grid min-w-56 flex-1 gap-1 text-xs text-muted-foreground">
            {mode === "confirm" ? t("customer.appointment.confirmFor") : t("customer.appointment.declineReason")}
            {mode === "confirm" ? (
              <>
                <Input name="when" type="datetime-local" required dir="ltr" autoFocus className="h-9 bg-white text-sm text-foreground" />
                <TimeZoneHint timeZone={timeZone} />
              </>
            ) : (
              <Input name="reason" maxLength={300} autoFocus className="h-9 bg-white text-sm text-foreground" />
            )}
          </label>
          <Button type="submit" className="h-9 px-4" disabled={pending}>
            {mode === "confirm" ? t("customer.appointment.confirm") : t("customer.appointment.decline")}
          </Button>
          <Button type="button" variant="ghost" className="h-9" onClick={() => setMode("view")}>
            {t("customer.cancel")}
          </Button>
        </form>
      )}
    </li>
  );
}
