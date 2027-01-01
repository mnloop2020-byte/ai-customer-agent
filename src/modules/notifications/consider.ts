import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";
import type { AlertReason } from "./content";
import { notify, type NotifyDeps } from "./notify";
import { isWatched } from "./watch";

// When a customer message alerts the team (spec §5.1–5.2). Runs after every inbound message's processing
// (agent/trigger.ts; future channels call it the same way), so it sees the state *after* the agent had its
// chance. One rule covers handoff, agent off/paused/not configured/at its limit/failed: the conversation needs a
// person and nobody has engaged yet.

export type AlertDecision = "sent" | "not_latest" | "not_needed" | "already_read" | "watched" | "already_pending";

/**
 * Alerts when all hold: the trigger is the latest customer message; the conversation needs a person
 * (`needsHuman` or still awaiting a reply); the team has not read up to it; nobody is watching it; and no alert
 * is pending. The pending mark is set atomically, so only one of several concurrent calls sends.
 * Returns null for an unknown message (or another workspace's) and on error. Never throws.
 */
export async function considerAlert(
  input: { workspaceId: string; triggerMessageId: string },
  deps?: NotifyDeps,
): Promise<AlertDecision | null> {
  const { workspaceId, triggerMessageId } = input;
  try {
    const db = scopedDb({ workspaceId });
    const trigger = await db.message.findFirst({
      where: { id: triggerMessageId, direction: "INBOUND" },
      select: { conversationId: true, seq: true },
    });
    if (!trigger) return null;
    const { conversationId } = trigger;

    const [conversation, latest] = await Promise.all([
      db.conversation.findFirst({
        where: { id: conversationId },
        select: {
          needsHuman: true,
          needsHumanReason: true,
          awaitingReply: true,
          lastReadSeq: true,
          alertPendingSince: true,
          contact: { select: { displayName: true } },
        },
      }),
      db.message.findFirst({
        where: { conversationId, direction: "INBOUND" },
        orderBy: { seq: "desc" },
        select: { id: true },
      }),
    ]);
    if (!conversation) return null;

    if (latest?.id !== triggerMessageId) return "not_latest";
    if (!conversation.needsHuman && !conversation.awaitingReply) return "not_needed";
    if (conversation.lastReadSeq >= trigger.seq) return "already_read";
    if (conversation.alertPendingSince) return "already_pending";
    if (await isWatched(workspaceId, conversationId)) return "watched";

    // Only the caller whose update changes the row sends (safe with several servers and concurrent messages).
    const { count } = await db.conversation.updateMany({
      where: { id: conversationId, alertPendingSince: null },
      data: { alertPendingSince: new Date() },
    });
    if (count !== 1) return "already_pending";

    const reason: AlertReason =
      conversation.needsHuman && conversation.needsHumanReason ? conversation.needsHumanReason : "AWAITING_REPLY";
    await notify({ workspaceId, conversationId, contactName: conversation.contact.displayName, reason }, deps);
    return "sent";
  } catch (error) {
    logger.error({ workspaceId, triggerMessageId, errName: error instanceof Error ? error.name : typeof error }, "alert decision failed");
    return null;
  }
}

/**
 * The second alert of a hand-off nobody has acted on (agent/reassure.ts, which decides when and only once). It goes
 * out even when the first alert is pending or was read: reading is not replying. Never throws.
 */
export async function remindTeam(input: { workspaceId: string; conversationId: string }, deps?: NotifyDeps): Promise<void> {
  const { workspaceId, conversationId } = input;
  try {
    const db = scopedDb({ workspaceId });
    const conversation = await db.conversation.findFirst({
      where: { id: conversationId, needsHuman: true },
      select: { contact: { select: { displayName: true } } },
    });
    if (!conversation) return;
    await db.conversation.updateMany({ where: { id: conversationId }, data: { alertPendingSince: new Date() } });
    await notify({ workspaceId, conversationId, contactName: conversation.contact.displayName, reason: "STILL_WAITING" }, deps);
  } catch (error) {
    logger.error({ workspaceId, conversationId, errName: error instanceof Error ? error.name : typeof error }, "team reminder failed");
  }
}
