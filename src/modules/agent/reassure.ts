import { reassureDueAt } from "@/modules/agent/after-handoff";
import { customerLocale } from "@/modules/agent/closed";
import { isClosedForCustomer } from "@/modules/agent/hours";
import { fixedReply } from "@/modules/agent/replies";
import { loadAgentSettingsInTx, loadScheduleInTx } from "@/modules/agent/settings";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { remindTeam } from "@/modules/notifications/consider";
import type { NotifyDeps } from "@/modules/notifications/notify";
import { isWatched } from "@/modules/notifications/watch";
import { isWindowOpen } from "@/modules/whatsapp/window";
import { scopedDb } from "@/shared/db/scoped";
import { isLocale } from "@/shared/i18n/config";
import { logger } from "@/shared/logging/logger";

// A customer handed off to the team and still waiting hears from us once, and the team is alerted again
// (spec 2026-12-31-agent-after-handoff §4.3). `conversation.reassureAt` says when; the sweep calls this for every
// row that is due. A staff reply or a resume clears it, so a row still due means nobody has acted.

export type ReassureResult = "sent" | "alert_only" | "watched" | "moved" | "dropped";

/** Null: nothing is due here (any more), or an unexpected error, which is logged. Never throws. */
export async function reassure(
  input: { workspaceId: string; conversationId: string },
  deps: NotifyDeps = {},
): Promise<ReassureResult | null> {
  const { workspaceId, conversationId } = input;
  const now = (deps.now ?? (() => new Date()))();
  try {
    if (await isWatched(workspaceId, conversationId)) return "watched"; // still due: the next sweep looks again
    const result = await scopedDb({ workspaceId }).$transaction(async (tx): Promise<ReassureResult | null> => {
      const [locked] = await tx.$queryRaw<
        Array<{ channel: string; needsHuman: boolean; awaitingReply: boolean; reassureAt: Date | null; lastInboundAt: Date | null; appointmentDraft: unknown }>
      >`
        SELECT "channel"::text AS "channel", "needsHuman", "awaitingReply", "reassureAt", "lastInboundAt", "appointmentDraft" FROM "conversation"
        WHERE "id" = ${conversationId} AND "workspaceId" = ${workspaceId}
        FOR UPDATE`;
      if (!locked?.needsHuman || !locked.reassureAt || locked.reassureAt > now) return null;
      const update = (data: { reassureAt: Date | null; awaitingReply?: boolean }) =>
        tx.conversation.updateMany({ where: { id: conversationId }, data });

      if (!(await loadAgentSettingsInTx(tx)).enabled) {
        await update({ reassureAt: null });
        return "dropped";
      }
      const schedule = await loadScheduleInTx(tx, workspaceId, now);
      if (isClosedForCustomer(schedule, now)) {
        await update({ reassureAt: reassureDueAt(schedule, now) });
        return "moved";
      }
      const whatsapp = locked.channel === "WHATSAPP";
      // A "yes" to an appointment counts only right after its read-back, so nothing may come in between.
      if (locked.appointmentDraft !== null || (whatsapp && !isWindowOpen(locked.lastInboundAt, now))) {
        await update({ reassureAt: null });
        return "alert_only";
      }

      const [org, last] = await Promise.all([
        tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { defaultLocale: true } }),
        tx.message.findFirst({
          where: { conversationId, senderType: "CONTACT" },
          orderBy: { seq: "desc" },
          select: { body: true, media: { select: { transcript: true } } },
        }),
      ]);
      const locale = customerLocale(last?.media?.transcript || last?.body || "", isLocale(org.defaultLocale) ? org.defaultLocale : "ar");
      await appendMessageInTx(tx, conversationId, {
        direction: "OUTBOUND",
        senderType: "AI",
        body: fixedReply(locale, "stillWaiting"),
        status: whatsapp ? "PENDING" : "SENT", // WhatsApp: the sweep drains the outbox right after
      });
      // Appending marked the conversation answered; this message answers nothing.
      await update({ reassureAt: null, awaitingReply: locked.awaitingReply });
      return "sent";
    });
    if (result) logger.info({ workspaceId, conversationId, result }, "reassurance");
    if (result === "sent" || result === "alert_only") await remindTeam(input, deps);
    return result;
  } catch (error) {
    logger.error({ workspaceId, conversationId, errName: error instanceof Error ? error.name : typeof error }, "reassurance failed");
    return null;
  }
}
