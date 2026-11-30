import { redis } from "@/shared/redis/client";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
};

/**
 * Fixed-window rate limit shared by every server instance (state lives in Redis).
 * The window starts at the first hit and is not extended by later hits (EXPIRE ... NX).
 */
export async function checkRateLimit(
  key: string,
  opts: { limit: number; windowSec: number },
): Promise<RateLimitResult> {
  const redisKey = `rl:${key}`;
  const results = await redis.multi().incr(redisKey).expire(redisKey, opts.windowSec, "NX").ttl(redisKey).exec();
  if (!results) throw new Error("Rate limit transaction was aborted");

  for (const [error] of results) {
    if (error) throw error;
  }
  const count = Number(results[0][1]);
  const ttl = Number(results[2][1]);
  const retryAfterSec = ttl > 0 ? ttl : opts.windowSec;

  return {
    allowed: count <= opts.limit,
    remaining: Math.max(0, opts.limit - count),
    retryAfterSec,
  };
}
