import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { TENANT_MODELS } from "@/shared/db/scoped";

/** Files allowed to touch tenant tables with the raw client. */
const ALLOWED = new Set(["src/shared/db/scoped.ts", "src/shared/db/client.ts", "src/modules/audit/record.ts"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("tenant data access guard", () => {
  test("no source file queries tenant models with the raw prisma client", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles("src")) {
      const rel = relative(".", file).split(sep).join("/");
      if (ALLOWED.has(rel)) continue;
      const code = readFileSync(file, "utf8");
      for (const model of TENANT_MODELS) {
        if (new RegExp(`\\bprisma\\.${model}\\b`).test(code)) offenders.push(`${rel} → prisma.${model}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
