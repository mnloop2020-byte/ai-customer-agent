import { getFormatter, getTranslations } from "next-intl/server";
import type { ActivityEntry } from "@/modules/crm/activity";
import { cn } from "@/shared/ui/cn";
import { Section } from "./section";

const LEAD_STATUSES = new Set(["NEW", "QUALIFIED", "CONVERTED", "LOST"]);

/** The customer's history, newest first (mockup "السجل"). Agent events get a blue dot. */
export async function Timeline({ entries, timeZone, now }: { entries: ActivityEntry[]; timeZone: string; now: Date }) {
  const t = await getTranslations();
  const format = await getFormatter();

  function text(entry: ActivityEntry): string {
    const data = entry.data ?? {};
    switch (entry.type) {
      case "LEAD_STATUS_CHANGED": {
        const to = String(data.to ?? "");
        return t("activity.LEAD_STATUS_CHANGED", { to: LEAD_STATUSES.has(to) ? t(`leadStatus.${to}`) : to });
      }
      case "APPOINTMENT_CONFIRMED": {
        const when = typeof data.confirmedFor === "string" ? new Date(data.confirmedFor) : null;
        return t("activity.APPOINTMENT_CONFIRMED", {
          when: when ? format.dateTime(when, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }) : "",
        });
      }
      case "CONSENT_CHANGED":
        return t("activity.CONSENT_CHANGED", { status: String(data.status ?? "") });
      default:
        return t(`activity.${entry.type}`);
    }
  }

  const actor = (entry: ActivityEntry) =>
    entry.actorType === "AI" ? t("customer.timeline.agent") : entry.actorType === "SYSTEM" ? t("customer.timeline.system") : entry.actorName;

  return (
    <Section title={t("customer.timeline.title")}>
      <ol className="relative ps-4 before:absolute before:inset-y-1 before:start-1 before:w-px before:bg-black/8">
        {entries.map((entry) => (
          <li
            key={entry.id}
            className={cn(
              "relative pb-3 text-[13px] last:pb-0 before:absolute before:-start-[15px] before:top-1.5 before:size-[7px] before:rounded-full",
              entry.actorType === "AI" ? "before:bg-primary" : "before:bg-[#c9cfd9]",
            )}
          >
            {text(entry)}
            <small className="block text-[11px] text-muted-foreground">
              {format.relativeTime(entry.createdAt, now)}
              {actor(entry) && (
                <>
                  {" · "}
                  <bdi>{actor(entry)}</bdi>
                </>
              )}
            </small>
          </li>
        ))}
      </ol>
    </Section>
  );
}
