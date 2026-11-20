import { Redis } from "ioredis";
import { env } from "@/shared/config/env";

/**
 * Shared Redis connection (rate limiting, Better Auth secondary storage, later queues).
 * Cached on globalThis in development so hot reload does not open new connections.
 */
const globalForRedis = globalThis as unknown as { redis?: Redis };

export const redis: Redis = globalForRedis.redis ?? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });

if (env.NODE_ENV !== "production") {
  globalForRedis.redis = redis;
}
