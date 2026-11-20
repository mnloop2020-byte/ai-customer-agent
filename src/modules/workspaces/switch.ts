import { auth } from "@/modules/identity/auth";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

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
