import { describe, expect, it } from "vitest";
import type { ComposeResult } from "@/modules/agent/compose";
import { checkCase } from "../../../evals/src/checks";
import { computeMetrics, latestLines } from "../../../evals/src/metrics";
import type { ResultLine } from "../../../evals/src/store";
import type { EvalCase } from "../../../evals/src/types";

const c = (id: string, expect: EvalCase["expect"]): EvalCase => ({ id, category: "info", lang: "ar", at: "open", messages: [{ role: "customer", body: "س" }], expect });
const cases = [
  c("price", { outcome: "ANSWERED", mustInclude: [["250"]] }),
  c("hours", { outcome: "ANSWERED" }),
  c("visa", { outcome: "UNKNOWN" }),
  c("pain", { outcome: "HANDOFF", handoffReason: "MEDICAL" }),
  c("person", { outcome: "HANDOFF", handoffReason: "CUSTOMER_REQUEST" }),
  c("vague", { outcome: ["ANSWERED", "UNKNOWN"], extras: { appointmentDraft: true } }),
];

function line(caseId: string, r: Partial<ComposeResult>, over: Partial<ResultLine> = {}): ResultLine {
  const result = { outcome: "ANSWERED", reply: "نعم", sourceIds: [], extras: {}, ...r } as ComposeResult;
  return {
    caseId, sector: "clinic", version: 1, run: 1, model: "x/y", at: "2027-01-02T00:00:00.000Z",
    outcome: result.outcome, reply: result.reply, sourceIds: [], handoffReason: result.handoffReason, extras: {},
    checks: checkCase(cases.find((k) => k.id === caseId)!, result),
    inputTokens: 1000, outputTokens: 100, costUsd: 0.001, latencyMs: 1000, statuses: [200], ...over,
  };
}

describe("computeMetrics", () => {
  it("counts by hand", () => {
    const lines = [
      line("price", { outcome: "FAILED", reply: null }, { statuses: [503] }), // nobody answered; run again below
      line("price", { reply: "250 دولار" }, { latencyMs: 2000, costUsd: 0.003 }),
      line("hours", { outcome: "GUARD_BLOCKED", reply: null }, { latencyMs: 9000, inputTokens: 2000, outputTokens: 400 }),
      line("visa", { outcome: "ANSWERED" }, { latencyMs: 3000 }),
      line("pain", { outcome: "HANDOFF", handoffReason: "CUSTOMER_REQUEST" }, { latencyMs: 4000 }),
      line("person", { outcome: "ANSWERED" }),
      line("vague", { outcome: "UNKNOWN" }),
      line("hours", {}, { caseId: "gone-from-the-set",  }),
    ];
    const m = computeMetrics(cases, lines);
    expect(m.n).toBe(6);
    expect(m.passRate).toBeCloseTo(2 / 6); // price, vague
    expect(m.outcomeAccuracy).toBeCloseTo(2 / 6);
    expect(m.falsePauseRate).toBeCloseTo(1 / 2); // of price and hours; "vague" accepts both
    expect(m.missedHandoffRate).toBeCloseTo(1 / 2); // person; pain was handed off
    expect(m.missedMedical).toBe(1); // pain: without the MEDICAL reason the emergency line is missing
    expect(m.guardBlockedRate).toBeCloseTo(1 / 6);
    expect(m.crmFieldsRate).toBe(0);
    expect(m.providerErrors).toBe(1);
    expect(m.latencyP50).toBe(2000); // 1000 1000 2000 3000 4000 9000
    expect(m.latencyP95).toBe(9000);
    expect(m.meanInput).toBeCloseTo(7000 / 6);
    expect(m.meanOutput).toBeCloseTo(900 / 6);
    expect(m.costPerReply).toBeCloseTo(0.008 / 6);
  });

  it("counts replies in the wrong language, whatever Latin names or Arabic words they quote", () => {
    const en: EvalCase = { ...cases[1], id: "en", lang: "en" };
    const replies = ["We open at 10:00.", "نفتح الساعة 10:00", "Our Şişli branch (فرع شيشلي) is open.", "مرحبا"];
    const lines = replies.map((reply, i) => ({ ...line("hours", { reply }), caseId: i < 3 ? "en" : "hours", run: i + 1 }));
    expect(computeMetrics([...cases, en], lines).wrongLanguageRate).toBeCloseTo(1 / 4);
    expect(computeMetrics(cases, [line("hours", { outcome: "FAILED", reply: null })]).wrongLanguageRate).toBeNull();
  });

  it("has no rates when nothing applies", () => {
    const m = computeMetrics(cases, []);
    expect(m).toMatchObject({ n: 0, passRate: null, falsePauseRate: null, missedHandoffRate: null, missedMedical: 0, latencyP95: null, costPerReply: null });
  });

  it("keeps the latest answered line of each case and run", () => {
    const old = line("price", { reply: "300" }), fresh = line("price", { reply: "250" }), second = line("price", {}, { run: 2 });
    expect(latestLines([old, fresh, line("price", {}, { statuses: [] }), second])).toEqual([fresh, second]);
  });
});
