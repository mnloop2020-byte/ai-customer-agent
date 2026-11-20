import { auth } from "@/modules/identity/auth";
import { getWorkspaceContext, toAppRole, type AppRole } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

export type MyWorkspace = { id: string; name: string; role: AppRole; active: boolean };

/** Every workspace the signed-in user belongs to (for the switcher). Empty when signed out. */
export async function listMyWorkspaces(headers: Headers): Promise<MyWorkspace[]> {
  const session = await auth.api.getSession({ headers });
  if (!session) return [];
  const activeId = (session.session as { activeOrganizationId?: string | null }).activeOrganizationId;

  const memberships = await prisma.member.findMany({
    where: { userId: session.user.id },
    include: { organization: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  return memberships.map((m) => ({
    id: m.organization.id,
    name: m.organization.name,
    role: toAppRole(m.role),
    active: m.organization.id === activeId,
  }));
}

/**
 * When the session has no usable workspace (none selected, or the user was removed from it) but the user
 * still belongs to another one, activate their most recently joined workspace. Returns true if it switched.
 * Users with no membership at all are left for onboarding.
 */
export async function recoverActiveWorkspace(headers: Headers): Promise<boolean> {
  const session = await auth.api.getSession({ headers });
  if (!session || (await getWorkspaceContext(headers))) return false;

  const latest = await prisma.member.findFirst({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    select: { organizationId: true },
  });
  if (!latest) return false;

  await auth.api.setActiveOrganization({ headers, body: { organizationId: latest.organizationId } });
  return true;
}

/** Makes `workspaceId` the active workspace. Only allowed for workspaces the user is a member of (else NOT_FOUND). */
export async function switchWorkspace(headers: Headers, workspaceId: string): Promise<void> {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED");

  const membership = await prisma.member.findUnique({
    where: { organizationId_userId: { organizationId: workspaceId, userId: session.user.id } },
    select: { id: true },
  });
  if (!membership) throw new AppError("NOT_FOUND");

  await auth.api.setActiveOrganization({ headers, body: { organizationId: workspaceId } });
}
