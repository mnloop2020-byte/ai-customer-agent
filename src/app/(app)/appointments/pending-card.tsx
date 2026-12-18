"use client";

import { Clock, Phone, Sparkles, UserRound } from "lucide-react";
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

/** A request waiting for staff: what and when the customer asked for, then Confirm (date + time) or Decline (optional reason). */
export function PendingCard({ item, timeZone, now }: { item: AppointmentItem; timeZone: string; now: Date }) {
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

  const byAgent = item.source === "AGENT";
  // The number the customer gave the agent for a call back wins over the contact's own (spec §10).
  const phone = item.callbackPhone ?? item.contactPhone;
  const OriginIcon = byAgent ? Sparkles : UserRound;

  return (
    <li className="grid gap-3.5 rounded-2xl border border-black/7 bg-white p-4">
      <div className="flex items-start gap-3">
        <CustomerAvatar id={item.contactId} name={item.contactName} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <Link href={`/customers/${item.contactId}`} className="text-[15px] font-bold hover:underline">
            <bdi>{item.contactName}</bdi>
          </Link>
          <p className="flex flex-wrap items-center gap-1 text-[12.5px] text-muted-foreground">
            <OriginIcon className={byAgent ? "size-3.5 text-dawn" : "size-3.5"} aria-hidden />
            {t(byAgent ? "appointments.byAgent" : "appointments.byStaff", { when: format.relativeTime(item.createdAt, now) })}
            {item.windowExpired && (
              <span className="ms-1 rounded-full bg-attention/10 px-2 py-0.5 text-[11.5px] font-medium text-attention">
                {t("appointments.windowExpired")}
              </span>
            )}
          </p>
          <p className="mt-0.5 flex items-center gap-1 text-[12.5px]">
            <Phone className="size-3.5 text-muted-foreground" aria-hidden />
            {phone ? (
              <a href={`tel:${phone}`} className="font-medium hover:underline" aria-label={`${t("appointments.call")} ${phone}`}>
                <bdi dir="ltr">{phone}</bdi>
              </a>
            ) : (
              <span className="text-muted-foreground">{t("appointments.noPhone")}</span>
            )}
          </p>
        </div>
      </div>

      <dl className="grid gap-2 rounded-xl bg-canvas px-3.5 py-2.5 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-[11.5px] text-muted-foreground">{t("appointments.service")}</dt>
          <dd className="font-semibold">
            <bdi>{item.service}</bdi>
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11.5px] text-muted-foreground">{t("appointments.preferred")}</dt>
          <dd className="flex items-center gap-1.5 font-semibold">
            <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <bdi>{item.preferredTimeText}</bdi>
          </dd>
        </div>
      </dl>

      {mode === "view" ? (
        <div className="flex flex-wrap gap-2">
          <Button className="h-9 flex-1 rounded-xl px-4 sm:flex-none" onClick={() => setMode("confirm")}>
            {t("customer.appointment.confirm")}
          </Button>
          <Button variant="outline" className="h-9 rounded-xl bg-white px-4" onClick={() => setMode("decline")}>
            {t("customer.appointment.decline")}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2 border-t border-black/7 pt-3">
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
          <Button type="submit" className="h-9 rounded-xl px-4" disabled={pending}>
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
