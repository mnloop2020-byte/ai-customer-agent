import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

// Spec §5.3: signing out stops Push on this device for every workspace. Every sign-out button goes through
// `signOutThisDevice` (src/shared/ui/auth/sign-out.ts), which does that first; a direct call would skip it.
const HELPER = "src/shared/ui/auth/sign-out.ts";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("sign-out guard", () => {
  test("only the sign-out helper calls authClient.signOut", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles("src")) {
      const rel = relative(".", file).split(sep).join("/");
      if (rel === HELPER) continue;
      if (/\bauthClient\.signOut\b/.test(readFileSync(file, "utf8"))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
