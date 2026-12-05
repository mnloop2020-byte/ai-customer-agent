import { z } from "zod";
import { requireWorkspaceContext, toAppRole } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { myMember } from "./member";

// How each member wants to be alerted, per workspace (spec §5.3). Rows are created on first save; a missing row
// means the defaults: email on for owners (usually away from the app), off for staff; outside hours SILENT.

export type OutsideHours = "SILENT" | "VIBRATE";
export type MemberAlertSettings = { emailEnabled: boolean; outsideHours: OutsideHours };
export type MyNotificationSettings = MemberAlertSettings & { email: string };

const inputSchema = z.object({ emailEnabled: z.boolean(), outsideHours: z.enum(["SILENT", "VIBRATE"]) }).strict();

function defaultsFor(role: string): MemberAlertSettings {
  return { emailEnabled: toAppRole(role) === "owner", outsideHours: "SILENT" };
}

/** The signed-in member's settings in the active workspace (defaults when never saved) and their email address. */
export async function getMyNotificationSettings(headers: Headers): Promise<MyNotificationSettings> {
  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  const [row, user] = await Promise.all([
    scopedDb(ctx).notificationSettings.findUnique({
      where: { workspaceId_memberId: { workspaceId: ctx.workspaceId, memberId: member.id } },
      select: { emailEnabled: true, outsideHours: true },
    }),
    prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { email: true } }),
  ]);
  return { ...(row ?? defaultsFor(member.role)), email: user.email };
}

/** Saves the signed-in member's own settings (upsert). Invalid input → VALIDATION. */
export async function saveMyNotificationSettings(
  headers: Headers,
  input: { emailEnabled: boolean; outsideHours: OutsideHours },
): Promise<void> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  await scopedDb(ctx).notificationSettings.upsert({
    where: { workspaceId_memberId: { workspaceId: ctx.workspaceId, memberId: member.id } },
    create: { workspaceId: ctx.workspaceId, memberId: member.id, ...parsed.data },
    update: parsed.data,
  });
}

/** Settings of the given members of one workspace, with defaults filled in (used when sending an alert). */
export async function settingsForMembers(
  workspaceId: string,
  members: Array<{ memberId: string; role: string }>,
): Promise<Map<string, MemberAlertSettings>> {
  const rows = await scopedDb({ workspaceId }).notificationSettings.findMany({
    where: { memberId: { in: members.map((m) => m.memberId) } },
    select: { memberId: true, emailEnabled: true, outsideHours: true },
  });
  const saved = new Map(rows.map((r) => [r.memberId, { emailEnabled: r.emailEnabled, outsideHours: r.outsideHours }]));
  return new Map(members.map((m) => [m.memberId, saved.get(m.memberId) ?? defaultsFor(m.role)]));
}
