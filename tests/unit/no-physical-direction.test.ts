import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

/** Tailwind utilities that hard-code left/right and break when the page flips between RTL and LTR. */
const PHYSICAL_CLASS =
  /(?<![\w-])(?:-?(?:ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|scroll-ml|scroll-mr|scroll-pl|scroll-pr)-[\w./[\]-]+|text-left|text-right|float-left|float-right|clear-left|clear-right|border-l|border-r)(?![\w-])/;

/** Plain-CSS physical properties. */
const PHYSICAL_CSS =
  /(?:margin|padding|border)-(?:left|right)\s*:|(?<![\w-])(?:left|right)\s*:|text-align\s*:\s*(?:left|right)|float\s*:\s*(?:left|right)/;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}

describe("logical direction only (RTL/LTR safe)", () => {
  test("no physical-direction Tailwind classes in any string of a component (className, cva, cn, ...)", () => {
    const offenders: string[] = [];
    for (const file of files("src", /\.tsx$/)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          for (const literal of line.matchAll(/[`"']([^`"']*)[`"']/g)) {
            const hit = literal[1].split(/\s+/).find((cls) => PHYSICAL_CLASS.test(cls.replace(/^[\w-]+:/g, "")));
            if (hit) offenders.push(`${relative(".", file).split(sep).join("/")}:${i + 1} ${hit}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  test("no physical-direction CSS properties in stylesheets", () => {
    const offenders: string[] = [];
    for (const file of files("src", /\.css$/)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (PHYSICAL_CSS.test(line)) offenders.push(`${relative(".", file).split(sep).join("/")}:${i + 1} ${line.trim()}`);
        });
    }
    expect(offenders).toEqual([]);
  });

  test("the detector itself catches violations", () => {
    for (const bad of ["ml-2", "pr-4", "left-0", "text-right", "border-l", "rounded-tr-lg", "-mr-1"]) {
      expect(PHYSICAL_CLASS.test(bad), bad).toBe(true);
    }
    for (const ok of ["ms-2", "pe-4", "start-0", "text-start", "border-s", "rounded-se-lg", "inset-x-0", "bg-left-top"]) {
      expect(PHYSICAL_CLASS.test(ok), ok).toBe(false);
    }
    expect(PHYSICAL_CSS.test("  margin-left: 4px;")).toBe(true);
    expect(PHYSICAL_CSS.test("  margin-inline-start: 4px;")).toBe(false);
  });
});
