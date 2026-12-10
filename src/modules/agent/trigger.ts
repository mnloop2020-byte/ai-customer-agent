import { after } from "next/server";
import { runAgentTurn } from "@/modules/agent/turn";
import { prepareConversationMedia } from "@/modules/media/prepare";
import { considerAlert } from "@/modules/notifications/consider";
import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";

/**
 * Runs the agent for a new customer message after the visitor's response has been sent, so the visitor
 * never waits for the model. Called after the message's transaction has committed. If the server restarts
 * before the turn runs, the every-minute sweep (whatsapp/sweep.ts) runs it within 15 minutes, or alerts the
 * team after that; a turn that crashed midway is never re-run (it could answer twice), the team is alerted.
 *
 * Outside a request (the seed, CLI scripts) Next.js `after()` throws. The message is already stored, so
 * the caller must not fail: the turn is skipped and the message stays "awaiting reply" for staff.
 *
 * After the turn — also when it throws — the team is alerted if the message still needs a person (Part 4b).
 *
 * Before the turn, the conversation's new images/voice notes are downloaded, stored and transcribed (Part 3d),
 * so the agent reads a voice note's words — also one sent just before this message. This runs even with the
 * agent off: staff still see the files. It never throws.
 */
export function scheduleAgentTurn(workspaceId: string, messageId: string): void {
  try {
    after(async () => {
      try {
        const message = await scopedDb({ workspaceId }).message.findFirst({ where: { id: messageId }, select: { conversationId: true } });
        if (message) await prepareConversationMedia(workspaceId, message.conversationId);
        await runAgentTurn({ workspaceId, triggerMessageId: messageId });
      } finally {
        await considerAlert({ workspaceId, triggerMessageId: messageId });
      }
    });
  } catch {
    logger.warn({ workspaceId, messageId }, "agent turn not scheduled: no request scope");
  }
}
