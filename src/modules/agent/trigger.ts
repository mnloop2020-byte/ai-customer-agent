import { after } from "next/server";
import { runAgentTurn } from "@/modules/agent/turn";
import { considerAlert } from "@/modules/notifications/consider";
import { logger } from "@/shared/logging/logger";

/**
 * Runs the agent for a new customer message after the visitor's response has been sent, so the visitor
 * never waits for the model. Called after the message's transaction has committed. Until a queue arrives
 * (Part 3b), a server restart during the turn leaves the message unanswered but visible to staff.
 *
 * Outside a request (the seed, CLI scripts) Next.js `after()` throws. The message is already stored, so
 * the caller must not fail: the turn is skipped and the message stays "awaiting reply" for staff.
 *
 * After the turn — also when it throws — the team is alerted if the message still needs a person (Part 4b).
 */
export function scheduleAgentTurn(workspaceId: string, messageId: string): void {
  try {
    after(async () => {
      try {
        await runAgentTurn({ workspaceId, triggerMessageId: messageId });
      } finally {
        await considerAlert({ workspaceId, triggerMessageId: messageId });
      }
    });
  } catch {
    logger.warn({ workspaceId, messageId }, "agent turn not scheduled: no request scope");
  }
}
