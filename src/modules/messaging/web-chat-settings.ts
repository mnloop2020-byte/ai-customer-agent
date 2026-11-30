import { recordAuditInTx } from "@/modules/audit/record";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { env } from "@/shared/config/env";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";

/** Whether the workspace's public chat page is on, and its link. Owner and staff may read it. */
export async function getWebChatSettings(headers: Headers): Promise<{ enabled: boolean; url: string }> {
  const ctx = await requireWorkspaceContext(headers);
  const org = await scopedDb(ctx).organization.findUniqueOrThrow({
    where: { id: ctx.workspaceId },
    select: { slug: true, webChatEnabled: true },
  });
  return { enabled: org.webChatEnabled, url: new URL(`/chat/${org.slug}`, env.BETTER_AUTH_URL).toString() };
}

/**
 * Turns the public chat page on or off (owner only; staff → FORBIDDEN). Setting the current value is a
 * no-op. The write is conditional ("only if it differs"), so two simultaneous clicks give one audit row.
 */
export async function setWebChatEnabled(headers: Headers, enabled: boolean): Promise<void> {
  if (typeof enabled !== "boolean") throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });

  await scopedDb(ctx).$transaction(async (tx) => {
    const { count } = await tx.organization.updateMany({
      where: { id: ctx.workspaceId, webChatEnabled: !enabled },
      data: { webChatEnabled: enabled },
    });
    if (count === 0) return;
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: enabled ? "webchat.enabled" : "webchat.disabled",
      entityType: "Workspace",
      entityId: ctx.workspaceId,
    });
  });
}
