import { CalendarClock } from "lucide-react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listAppointmentRequests, type AppointmentItem } from "@/modules/crm/appointments";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { AppointmentRow } from "./appointment-row";

/** Clinics only: pending requests first, then upcoming confirmed ones, then the latest past ones. */
export default async function AppointmentsPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const profile = await getWorkspaceProfile(ctx);
  if (!templateAllowsAppointments(profile.template)) notFound();

  const [list, t] = await Promise.all([listAppointmentRequests(requestHeaders), getTranslations("appointments")]);
  const now = new Date();
  const total = list.pending.length + list.upcoming.length + list.past.length;

  const group = (title: string, items: AppointmentItem[], empty: string) => (
    <section className="grid gap-2">
      <h2 className="text-[12.5px] font-semibold text-muted-foreground">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="grid gap-2.5">
          {items.map((item) => (
            <AppointmentRow key={item.id} item={item} timeZone={profile.timeZone} now={now} />
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <div className="grid gap-5 px-4 py-5 sm:px-6.5">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      {total === 0 ? (
        <section className="grid min-h-[50dvh] place-items-center">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-accent text-primary" aria-hidden>
              <CalendarClock className="size-6" strokeWidth={1.8} />
            </span>
            <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
            <p className="text-sm leading-7 text-muted-foreground">{t("emptyBody")}</p>
          </div>
        </section>
      ) : (
        <>
          {group(t("pending", { count: list.pending.length }), list.pending, t("nonePending"))}
          {group(t("upcoming", { count: list.upcoming.length }), list.upcoming, t("noneUpcoming"))}
          {list.past.length > 0 && group(t("past"), list.past, t("nonePast"))}
        </>
      )}
    </div>
  );
}
