"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { confirmAppointmentAction, createAppointmentRequestAction, declineAppointmentAction } from "@/modules/crm/actions";
import type { ContactDetail } from "@/modules/crm/contacts";
import { Button } from "@/shared/ui/components/button";
import { Input } from "@/shared/ui/components/input";
import { cn } from "@/shared/ui/cn";
import { Section } from "./section";
import { TimeZoneHint } from "@/shared/ui/crm/time-zone-hint";
import { useCrmAction } from "@/shared/ui/crm/use-crm-action";

type Appointment = NonNullable<ContactDetail["latestAppointment"]>;
type Mode = "view" | "new" | "confirm" | "decline";

const STATUS_TONE = {
  PENDING: "bg-attention-soft text-attention",
  CONFIRMED: "bg-success-soft text-success",
  DECLINED: "bg-black/5 text-ink-2",
  CANCELLED: "bg-black/5 text-ink-2",
} as const;

/** The latest appointment request (clinics only): confirm with a date and time, decline, or record a new one. */
export function AppointmentCard({
  contactId,
  openLeadId,
  appointment,
  timeZone,
  now,
}: {
  contactId: string;
  openLeadId: string | null;
  appointment: Appointment | null;
  timeZone: string;
  now: Date;
}) {
  const t = useTranslations("customer");
  const format = useFormatter();
  const { pending, run } = useCrmAction();
  const [mode, setMode] = useState<Mode>("view");
  const back = () => setMode("view");

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (mode === "new") {
      run(
        () =>
          createAppointmentRequestAction(contactId, {
            service: String(form.get("service") ?? ""),
            preferredTimeText: String(form.get("preferredTime") ?? ""),
            leadId: openLeadId ?? undefined,
          }),
        back,
      );
    } else if (mode === "confirm" && appointment) {
      run(() => confirmAppointmentAction(appointment.id, String(form.get("when") ?? "")), back);
    } else if (mode === "decline" && appointment) {
      run(() => declineAppointmentAction(appointment.id, String(form.get("reason") ?? "") || undefined), back);
    }
  }

  const field = "h-9 bg-white text-sm text-foreground";
  const buttons = (label: string) => (
    <div className="flex gap-2">
      <Button type="submit" className="h-8 px-4" disabled={pending}>
        {label}
      </Button>
      <Button type="button" variant="ghost" className="h-8" onClick={back}>
        {t("cancel")}
      </Button>
    </div>
  );

  const status = appointment ? (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold", STATUS_TONE[appointment.status])}>
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {t(`appointment.status.${appointment.status}`)}
    </span>
  ) : undefined;

  return (
    <Section title={t("appointment.title")} action={status}>
      {mode === "new" && (
        <form onSubmit={submit} className="grid gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("appointment.service")}
            <Input name="service" required maxLength={120} className={field} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("appointment.preferredTime")}
            <Input name="preferredTime" required maxLength={120} placeholder={t("appointment.preferredTimeHint")} className={field} />
          </label>
          {buttons(t("appointment.new"))}
        </form>
      )}
      {mode === "confirm" && (
        <form onSubmit={submit} className="grid gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("appointment.confirmFor")}
            <Input name="when" type="datetime-local" required dir="ltr" className={field} />
            <TimeZoneHint timeZone={timeZone} />
          </label>
          {buttons(t("appointment.confirm"))}
        </form>
      )}
      {mode === "decline" && (
        <form onSubmit={submit} className="grid gap-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t("appointment.declineReason")}
            <Input name="reason" maxLength={300} className={field} />
          </label>
          {buttons(t("appointment.decline"))}
        </form>
      )}

      {mode === "view" &&
        (appointment ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="min-w-0 flex-1">
              <b className="font-semibold">
                <bdi>{appointment.service}</bdi>
              </b>
              <p className="text-[11.5px] text-muted-foreground">
                {appointment.status === "CONFIRMED" && appointment.confirmedFor
                  ? t("appointment.confirmedFor", {
                      date: format.dateTime(appointment.confirmedFor, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone }),
                    })
                  : t("appointment.requested", {
                      time: appointment.preferredTimeText,
                      who: appointment.source === "AGENT" ? t("appointment.agent") : t("appointment.staff"),
                      when: format.relativeTime(appointment.createdAt, now),
                    })}
              </p>
            </div>
            {appointment.status === "PENDING" ? (
              <>
                <Button className="h-8" onClick={() => setMode("confirm")}>
                  {t("appointment.confirm")}
                </Button>
                <Button variant="outline" className="h-8 bg-white" onClick={() => setMode("decline")}>
                  {t("appointment.decline")}
                </Button>
              </>
            ) : (
              <Button variant="outline" className="h-8 bg-white" onClick={() => setMode("new")}>
                + {t("appointment.new")}
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">{t("appointment.none")}</p>
            <Button variant="outline" className="h-8 bg-white" onClick={() => setMode("new")}>
              + {t("appointment.new")}
            </Button>
          </div>
        ))}
    </Section>
  );
}
