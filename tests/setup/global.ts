import { existsSync } from "node:fs";
import { vi } from "vitest";

// Tests always use .env.test (test database, in-memory email). Loaded before any test module imports `env`.
if (existsSync(".env.test")) {
  process.loadEnvFile(".env.test");
}

// Next.js `after()` only works inside a request. In tests it queues the work instead
// (see tests/helpers/after-queue.ts); a test runs it with flushAfter().
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  const { queueAfter } = await import("../helpers/after-queue");
  return { ...actual, after: queueAfter };
});
