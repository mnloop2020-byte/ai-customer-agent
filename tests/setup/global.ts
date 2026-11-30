import { existsSync } from "node:fs";

// Tests always use .env.test (test database, in-memory email). Loaded before any test module imports `env`.
if (existsSync(".env.test")) {
  process.loadEnvFile(".env.test");
}
