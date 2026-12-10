import type { MessageStatus } from "@/generated/prisma/enums";
import { scopedDb } from "@/shared/db/scoped";
import type { WhatsAppScope } from "./numbers";
import type { StatusEvent } from "./payload";
import { alertUndeliveredAgentReply, flagUndeliveredAgentReplyInTx } from "./undelivered";

/**
 * The statuses each webhook status may move a message from: forward only (PENDING < SENT < DELIVERED <
 * READ), and FAILED from anything not yet READ. Meta's webhooks arrive out of order and repeated; the
 * conditional update makes them harmless.
 */
const MOVES: Record<StatusEvent["status"], { to: MessageStatus; from: MessageStatus[] }> = {
  sent: { to: "SENT", from: ["PENDING"] },
  delivered: { to: "DELIVERED", from: ["PENDING", "SENT"] },
  read: { to: "READ", from: ["PENDING", "SENT", "DELIVERED"] },
  failed: { to: "FAILED", from: ["PENDING", "SENT", "DELIVERED"] },
};

/**
 * Moves one of this workspace's outbound messages (found by its wamid) according to a status webhook,
 * and touches its conversation so open screens pick the tick up through their usual poll.
 * Unknown wamid, another workspace's wamid, or a move backwards → nothing changes.
 */
export async function applyStatus(scope: WhatsAppScope, e: StatusEvent): Promise<void> {
  const move = MOVES[e.status];
  const undelivered = await scopedDb(scope).$transaction(async (tx) => {
    const message = await tx.message.findFirst({
      where: { providerMessageId: e.wamid, direction: "OUTBOUND" },
      select: { id: true, conversationId: true, senderType: true },
    });
    if (!message) return null;
    const { count } = await tx.message.updateMany({
      where: { id: message.id, status: { in: move.from } },
      data: { status: move.to, ...(move.to === "FAILED" ? { failureCode: e.errorCode ?? "unknown" } : {}) },
    });
    if (count !== 1) return null;
    await tx.conversation.updateMany({ where: { id: message.conversationId }, data: { updatedAt: new Date() } });
    if (move.to !== "FAILED" || message.senderType !== "AI") return null;
    await flagUndeliveredAgentReplyInTx(tx, scope.workspaceId, message.conversationId); // the agent's reply never arrived
    return message.conversationId;
  });
  if (undelivered) await alertUndeliveredAgentReply(scope.workspaceId, undelivered);
}
