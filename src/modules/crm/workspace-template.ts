// Server-only: reads the database. Client components import templates.ts instead.
import { isWorkspaceTemplate, type WorkspaceTemplate } from "@/modules/crm/templates";
import type { WorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";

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
