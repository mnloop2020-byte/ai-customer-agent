import { execFileSync } from "node:child_process";
import { describe, expect, test } from "vitest";

describe("phone normalization outside Vitest", () => {
  // libphonenumber-js's default entry lost its metadata under tsx's CommonJS loader (used by db:seed),
  // although it worked in Vitest. The seed creates customers, so this must work there too.
  test("works under tsx in CommonJS mode (the seed runner)", () => {
    const output = execFileSync(process.execPath, ["./node_modules/tsx/dist/cli.mjs", "tests/fixtures/phone-under-tsx.ts"], {
      encoding: "utf8",
    });
    expect(output.trim()).toBe("+966551234567");
  }, 30_000);
});
