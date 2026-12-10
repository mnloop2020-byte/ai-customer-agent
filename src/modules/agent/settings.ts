import { z } from "zod";
import { recordAuditInTx } from "@/modules/audit/record";
import type { Tx } from "@/modules/crm/activity";
import { EMPTY_HOURS, hasSchedule, openingHoursSchema, type OpeningHours, type Schedule } from "@/modules/agent/hours";
import { cleanedText } from "@/modules/messaging/body";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { env } from "@/shared/config/env";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// The agent's per-workspace settings: on/off (owner only), the business description, the opening hours and
// "always open". The row is created on first save; until then the defaults apply (agent off, empty profile).
// The agent can only be on with a schedule (hours or always open, Part 4c).

export type AgentSettingsView = {
  enabled: boolean;
  businessDescription: string;
  openingHours: OpeningHours;
  /** A 24 h business: no weekly hours needed (Part 4c). */
  alwaysOpen: boolean;
  /** Hours or always open: without one the agent cannot be turned on (the screen says so). */
  scheduled: boolean;
  /** OPENROUTER_API_KEY is set: without it the agent cannot be turned on. */
  configured: boolean;
  activeItemCount: number;
};

const profileSchema = z.object({
  businessDescription: z.union([z.literal(""), cleanedText(0, 1000)]),
  openingHours: openingHoursSchema,
  alwaysOpen: z.boolean(),
});

type ProfileInput = { businessDescription: string; openingHours: OpeningHours; alwaysOpen: boolean };

/** Weekly hours or always open: the agent cannot be on without one of them. */
const scheduled = (value: { openingHours: OpeningHours; alwaysOpen: boolean }) =>
  hasSchedule({ ...value, closures: [], timeZone: "UTC" });

const DAY_MS = 24 * 60 * 60 * 1000;

/** Stored hours, or empty hours if the stored value is somehow invalid (never trust JSON columns blindly). */
function readHours(value: unknown): OpeningHours {
  const parsed = openingHoursSchema.safeParse(value);
  return parsed.success ? parsed.data : EMPTY_HOURS;
}

/**
 * Creates the workspace's settings row if missing, then locks it until the transaction ends. Safe under
 * concurrency (skipDuplicates instead of upsert, which can fail with P2002 when two first saves race).
 * Catalog writes also take this lock, so the 300-item cap cannot be passed by concurrent creates.
 */
export async function ensureSettingsRowInTx(tx: Tx, workspaceId: string): Promise<void> {
  await tx.agentSettings.createMany({ data: { workspaceId }, skipDuplicates: true });
  await tx.$queryRaw`SELECT "id" FROM "agent_settings" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
}

/** The workspace's settings inside a scoped transaction (defaults when there is no row yet). */
export async function loadAgentSettingsInTx(
  tx: Tx,
): Promise<{ enabled: boolean; businessDescription: string; openingHours: OpeningHours; alwaysOpen: boolean }> {
  const row = await tx.agentSettings.findFirst({
    select: { enabled: true, businessDescription: true, openingHours: true, alwaysOpen: true },
  });
  if (!row) return { enabled: false, businessDescription: "", openingHours: EMPTY_HOURS, alwaysOpen: false };
  return {
    enabled: row.enabled,
    businessDescription: row.businessDescription,
    openingHours: readHours(row.openingHours),
    alwaysOpen: row.alwaysOpen,
  };
}

/**
 * The workspace's schedule (Part 4c): weekly hours, always open, its time zone and the holidays that have not
 * ended (end date ≥ two days ago in UTC, which covers "yesterday" in every time zone). DATE columns come back
 * as UTC midnight, so their UTC date is the stored date.
 */
export async function loadScheduleInTx(tx: Tx, workspaceId: string, now: Date = new Date()): Promise<Schedule> {
  const [org, settings, closures] = await Promise.all([
    tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { timezone: true } }),
    loadAgentSettingsInTx(tx),
    tx.closure.findMany({
      where: { endDate: { gte: new Date(now.getTime() - 2 * DAY_MS) } },
      select: { name: true, startDate: true, endDate: true, note: true },
      orderBy: { startDate: "asc" },
    }),
  ]);
  return {
    openingHours: settings.openingHours,
    alwaysOpen: settings.alwaysOpen,
    timeZone: org.timezone,
    closures: closures.map((c) => ({
      name: c.name,
      startDate: c.startDate.toISOString().slice(0, 10),
      endDate: c.endDate.toISOString().slice(0, 10),
      note: c.note,
    })),
  };
}

/** Owner and staff may read. Reading never creates the row. */
export async function getAgentSettings(headers: Headers): Promise<AgentSettingsView> {
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const [settings, activeItemCount] = await Promise.all([
    loadAgentSettingsInTx(db),
    db.knowledgeItem.count({ where: { status: "ACTIVE" } }),
  ]);
  return { ...settings, scheduled: scheduled(settings), configured: Boolean(env.OPENROUTER_API_KEY), activeItemCount };
}

/**
 * Owner and staff: saves the description, opening hours and always open. Invalid input → VALIDATION, nothing
 * saved; so is an empty schedule (no hours, not always open) while the agent is on.
 */
export async function saveAgentProfile(headers: Headers, input: ProfileInput): Promise<void> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);

  await scopedDb(ctx).$transaction(async (tx) => {
    await ensureSettingsRowInTx(tx, ctx.workspaceId);
    const { enabled } = await loadAgentSettingsInTx(tx); // the row is locked: no enable can slip in between
    if (enabled && !scheduled(parsed.data)) throw new AppError("VALIDATION");
    await tx.agentSettings.updateMany({ data: parsed.data });
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: "agent.profile_updated",
      entityType: "AgentSettings",
    });
  });
}

/**
 * Owner only (staff → FORBIDDEN). Turning on needs OPENROUTER_API_KEY and a schedule (else VALIDATION); turning
 * off is always allowed. Setting the current value is a no-op: the write is conditional, so one audit row per change.
 */
export async function setAgentEnabled(headers: Headers, enabled: boolean): Promise<void> {
  if (typeof enabled !== "boolean") throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  if (enabled && !env.OPENROUTER_API_KEY) throw new AppError("VALIDATION");

  await scopedDb(ctx).$transaction(async (tx) => {
    if (enabled) {
      await ensureSettingsRowInTx(tx, ctx.workspaceId);
      if (!scheduled(await loadAgentSettingsInTx(tx))) throw new AppError("VALIDATION");
    }
    const { count } = await tx.agentSettings.updateMany({ where: { enabled: !enabled }, data: { enabled } });
    if (count === 0) return;
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: enabled ? "agent.enabled" : "agent.disabled",
      entityType: "Workspace",
      entityId: ctx.workspaceId,
    });
  });
}
