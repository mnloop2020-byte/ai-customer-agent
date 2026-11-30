import { after } from "next/server";
import { runAgentTurn } from "@/modules/agent/turn";

/**
 * Runs the agent for a new customer message after the visitor's response has been sent, so the visitor
 * never waits for the model. Called after the message's transaction has committed. Until a queue arrives
 * (Part 3b), a server restart during the turn leaves the message unanswered but visible to staff.
 */
export function scheduleAgentTurn(workspaceId: string, messageId: string): void {
  after(async () => {
    await runAgentTurn({ workspaceId, triggerMessageId: messageId });
  });
}
