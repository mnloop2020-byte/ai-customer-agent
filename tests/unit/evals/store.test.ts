import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendResult, isSettled, readResults, remaining, slugOf, type ResultLine } from "../../../evals/src/store";
import type { EvalCase } from "../../../evals/src/types";

const evalCase = (id: string): EvalCase => ({
  id,
  category: "info",
  lang: "ar",
  at: "open",
  messages: [{ role: "customer", body: "مرحبا" }],
  expect: { outcome: "ANSWERED" },
});

const line = (over: Partial<ResultLine> = {}): ResultLine => ({
  caseId: "a",
  sector: "clinic",
  version: 1,
  run: 1,
  model: "x/y",
  at: "2027-01-01T00:00:00.000Z",
  outcome: "ANSWERED",
  reply: "أهلاً\nبك",
  sourceIds: [],
  extras: {},
  checks: { outcomeOk: true, contentOk: true, sourcesOk: null, extrasOk: null, guardBlocked: false, failed: false, pass: true },
  inputTokens: 1,
  outputTokens: 1,
  costUsd: 0,
  latencyMs: 1,
  statuses: [200],
  ...over,
});

describe("results file", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "evals-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("reads back what was appended, one line each, and creates the folder", () => {
    const file = path.join(dir, "results", "m.jsonl");
    expect(readResults(file)).toEqual([]);
    appendResult(file, line());
    appendResult(file, line({ caseId: "b" }));
    expect(readResults(file)).toEqual([line(), line({ caseId: "b" })]);
  });

  it("names the line that is broken, and accepts Windows line ends", () => {
    const file = path.join(dir, "m.jsonl");
    appendFileSync(file, `${JSON.stringify(line())}\r\n`);
    expect(readResults(file)).toHaveLength(1);
    appendFileSync(file, '{"caseId":');
    expect(() => readResults(file)).toThrow(/line 2/);
  });

  it("makes a file name out of a model id", () => {
    expect(slugOf("nvidia/nemotron-3.5-super-vl:free")).toBe("nvidia_nemotron-3.5-super-vl_free");
  });
});

describe("remaining", () => {
  const cases = [evalCase("a"), evalCase("b")];
  const left = (lines: ResultLine[], version = 1, runs = 1) => remaining(cases, lines, { version, runs }).map((t) => `${t.c.id}${t.run}`);

  it("lists every case of run 1 before run 2", () => {
    expect(left([], 1, 2)).toEqual(["a1", "b1", "a2", "b2"]);
  });

  it("skips settled lines, including failed replies, and only for their own run", () => {
    expect(left([line({ outcome: "FAILED" })], 1, 2)).toEqual(["b1", "a2", "b2"]);
  });

  it("runs a case again when the provider never answered", () => {
    const unsettled = line({ outcome: "FAILED", statuses: [503, 503] });
    expect(isSettled(unsettled)).toBe(false);
    expect(left([unsettled])).toEqual(["a1", "b1"]);
    expect(left([unsettled, line({ statuses: [503, 200] })])).toEqual(["b1"]);
  });

  it("ignores results of another version of the questions", () => {
    expect(left([line()], 2)).toEqual(["a1", "b1"]);
  });
});
