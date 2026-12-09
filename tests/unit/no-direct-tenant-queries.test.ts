import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { TENANT_MODELS, TENANT_RELATIONS } from "@/shared/db/scoped";

/**
 * Files allowed to touch tenant tables with the raw client. whatsapp/numbers.ts resolves Meta's
 * phoneNumberId to its workspace: the workspace is unknown until that read, like a public chat slug.
 */
const ALLOWED = new Set([
  "src/shared/db/scoped.ts",
  "src/shared/db/client.ts",
  "src/modules/audit/record.ts",
  "src/modules/whatsapp/numbers.ts",
]);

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

  test("no source file reaches tenant rows through a relation of a non-tenant model (e.g. include: { auditLogs })", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles("src")) {
      const rel = relative(".", file).split(sep).join("/");
      if (ALLOWED.has(rel)) continue;
      const code = readFileSync(file, "utf8");
      for (const relation of TENANT_RELATIONS) {
        if (new RegExp(`\\b${relation}\\b`).test(code)) offenders.push(`${rel} → ${relation}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
