import { APIError } from "better-auth/api";
import { z } from "zod";
import { recordAudit } from "@/modules/audit/record";
import { auth } from "@/modules/identity/auth";
import { requireWorkspaceContext, toAppRole, type AppRole } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";
import { checkRateLimit } from "@/shared/security/rate-limit";

/** Invitations a workspace may send per hour. Generous for adding staff; stops using us to send spam. */
export const INVITES_PER_HOUR = 20;

export type MemberSummary = { memberId: string; userId: string; name: string; email: string; role: AppRole };
export type InvitationSummary = { invitationId: string; email: string; status: string; expiresAt: Date };

const emailInput = z.object({ email: z.string().trim().toLowerCase().pipe(z.email()) });

/** Translates Better Auth errors into our stable codes; anything else is rethrown untouched. */
function toAppError(error: unknown): unknown {
  if (!(error instanceof APIError)) return error;
  const code = (error.body as { code?: string } | undefined)?.code ?? "";
  if (code.includes("ONLY_OWNER")) return new AppError("CONFLICT");
  if (code.includes("NOT_FOUND")) return new AppError("NOT_FOUND");
  if (error.statusCode === 403) return new AppError("FORBIDDEN");
  if (error.statusCode === 404) return new AppError("NOT_FOUND");
  if (error.statusCode === 401) return new AppError("UNAUTHENTICATED");
  if (error.statusCode === 429) return new AppError("RATE_LIMITED");
  if (error.statusCode === 400 || error.statusCode === 422) return new AppError("VALIDATION");
  return error;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toAppError(error);
  }
}

/** Owner only. The invitee always joins as staff (Better Auth "member"). */
export async function inviteMember(headers: Headers, input: { email: string }): Promise<{ invitationId: string }> {
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  const parsed = emailInput.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");

  const limit = await checkRateLimit(`invite:${ctx.workspaceId}`, { limit: INVITES_PER_HOUR, windowSec: 3600 });
  if (!limit.allowed) throw new AppError("RATE_LIMITED");

  const invitation = await call(() =>
    auth.api.createInvitation({
      headers,
      body: { email: parsed.data.email, role: "member", organizationId: ctx.workspaceId },
    }),
  );
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action: "member.invited",
    entityType: "Invitation",
    entityId: invitation.id,
  });
  return { invitationId: invitation.id };
}

/** Owner and staff. */
export async function listMembers(headers: Headers): Promise<MemberSummary[]> {
  const ctx = await requireWorkspaceContext(headers);
  const members = await prisma.member.findMany({
    where: { organizationId: ctx.workspaceId },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return members.map((m) => ({
    memberId: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: toAppRole(m.role),
  }));
}

/** Owner only. */
export async function listInvitations(headers: Headers): Promise<InvitationSummary[]> {
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  const invitations = await prisma.invitation.findMany({
    where: { organizationId: ctx.workspaceId },
    orderBy: { createdAt: "desc" },
  });
  return invitations.map((i) => ({ invitationId: i.id, email: i.email, status: i.status, expiresAt: i.expiresAt }));
}

/** Owner only. Invitations of other workspaces are NOT_FOUND. */
export async function cancelInvitation(headers: Headers, invitationId: string): Promise<void> {
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  const owned = await prisma.invitation.findFirst({
    where: { id: invitationId, organizationId: ctx.workspaceId },
    select: { id: true },
  });
  if (!owned) throw new AppError("NOT_FOUND");

  await call(() => auth.api.cancelInvitation({ headers, body: { invitationId } }));
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action: "invitation.cancelled",
    entityType: "Invitation",
    entityId: invitationId,
  });
}

/** Owner only. Members of other workspaces are NOT_FOUND; the last owner cannot be removed (CONFLICT). */
export async function removeMember(headers: Headers, memberId: string): Promise<void> {
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  const target = await prisma.member.findFirst({
    where: { id: memberId, organizationId: ctx.workspaceId },
    select: { id: true, role: true },
  });
  if (!target) throw new AppError("NOT_FOUND");

  if (target.role === "owner") {
    const owners = await prisma.member.count({ where: { organizationId: ctx.workspaceId, role: "owner" } });
    if (owners <= 1) throw new AppError("CONFLICT");
  }

  await call(() =>
    auth.api.removeMember({ headers, body: { memberIdOrEmail: memberId, organizationId: ctx.workspaceId } }),
  );
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorType: "USER",
    actorId: ctx.userId,
    action: "member.removed",
    entityType: "Member",
    entityId: memberId,
  });
}

export type InvitationPreview =
  | { state: "pending"; workspaceName: string; inviterName: string; email: string }
  | { state: "unavailable" };

/**
 * What the invitation page may show to whoever holds the link (the id is an unguessable secret
 * sent only to the invited email). Expired, cancelled, used or unknown invitations reveal nothing.
 */
export async function getInvitationPreview(invitationId: string): Promise<InvitationPreview> {
  const invitation = await prisma.invitation.findUnique({
    where: { id: invitationId },
    include: { organization: { select: { name: true } }, inviter: { select: { name: true } } },
  });
  if (!invitation || invitation.status !== "pending" || invitation.expiresAt < new Date()) {
    return { state: "unavailable" };
  }
  return {
    state: "pending",
    workspaceName: invitation.organization.name,
    inviterName: invitation.inviter.name,
    email: invitation.email,
  };
}

/**
 * For the invitee: must be signed in with the invited email. Joins as staff and makes the workspace active.
 * Expired, cancelled or unknown invitations are NOT_FOUND; a different signed-in email is FORBIDDEN.
 */
export async function acceptInvitation(headers: Headers, invitationId: string): Promise<{ workspaceId: string }> {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED");

  const result = await call(() => auth.api.acceptInvitation({ headers, body: { invitationId } }));
  const workspaceId = result?.invitation.organizationId;
  const memberId = result?.member.id;
  if (!workspaceId || !memberId) throw new AppError("NOT_FOUND");

  await call(() => auth.api.setActiveOrganization({ headers, body: { organizationId: workspaceId } }));
  await recordAudit({
    workspaceId,
    actorType: "USER",
    actorId: session.user.id,
    action: "member.joined",
    entityType: "Member",
    entityId: memberId,
  });
  return { workspaceId };
}
