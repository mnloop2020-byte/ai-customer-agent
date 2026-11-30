import { prisma } from "@/shared/db/client";
import { redis } from "@/shared/redis/client";
import { assertSafeTestEnvironment } from "./guard";

/**
 * Empties every application table in the test database (keeps the schema and migration history).
 * Call in `beforeEach` of integration tests so each test starts from a clean state.
 * Refuses to run unless DATABASE_URL points to a *_test database.
 */
export async function resetDatabase(): Promise<void> {
  assertSafeTestEnvironment();
  const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** Empties the test Redis DB. Refuses to run on Redis DB 0. */
export async function resetRedis(): Promise<void> {
  assertSafeTestEnvironment();
  await redis.flushdb();
}
