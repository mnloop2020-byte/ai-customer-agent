import { auth } from "@/modules/identity/auth";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { AppError } from "@/shared/errors/app-error";

// Where an alert's link (/open/<workspaceId>/<conversationId>) leads (spec §5.6). The workspace id in the link is
// only a hint: membership is checked against the session. Switching is left to the client (a user action),
// because a page render — or a link prefetch — must not change the active workspace.

export type OpenTarget = "redirect" | "switch" | "not_found";

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** "redirect": the active workspace already; "switch": another workspace of this user; "not_found": anything else. */
export async function resolveOpenTarget(headers: Headers, workspaceId: string, conversationId: string): Promise<OpenTarget> {
  const ctx = await requireWorkspaceContext(headers).catch((error: unknown) => {
    // Signed in without a usable active workspace: membership below still decides.
    if (error instanceof AppError && error.code === "NOT_FOUND") return null;
    throw error;
  });
  if (!ID.test(workspaceId) || !ID.test(conversationId)) return "not_found";
  if (ctx?.workspaceId === workspaceId) return "redirect";

  const userId = ctx?.userId ?? (await sessionUserId(headers));
  const member = await prisma.member.findUnique({
    where: { organizationId_userId: { organizationId: workspaceId, userId } },
    select: { id: true },
  });
  return member ? "switch" : "not_found";
}

async function sessionUserId(headers: Headers): Promise<string> {
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED");
  return session.user.id;
}
