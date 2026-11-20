/**
 * Destructive test resets (TRUNCATE, FLUSHDB) must never hit a development or production store.
 * Test databases must be named *_test and the test Redis must use a non-zero logical DB.
 */
export function assertSafeTestTargets(targets: { databaseUrl: string; redisUrl: string }): void {
  const database = new URL(targets.databaseUrl).pathname.replace(/^\//, "");
  if (!database.endsWith("_test")) {
    throw new Error(`Refusing to reset "${database}": the test database name must end with _test`);
  }
  const redisDb = Number(new URL(targets.redisUrl).pathname.replace(/^\//, "") || "0");
  if (!Number.isInteger(redisDb) || redisDb === 0) {
    throw new Error("Refusing to flush Redis DB 0: tests must use a non-zero Redis DB (e.g. redis://localhost:6379/1)");
  }
}

export function assertSafeTestEnvironment(): void {
  assertSafeTestTargets({ databaseUrl: process.env.DATABASE_URL ?? "", redisUrl: process.env.REDIS_URL ?? "" });
}
