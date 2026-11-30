import { z } from "zod";
import { recordAuditInTx } from "@/modules/audit/record";
import type { Tx } from "@/modules/crm/activity";
import { EMPTY_HOURS, openingHoursSchema, type OpeningHours } from "@/modules/agent/hours";
import { cleanedText } from "@/modules/messaging/body";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { env } from "@/shared/config/env";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

// The agent's per-workspace settings: on/off (owner only), the business description and the opening hours.
// The row is created on first save; until then the defaults apply (agent off, empty profile).

export type AgentSettingsView = {
  enabled: boolean;
  businessDescription: string;
  openingHours: OpeningHours;
  /** OPENROUTER_API_KEY is set: without it the agent cannot be turned on. */
  configured: boolean;
  activeItemCount: number;
};

const profileSchema = z.object({
  businessDescription: z.union([z.literal(""), cleanedText(0, 1000)]),
  openingHours: openingHoursSchema,
});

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
): Promise<{ enabled: boolean; businessDescription: string; openingHours: OpeningHours }> {
  const row = await tx.agentSettings.findFirst({ select: { enabled: true, businessDescription: true, openingHours: true } });
  if (!row) return { enabled: false, businessDescription: "", openingHours: EMPTY_HOURS };
  return { enabled: row.enabled, businessDescription: row.businessDescription, openingHours: readHours(row.openingHours) };
}

/** Owner and staff may read. Reading never creates the row. */
export async function getAgentSettings(headers: Headers): Promise<AgentSettingsView> {
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);
  const [settings, activeItemCount] = await Promise.all([
    loadAgentSettingsInTx(db),
    db.knowledgeItem.count({ where: { status: "ACTIVE" } }),
  ]);
  return { ...settings, configured: Boolean(env.OPENROUTER_API_KEY), activeItemCount };
}

/** Owner and staff: saves the description and opening hours. Invalid input → VALIDATION, nothing saved. */
export async function saveAgentProfile(
  headers: Headers,
  input: { businessDescription: string; openingHours: OpeningHours },
): Promise<void> {
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);

  await scopedDb(ctx).$transaction(async (tx) => {
    await ensureSettingsRowInTx(tx, ctx.workspaceId);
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
 * Owner only (staff → FORBIDDEN). Turning on needs OPENROUTER_API_KEY (else VALIDATION); turning off is
 * always allowed. Setting the current value is a no-op: the write is conditional, so one audit row per change.
 */
export async function setAgentEnabled(headers: Headers, enabled: boolean): Promise<void> {
  if (typeof enabled !== "boolean") throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  if (enabled && !env.OPENROUTER_API_KEY) throw new AppError("VALIDATION");

  await scopedDb(ctx).$transaction(async (tx) => {
    if (enabled) await ensureSettingsRowInTx(tx, ctx.workspaceId);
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
