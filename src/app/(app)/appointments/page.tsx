import { CalendarCheck, CalendarClock, ChevronDown } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { listAppointmentRequests, type AppointmentItem } from "@/modules/crm/appointments";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { cn } from "@/shared/ui/cn";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";
import { PendingCard } from "./pending-card";

const STATUS_TONE = {
  PENDING: "bg-attention-soft text-attention",
  CONFIRMED: "bg-success-soft text-success",
  DECLINED: "bg-black/5 text-ink-2",
  CANCELLED: "bg-black/5 text-ink-2",
} as const;

/** "YYYY-MM-DD" of an instant in the workspace time zone (groups the agenda by the clinic's day, not the server's). */
function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

/** Clinics only: requests waiting for staff, the confirmed agenda by day, and the latest past ones (folded). */
export default async function AppointmentsPage() {
  const requestHeaders = await headers();
  const ctx = await requireWorkspaceContext(requestHeaders);
  const profile = await getWorkspaceProfile(ctx);
  if (!templateAllowsAppointments(profile.template)) notFound();

  const [list, t, format] = await Promise.all([listAppointmentRequests(requestHeaders), getTranslations(), getFormatter()]);
  const timeZone = profile.timeZone;
  const now = new Date();
  const total = list.pending.length + list.upcoming.length + list.past.length;

  const today = dayKey(now, timeZone);
  const tomorrow = dayKey(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone);
  const days = new Map<string, AppointmentItem[]>();
  for (const item of list.upcoming) {
    const key = dayKey(item.confirmedFor!, timeZone);
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  const dayLabel = (key: string, sample: Date) =>
    key === today
      ? t("appointments.today")
      : key === tomorrow
        ? t("appointments.tomorrow")
        : format.dateTime(sample, { weekday: "long", day: "numeric", month: "long", timeZone });
  const time = (date: Date) => format.dateTime(date, { hour: "numeric", minute: "2-digit", timeZone });

  if (total === 0) {
    return (
      <div className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-6 sm:px-8">
        <h1 className="text-2xl font-semibold">{t("appointments.title")}</h1>
        <section className="grid min-h-[50dvh] place-items-center">
          <div className="grid max-w-md justify-items-center gap-3 text-center">
            <span className="grid size-14 place-items-center rounded-2xl bg-night text-dawn" aria-hidden>
              <CalendarClock className="size-6" strokeWidth={1.8} />
            </span>
            <h2 className="text-lg font-semibold">{t("appointments.emptyTitle")}</h2>
            <p className="text-sm leading-7 text-muted-foreground">{t("appointments.emptyBody")}</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-6 sm:px-8">
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold">{t("appointments.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("appointments.summary", { pending: list.pending.length, today: days.get(today)?.length ?? 0 })}
        </p>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        {/* Waiting for staff: the part that needs action comes first (start side). */}
        <section aria-labelledby="pending-heading" className="grid gap-3">
          <h2 id="pending-heading" className="flex items-center gap-2 text-[15px] font-semibold">
            {t("appointments.pending")}
            {list.pending.length > 0 && (
              <span className="rounded-full bg-dawn px-2 py-px text-xs font-bold text-dawn-ink tabular-nums">
                {format.number(list.pending.length)}
              </span>
            )}
          </h2>
          {list.pending.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-black/10 px-4 py-8 text-center text-sm text-muted-foreground">
              {t("appointments.nonePending")}
            </p>
          ) : (
            <ul className="grid gap-3">
              {list.pending.map((item) => (
                <PendingCard key={item.id} item={item} timeZone={timeZone} now={now} />
              ))}
            </ul>
          )}
        </section>

        {/* The confirmed agenda, grouped by the clinic's calendar day. */}
        <section aria-labelledby="upcoming-heading" className="grid gap-3">
          <h2 id="upcoming-heading" className="text-[15px] font-semibold">
            {t("appointments.upcoming")}
          </h2>
          {days.size === 0 ? (
            <p className="rounded-2xl border border-dashed border-black/10 px-4 py-8 text-center text-sm text-muted-foreground">
              {t("appointments.noneUpcoming")}
            </p>
          ) : (
            <div className="grid gap-4 rounded-2xl border border-black/7 bg-white p-4">
              {[...days].map(([key, items]) => (
                <div key={key} className="grid gap-2">
                  <h3 className={cn("text-[12.5px] font-semibold", key === today ? "text-brand" : "text-muted-foreground")}>
                    {dayLabel(key, items[0].confirmedFor!)}
                  </h3>
                  <ul className="grid gap-1.5">
                    {items.map((item) => (
                      <li key={item.id} className="flex items-center gap-3 rounded-xl px-1 py-1">
                        <span className="w-16 shrink-0 rounded-lg bg-night px-2 py-1.5 text-center text-[12.5px] font-semibold text-night-ink tabular-nums">
                          {time(item.confirmedFor!)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <Link href={`/customers/${item.contactId}`} className="block truncate text-sm font-semibold hover:underline">
                            <bdi>{item.contactName}</bdi>
                          </Link>
                          <p className="truncate text-[12.5px] text-muted-foreground">
                            <bdi>{item.service}</bdi>
                            {item.decidedByName && <> · {t("appointments.confirmedBy", { name: item.decidedByName })}</>}
                          </p>
                        </div>
                        <CalendarCheck className="size-4 shrink-0 text-success" aria-hidden />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {list.past.length > 0 && (
        <details className="group rounded-2xl border border-black/7 bg-white">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-[15px] font-semibold [&::-webkit-details-marker]:hidden">
            {t("appointments.past")}
            <span className="text-sm font-normal text-muted-foreground tabular-nums">{format.number(list.past.length)}</span>
            <ChevronDown className="ms-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <ul className="grid divide-y divide-black/5 border-t border-black/7">
            {list.past.map((item) => {
              const when =
                item.status === "CONFIRMED" && item.confirmedFor
                  ? format.dateTime(item.confirmedFor, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone })
                  : item.preferredTimeText;
              const by = item.decidedByName
                ? t(item.status === "CONFIRMED" ? "appointments.confirmedBy" : "appointments.declinedBy", { name: item.decidedByName })
                : null;
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <CustomerAvatar id={item.contactId} name={item.contactName} className="size-8 text-xs" />
                  <div className="min-w-0 flex-1">
                    <Link href={`/customers/${item.contactId}`} className="text-sm font-semibold hover:underline">
                      <bdi>{item.contactName}</bdi>
                    </Link>
                    <p className="text-[12.5px] text-muted-foreground">
                      <bdi>{item.service}</bdi> · <bdi>{when}</bdi>
                      {by && <> · {by}</>}
                      {item.status === "DECLINED" && item.declineReason && (
                        <>
                          {" "}
                          · {t("appointments.reason")}{" "}
                          <bdi>{item.declineReason}</bdi>
                        </>
                      )}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold",
                      STATUS_TONE[item.status],
                    )}
                  >
                    <span className="size-1.5 rounded-full bg-current" aria-hidden />
                    {t(`customer.appointment.status.${item.status}`)}
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
