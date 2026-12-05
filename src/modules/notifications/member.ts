import type { WorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

/** The signed-in user's membership in the active workspace (the context checked it exists; a race → NOT_FOUND). */
export async function myMember(ctx: WorkspaceContext): Promise<{ id: string; role: string }> {
  const member = await prisma.member.findUnique({
    where: { organizationId_userId: { organizationId: ctx.workspaceId, userId: ctx.userId } },
    select: { id: true, role: true },
  });
  if (!member) throw new AppError("NOT_FOUND");
  return member;
}
