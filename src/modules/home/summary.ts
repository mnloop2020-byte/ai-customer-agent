import { isOpenAt, wallClock } from "@/modules/agent/hours";
import { loadScheduleInTx } from "@/modules/agent/settings";
import { attentionWhere, awaitingReplyWhere, dueTodayWhere, needsHumanWhere } from "@/modules/crm/contacts";
import { templateAllowsAppointments } from "@/modules/crm/templates";
import { startOfDayIn, startOfMonthIn, startOfNextDayIn } from "@/modules/crm/time";
import { getWorkspaceProfile } from "@/modules/crm/workspace-template";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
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
  /** hasEverRun: any agent run at all, ever — false shows the set-up pointer instead of a quiet week. */
  agentWeek: { answered: number; handedOff: number; answeredWhileClosed: number; hasEverRun: boolean };
  /** Owner only; null for staff (the queries are not even run). */
  deals: { closedCount: number; closed: MoneyTotal[]; expected: MoneyTotal[] } | null;
};

const TODAY_LIMIT = 6;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The assistant's last 7 days. "Handed off" = HANDOFF + UNKNOWN (it told the customer the team will follow up).
 * "While closed" uses the plain opening hours and holidays (isOpenAt), not the customer-facing 30-minute early close.
 */
async function agentWeekOf(ctx: WorkspaceContext, now: Date): Promise<HomeSummary["agentWeek"]> {
  const since = new Date(now.getTime() - WEEK_MS);
  const db = scopedDb(ctx);
  const [runs, schedule, anyRun] = await Promise.all([
    db.agentRun.findMany({
      where: { createdAt: { gte: since, lte: now }, outcome: { in: ["ANSWERED", "HANDOFF", "UNKNOWN"] } },
      select: { outcome: true, createdAt: true },
    }),
    // Loaded as of a week ago, so holidays that ended during the week are still there.
    db.$transaction((tx) => loadScheduleInTx(tx, ctx.workspaceId, since)),
    db.agentRun.findFirst({ select: { id: true } }),
  ]);
  const answered = runs.filter((r) => r.outcome === "ANSWERED");
  return {
    answered: answered.length,
    handedOff: runs.length - answered.length,
    answeredWhileClosed: answered.filter((r) => !isOpenAt(schedule, r.createdAt)).length,
    hasEverRun: anyRun !== null,
  };
}

/** Closed this month (local) and the open leads' expected value, summed per currency. No profit. */
async function dealsOf(ctx: WorkspaceContext, timeZone: string, now: Date): Promise<NonNullable<HomeSummary["deals"]>> {
  const db = scopedDb(ctx);
  const closedWhere = { status: "CONVERTED" as const, closedAt: { gte: startOfMonthIn(timeZone, now), lte: now } };
  const [closedCount, closed, expected] = await Promise.all([
    db.lead.count({ where: closedWhere }),
    db.lead.groupBy({ by: ["currency"], where: { ...closedWhere, valueAmount: { not: null } }, _sum: { valueAmount: true }, orderBy: { currency: "asc" } }),
    db.lead.groupBy({
      by: ["currency"],
      where: { status: { in: ["NEW", "QUALIFIED"] }, valueAmount: { not: null } },
      _sum: { valueAmount: true },
      orderBy: { currency: "asc" },
    }),
  ]);
  const totals = (rows: typeof closed): MoneyTotal[] =>
    rows.map((r) => ({ currency: r.currency, amount: (r._sum.valueAmount ?? 0).toFixed(2) }));
  return { closedCount, closed: totals(closed), expected: totals(expected) };
}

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

  const [needsYou, awaitingReply, attention, dueToday, unanswered, pending, todayItems, todayTotal, agentWeek, deals] = await Promise.all([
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
    agentWeekOf(ctx, now),
    ctx.role === "owner" ? dealsOf(ctx, timeZone, now) : null,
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
    agentWeek,
    deals,
  };
}
