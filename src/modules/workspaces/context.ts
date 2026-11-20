import { auth } from "@/modules/identity/auth";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

export type AppRole = "owner" | "staff";

export type WorkspaceContext = {
  userId: string;
  workspaceId: string;
  role: AppRole;
};

/** Better Auth role → app role. Anything that is not "owner" is treated as staff (least privilege). */
export function toAppRole(role: string): AppRole {
  return role === "owner" ? "owner" : "staff";
}

async function resolve(headers: Headers): Promise<{ userId: string | null; context: WorkspaceContext | null }> {
  const session = await auth.api.getSession({ headers });
  if (!session) return { userId: null, context: null };

  const userId = session.user.id;
  const workspaceId = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;
  if (!workspaceId) return { userId, context: null };

  // Read membership on every request (not from the session) so removals take effect immediately.
  const member = await prisma.member.findUnique({
    where: { organizationId_userId: { organizationId: workspaceId, userId } },
    select: { role: true },
  });
  if (!member) return { userId, context: null };

  return { userId, context: { userId, workspaceId, role: toAppRole(member.role) } };
}

/** The verified user + active workspace + role for this request, or null. Never trusts client-sent ids. */
export async function getWorkspaceContext(headers: Headers): Promise<WorkspaceContext | null> {
  return (await resolve(headers)).context;
}

/**
 * Like getWorkspaceContext but throws:
 * UNAUTHENTICATED (no session), NOT_FOUND (no active workspace or not a member), FORBIDDEN (staff on owner-only).
 */
export async function requireWorkspaceContext(
  headers: Headers,
  opts?: { role?: "owner" },
): Promise<WorkspaceContext> {
  const { userId, context } = await resolve(headers);
  if (!userId) throw new AppError("UNAUTHENTICATED");
  if (!context) throw new AppError("NOT_FOUND");
  if (opts?.role === "owner" && context.role !== "owner") throw new AppError("FORBIDDEN");
  return context;
}
