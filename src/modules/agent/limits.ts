import { recordAudit } from "@/modules/audit/record";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { checkRateLimit } from "@/shared/security/rate-limit";

// Cost limit: agent model calls per workspace per day, shared by live turns and the playground.

export const AGENT_DAILY_LIMIT = { limit: 500, windowSec: 86400 } as const;

/**
 * Counts one model call against the workspace's daily limit. false when over it: logs a warning and, for
 * the first hit of the window, writes one `agent.daily_limit_reached` audit entry.
 */
export async function consumeDailyRun(workspaceId: string): Promise<boolean> {
  const result = await checkRateLimit(`agent:daily:${workspaceId}`, AGENT_DAILY_LIMIT);
  if (result.allowed) return true;

  logger.warn({ workspaceId, limit: "agentDaily" }, "agent daily limit reached");
  const first = await redis.set(`agent:daily-audit:${workspaceId}`, "1", "EX", result.retryAfterSec, "NX");
  if (first === "OK") {
    await recordAudit({
      workspaceId,
      actorType: "SYSTEM",
      action: "agent.daily_limit_reached",
      entityType: "Workspace",
      entityId: workspaceId,
      metadata: { limit: AGENT_DAILY_LIMIT.limit },
    });
  }
  return false;
}
