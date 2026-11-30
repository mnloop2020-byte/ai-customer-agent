// Server-only: reads the database. Client components import templates.ts instead.
import { isWorkspaceTemplate, type WorkspaceTemplate } from "@/modules/crm/templates";
import { instantFromWallClock } from "@/modules/crm/time";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

/**
 * A date and time typed by staff (`datetime-local`, e.g. "2026-11-29T17:00") as the instant it means in the
 * active workspace's time zone — the zone every CRM screen displays in, whatever zone the browser is in.
 */
export async function workspaceInstant(headers: Headers, value: string): Promise<Date> {
  const ctx = await requireWorkspaceContext(headers);
  const { timezone } = await prisma.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId }, select: { timezone: true } });
  const instant = typeof value === "string" ? instantFromWallClock(timezone, value) : null;
  if (!instant) throw new AppError("VALIDATION");
  return instant;
}

/** The active workspace's template (Organization is not a tenant table, so it is read directly). */
export async function getWorkspaceTemplate(ctx: WorkspaceContext): Promise<WorkspaceTemplate> {
  const workspace = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { template: true },
  });
  return isWorkspaceTemplate(workspace.template) ? workspace.template : "GENERAL";
}

export type WorkspaceProfile = { template: WorkspaceTemplate; country: string; timeZone: string };

/** What CRM screens need about the active workspace: business type, country (currency) and time zone (dates). */
export async function getWorkspaceProfile(ctx: WorkspaceContext): Promise<WorkspaceProfile> {
  const workspace = await prisma.organization.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { template: true, country: true, timezone: true },
  });
  return {
    template: isWorkspaceTemplate(workspace.template) ? workspace.template : "GENERAL",
    country: workspace.country,
    timeZone: workspace.timezone,
  };
}
