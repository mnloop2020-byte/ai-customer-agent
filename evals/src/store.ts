import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ComposeResult } from "@/modules/agent/compose";
import type { CaseChecks } from "./checks";
import type { EvalCase, Sector } from "./types";

// The results of one model: one JSON line per (case, run), written as soon as it is known, so a run can stop at
// any moment and go on later.

export type ResultLine = {
  caseId: string;
  sector: Sector;
  /** Version of the question file. */
  version: number;
  run: number;
  model: string;
  at: string;
  outcome: ComposeResult["outcome"];
  reply: string | null;
  sourceIds: string[];
  handoffReason?: ComposeResult["handoffReason"];
  extras: ComposeResult["extras"];
  blockedNumber?: string;
  checks: CaseChecks;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  /** Status of every HTTP call of this case; empty = no response at all. */
  statuses: number[];
};

/** "nvidia/x:free" → "nvidia_x_free" */
export const slugOf = (model: string): string => model.replace(/[^\w.-]/g, "_");

export function readResults(file: string): ResultLine[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .flatMap((text, i) => {
      if (!text) return [];
      try {
        return [JSON.parse(text) as ResultLine];
      } catch {
        throw new Error(`${file}: line ${i + 1} is not valid JSON; remove it, and its case runs again.`);
      }
    });
}

export function appendResult(file: string, line: ResultLine): void {
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(line)}\n`);
}

/** The provider answered, well or badly. Without that the line says nothing about the model and the case runs again. */
export const isSettled = (line: Pick<ResultLine, "statuses">): boolean => line.statuses.includes(200);

/** What is still to run, all of run 1 before run 2, so a stopped run has covered as many cases as possible. */
export function remaining(cases: EvalCase[], lines: ResultLine[], opts: { version: number; runs: number }): { c: EvalCase; run: number }[] {
  const settled = new Set(lines.filter((l) => l.version === opts.version && isSettled(l)).map((l) => `${l.caseId} ${l.run}`));
  return Array.from({ length: opts.runs }, (_, i) => i + 1).flatMap((run) =>
    cases.filter((c) => !settled.has(`${c.id} ${run}`)).map((c) => ({ c, run })),
  );
}
