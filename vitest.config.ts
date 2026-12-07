import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"], // .tsx: components rendered to HTML (react-dom/server)
    setupFiles: ["tests/setup/global.ts"],
    // Integration tests share one test database, so files run one at a time.
    fileParallelism: false,
    // Integration tests create several accounts; each sign-up runs the deliberately slow password hash
    // (scrypt), so the 5 s default made tests with two workspaces flaky under machine load.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
