// make sure the code is clean and follows best practices by defining an ESLint configuration that extends the recommended rules for Next.js projects,
//  while also customizing the ignore patterns to fit the specific needs of this project. This configuration helps to maintain code quality, catch potential issues early, and ensure a consistent coding style across the codebase, ultimately leading to a more maintainable and robust application.

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Project-specific: parked old code, generated clients, local tool workspaces.
    "legacy/**",
    "src/generated/**",
    ".superpowers/**",
  ]),
]);

export default eslintConfig;
