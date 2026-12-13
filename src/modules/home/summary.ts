import { wallClock } from "@/modules/agent/hours";
import { attentionWhere, awaitingReplyWhere, dueTodayWhere, needsHumanWhere } from "@/modules/crm/contacts";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { startOfDayIn, startOfNextDayIn } from "@/modules/crm/time";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";

export type MoneyTotal = { currency: string; amount: string };
export type TodayAppointment = { id: string; contactId: string; contactName: string; service: string; at: Date };

export type HomeSummary = {
  firstName: string;
  /** Local hour 04:00–11:59 → morning, otherwise evening. */
  greeting: "morning" | "evening";
  timeZone: string;
  /** Contacts needing attention + follow-ups due today + pending requests + open unanswered questions. */
  waitingTotal: number;
  waiting: { needsYou: number; awaitingReply: number; dueToday: number; pendingAppointments: number | null; unanswered: number };
  /** null = the template has no appointments. At most `TODAY_LIMIT` items, soonest first. */
  todayAppointments: { items: TodayAppointment[]; total: number } | null;
  agentWeek: { answered: number; handedOff: number; answeredWhileClosed: number };
  /** Owner only; null for staff (the queries are not even run). */
  deals: { closedCount: number; closed: MoneyTotal[]; expected: MoneyTotal[] } | null;
};

const TODAY_LIMIT = 6;

/**
 * Everything the Home page shows, in one round of parallel queries. Each "waiting" count uses the same
 * where-clause as the list its card opens (customers filters, appointments page), so the numbers always match.
 */
export async function getHomeSummary(headers: Headers, now: Date = new Date()): Promise<HomeSummary> {
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const [profile, user] = await Promise.all([
    getWorkspaceProfile(ctx),
    prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { name: true } }),
  ]);
  const { timeZone } = profile;
  const withAppointments = templateAllowsAppointments(profile.template);
  const dayStart = startOfDayIn(timeZone, now);
  const dayEnd = startOfNextDayIn(timeZone, now);

  const [needsYou, awaitingReply, attention, dueToday, unanswered, pending, todayItems, todayTotal] = await Promise.all([
    db.contact.count({ where: needsHumanWhere }),
    db.contact.count({ where: awaitingReplyWhere }),
    db.contact.count({ where: attentionWhere }),
    db.contact.count({ where: dueTodayWhere(dayEnd) }),
    db.unansweredQuestion.count({ where: { status: "OPEN" } }),
    withAppointments ? db.appointmentRequest.count({ where: { status: "PENDING" } }) : null,
    withAppointments
      ? db.appointmentRequest.findMany({
          where: { status: "CONFIRMED", confirmedFor: { gte: dayStart, lt: dayEnd } },
          orderBy: [{ confirmedFor: "asc" }, { id: "asc" }],
          take: TODAY_LIMIT,
          select: { id: true, contactId: true, service: true, confirmedFor: true, contact: { select: { displayName: true } } },
        })
      : null,
    withAppointments ? db.appointmentRequest.count({ where: { status: "CONFIRMED", confirmedFor: { gte: dayStart, lt: dayEnd } } }) : null,
  ]);

  const hour = wallClock(timeZone, now).hour;
  return {
    firstName: user.name.trim().split(/\s+/)[0] ?? "",
    greeting: hour >= 4 && hour < 12 ? "morning" : "evening",
    timeZone,
    waitingTotal: attention + dueToday + (pending ?? 0) + unanswered,
    waiting: { needsYou, awaitingReply, dueToday, pendingAppointments: pending, unanswered },
    todayAppointments:
      todayItems && todayTotal !== null
        ? {
            items: todayItems.map((a) => ({
              id: a.id,
              contactId: a.contactId,
              contactName: a.contact.displayName,
              service: a.service,
              at: a.confirmedFor!,
            })),
            total: todayTotal,
          }
        : null,
    agentWeek: { answered: 0, handedOff: 0, answeredWhileClosed: 0 },
    deals: null,
  };
}
