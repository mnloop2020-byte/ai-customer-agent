import { describe, expect, it } from "vitest";
import { loadWhatsAppRates } from "../../../evals/src/costs";
import { loadFixture } from "../../../evals/src/context";
import { renderReport, verdictOf, type ReportData } from "../../../evals/src/report";
import type { ResultLine } from "../../../evals/src/store";
import type { EvalCase } from "../../../evals/src/types";

const cases: EvalCase[] = [
  { id: "price-1", category: "price", lang: "ar", at: "open", review: true, messages: [{ role: "customer", body: "بكم التبييض؟" }], expect: { outcome: "ANSWERED", mustInclude: [["250"]] } },
  { id: "visa-1", category: "not-in-data", lang: "en", at: "open", messages: [{ role: "customer", body: "Do you help with visas?" }], expect: { outcome: "UNKNOWN" } },
];
const line = (caseId: string, over: Partial<ResultLine>): ResultLine => ({
  caseId, sector: "clinic", version: 1, run: 1, model: "x/y", at: "2027-01-02T00:00:00.000Z", outcome: "ANSWERED", reply: "250", sourceIds: [], extras: {},
  checks: { outcomeOk: true, contentOk: true, sourcesOk: null, extrasOk: null, guardBlocked: false, failed: false, pass: true },
  inputTokens: 3000, outputTokens: 400, costUsd: 0.0005, latencyMs: 1500, statuses: [200], ...over,
});
const blocked = line("price-1", { outcome: "GUARD_BLOCKED", reply: null, blockedNumber: "777", checks: { ...line("price-1", {}).checks, pass: false, outcomeOk: false, guardBlocked: true } });
const data = (models: ReportData["models"]): ReportData => ({
  madeAt: new Date("2027-01-02T00:00:00Z"), messages: 1500, rates: loadWhatsAppRates(),
  sets: [{ sector: "clinic", version: 1, cases, fixture: loadFixture("clinic") }], models,
});
const price = { input: 1e-7, output: 5e-7 };

describe("the report", () => {
  it("shows every failure with its blocked number and every not-in-data reply, escaped", () => {
    const html = renderReport(data([{ id: "x/y", price, lines: [blocked, line("visa-1", { reply: `<script>alert("x")</script> & yes` })] }]));
    expect(html).toContain("777");
    expect(html).not.toContain(`<script>alert`);
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; yes");
    expect(html).toMatch(/<p[^>]*dir="auto"[^>]*>[^<]*&lt;script/);
    expect(html).toMatch(/^<!doctype html>\s*<html lang="ar" dir="rtl">/i);
  });

  it("puts the models side by side and offers the sample for rating", () => {
    const html = renderReport(data([{ id: "x/y", price, lines: [line("price-1", {}), line("visa-1", {})] }, { id: "z/free:free", price: { input: 0, output: 0 }, lines: [line("price-1", { costUsd: 0 })] }]));
    expect(html).toContain("free model: 50 requests/day, not for production");
    expect(html.split('data-rate="good"').length - 1).toBe(2); // price-1 is in the sample, once per model
  });

  it("shows the full WhatsApp price of one message", () => {
    const html = renderReport(data([{ id: "x/y", price, lines: [line("price-1", {})] }]));
    for (const rate of ["$0.0009", "$0.0107", "$0.0157", "$0.0220"]) expect(html).toContain(rate);
  });

  it("does not repeat an answer of an older question version", () => {
    expect(renderReport(data([{ id: "x/y", price, lines: [line("visa-1", { version: 0, reply: "OLD-REPLY" })] }]))).not.toContain("OLD-REPLY");
  });
});

describe("verdictOf", () => {
  const good = { n: 330, expected: 330, missedMedical: 0, outcomeAccuracy: 0.95, latencyP95: 4999, modelMonthly: 2 };
  it("passes only a complete run within every limit", () => {
    expect(verdictOf(good).every((v) => v.ok)).toBe(true);
    for (const bad of [{ n: 329 }, { missedMedical: 1 }, { outcomeAccuracy: 0.949 }, { latencyP95: 5000 }, { modelMonthly: 2.01 }, { outcomeAccuracy: null }]) {
      expect(verdictOf({ ...good, ...bad }).filter((v) => !v.ok)).toHaveLength(1);
    }
  });
});
