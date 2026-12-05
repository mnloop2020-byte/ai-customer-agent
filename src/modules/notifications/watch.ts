import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";

// "Someone is watching this conversation right now" (spec §5.1.1). Set by every poll of an *attended*
// conversation pane; while it exists, considerAlert sends nothing. A Redis key with a TTL: no database write
// per poll and nothing to clean up. 30 s because a quiet open pane polls only every 15 s.

const WATCH_TTL_SECONDS = 30;

const keyOf = (workspaceId: string, conversationId: string) => `watch:${workspaceId}:${conversationId}`;

/** Never fails the poll that calls it: without Redis the mark is simply missing and the conversation alerts. */
export async function markWatched(workspaceId: string, conversationId: string): Promise<void> {
  try {
    await redis.set(keyOf(workspaceId, conversationId), "1", "EX", WATCH_TTL_SECONDS);
  } catch {
    logger.warn({ workspaceId, conversationId }, "watch mark not set");
  }
}

/** Redis unavailable → "nobody is watching": alerting by mistake beats a customer waiting unseen. */
export async function isWatched(workspaceId: string, conversationId: string): Promise<boolean> {
  try {
    return (await redis.exists(keyOf(workspaceId, conversationId))) === 1;
  } catch {
    logger.warn({ workspaceId, conversationId }, "watch mark unreadable; alerting");
    return false;
  }
}
