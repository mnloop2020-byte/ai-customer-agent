import { z } from "zod";
import { recordAuditInTx } from "@/modules/audit/record";
import type { Tx } from "@/modules/crm/activity";
import { requireId } from "@/modules/crm/ids";
import { wallClock } from "@/modules/agent/hours";
import { cleanedText } from "@/modules/messaging/body";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// Holidays: closed date ranges in the workspace's time zone, inclusive (Part 4c). Owner and staff manage them
// from /settings/agent; the agent's closed texts name them (agent/closed.ts). Real delete; audit carries ids
// only, never the name or the note (both are shown to customers, but they are still the owner's free text).

export type ClosureView = { id: string; name: string; startDate: string; endDate: string; note: string | null; past: boolean };

export const MAX_CLOSURES = 50;
export const MAX_CLOSURE_DAYS = 31;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `YYYY-MM-DD` that is a real calendar date (2027-02-30 is refused), as UTC midnight. */
const calendarDate = z
  .string()
  .regex(ISO_DATE)
  .transform((value) => ({ value, at: new Date(`${value}T00:00:00Z`) }))
  .refine(({ value, at }) => !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value);

const inputSchema = z
  .object({
    name: cleanedText(1, 60),
    startDate: calendarDate,
    endDate: calendarDate,
    note: z.union([cleanedText(0, 200), z.null()]).optional(),
  })
  .strict();
// The range rules are checked after parsing: Zod 4 runs object refinements even when a field already failed.

const SELECT = { id: true, name: true, startDate: true, endDate: true, note: true } as const;

const isoOf = (date: Date) => date.toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, "0");

/** The workspace's local date today, `YYYY-MM-DD`. */
async function localToday(tx: Tx, workspaceId: string, now: Date): Promise<string> {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { timezone: true } });
  const c = wallClock(org.timezone, now);
  return `${c.year}-${pad(c.month)}-${pad(c.date)}`;
}

function toView(
  row: { id: string; name: string; startDate: Date; endDate: Date; note: string | null },
  today: string,
): ClosureView {
  const endDate = isoOf(row.endDate);
  return { id: row.id, name: row.name, startDate: isoOf(row.startDate), endDate, note: row.note, past: endDate < today };
}

async function audit(tx: Tx, ctx: WorkspaceContext, action: string, id: string) {
  await recordAuditInTx(tx, {
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action,
    entityType: "Closure",
    entityId: id,
  });
}

/** Owner and staff: the workspace's holidays by start date; `past` = ended before today (workspace-local). */
export async function listClosures(headers: Headers, now: Date = new Date()): Promise<ClosureView[]> {
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const [today, rows] = await Promise.all([
    localToday(db, ctx.workspaceId, now),
    db.closure.findMany({ select: SELECT, orderBy: [{ startDate: "asc" }, { id: "asc" }] }),
  ]);
  return rows.map((row) => toView(row, today));
}

/**
 * Owner and staff: adds a holiday. Name 1–60, note 0–200 (empty → none), real dates, end ≥ start, at most 31 days,
 * not already over (end ≥ today) → else VALIDATION. Over 50 → CONFLICT (a per-workspace lock keeps the cap under
 * races).
 */
export async function addClosure(
  headers: Headers,
  input: { name: string; startDate: string; endDate: string; note?: string | null },
  now: Date = new Date(),
): Promise<ClosureView> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const { name, startDate, endDate } = parsed.data;
  const days = (endDate.at.getTime() - startDate.at.getTime()) / DAY_MS + 1;
  if (days < 1 || days > MAX_CLOSURE_DAYS) throw new AppError("VALIDATION");
  const note = parsed.data.note ? parsed.data.note : null;
  const ctx = await requireWorkspaceContext(headers);

  return scopedDb(ctx).$transaction(async (tx) => {
    const today = await localToday(tx, ctx.workspaceId, now);
    if (endDate.value < today) throw new AppError("VALIDATION");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`closure:${ctx.workspaceId}`}))`;
    if ((await tx.closure.count()) >= MAX_CLOSURES) throw new AppError("CONFLICT");
    const row = await tx.closure.create({
      data: { workspaceId: ctx.workspaceId, name, startDate: startDate.at, endDate: endDate.at, note },
      select: SELECT,
    });
    await audit(tx, ctx, "agent.closure_added", row.id);
    return toView(row, today);
  });
}

/** Owner and staff: deletes a holiday. Unknown or another workspace's → NOT_FOUND. */
export async function deleteClosure(headers: Headers, id: string): Promise<void> {
  requireId(id);
  const ctx = await requireWorkspaceContext(headers);
  await scopedDb(ctx).$transaction(async (tx) => {
    const { count } = await tx.closure.deleteMany({ where: { id } });
    if (count === 0) throw new AppError("NOT_FOUND");
    await audit(tx, ctx, "agent.closure_deleted", id);
  });
}
