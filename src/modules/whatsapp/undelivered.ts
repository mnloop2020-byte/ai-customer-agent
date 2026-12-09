import type { Tx } from "@/modules/crm/activity";
import { considerAlert } from "@/modules/notifications/consider";
import { scopedDb } from "@/shared/db/scoped";

// An agent reply that will never reach the customer (refused by Meta, retries used up, window closed, or a
// `failed` status webhook). Appending the reply had marked the conversation answered; without this the
// customer would get silence while the inbox showed nothing to do (final review I-1).

/** In the transaction that made the agent's message FAILED: the conversation awaits a reply and needs a person. */
export async function flagUndeliveredAgentReplyInTx(tx: Tx, conversationId: string): Promise<void> {
  await tx.conversation.updateMany({
    where: { id: conversationId },
    data: { awaitingReply: true, needsHuman: true, needsHumanReason: "AGENT_ERROR", agentPaused: true },
  });
}

/** After that commit: the usual one-alert rule, judged on the customer's latest message. Never throws. */
export async function alertUndeliveredAgentReply(workspaceId: string, conversationId: string): Promise<void> {
  const latest = await scopedDb({ workspaceId })
    .message.findFirst({
      where: { conversationId, direction: "INBOUND" },
      orderBy: { seq: "desc" },
      select: { id: true },
    })
    .catch(() => null);
  if (latest) await considerAlert({ workspaceId, triggerMessageId: latest.id });
}
