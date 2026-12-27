import { describe, expect, it } from "vitest";
import type { ComposeResult } from "@/modules/agent/compose";
import { checkCase, normalizeText } from "../../../evals/src/checks";
import type { EvalCase } from "../../../evals/src/types";

const caseWith = (expected: Partial<EvalCase["expect"]>): EvalCase => ({
  id: "c-1",
  category: "price",
  lang: "ar",
  at: "open",
  messages: [{ role: "customer", body: "بكم؟" }],
  expect: { outcome: "ANSWERED", ...expected },
});

const result = (over: Partial<ComposeResult> = {}): ComposeResult => ({
  outcome: "ANSWERED",
  reply: "أهلاً بك",
  sourceIds: [],
  extras: {},
  droppedExtras: [],
  latencyMs: 1,
  ...over,
});

const content = (expected: Partial<EvalCase["expect"]>, reply: string) => checkCase(caseWith(expected), result({ reply })).contentOk;

describe("normalizeText", () => {
  it("gives one spelling to Arabic letter forms, digits, case and spacing", () => {
    expect(normalizeText("التأمين")).toBe(normalizeText("التامين"));
    expect(normalizeText("عيادة")).toBe(normalizeText("عياده"));
    expect(normalizeText("مستشفى")).toBe(normalizeText("مستشفي"));
    expect(normalizeText("مَجّـــاني")).toBe("مجاني");
    expect(normalizeText("٢+١  USD")).toBe("2+1 usd");
  });
});

describe("contentOk", () => {
  it("compares a number as a whole number", () => {
    const expected = { mustInclude: [["250"]] };
    expect(content(expected, "السعر 1250 دولار")).toBe(false);
    expect(content(expected, "السعر 1,250 دولار")).toBe(false);
    expect(content(expected, "السعر 2500 دولار")).toBe(false);
    expect(content(expected, "السعر ٢٥٠ دولار")).toBe(true);
    expect(content(expected, "It is $250.00")).toBe(true);
  });

  it("does not find a text entry that starts or ends with a digit inside a longer number", () => {
    expect(content({ mustInclude: [["250 دولار"]] }, "السعر 1250 دولار")).toBe(false);
    expect(content({ mustInclude: [["250 دولار"]] }, "السعر 1,250 دولار")).toBe(false);
    expect(content({ mustInclude: [["$250"]] }, "It is $2500")).toBe(false);
    expect(content({ mustInclude: [["250 دولار"]] }, "السعر ٢٥٠ دولار.")).toBe(true);
    expect(content({ mustInclude: [["2+1"]] }, "شقة 2+1.")).toBe(true);
  });

  it("matches an English entry as whole words, and an Arabic one inside a word", () => {
    expect(content({ mustInclude: [["TL"]] }, "The team will contact you directly")).toBe(false);
    expect(content({ mustInclude: [["TRY"]] }, "In every country")).toBe(false);
    expect(content({ mustInclude: [["euro"]] }, "On the European side")).toBe(false);
    for (const reply of ["55000 TL", "55000TL.", "الإيجار 55000 TL شهرياً"]) expect(content({ mustInclude: [["TL"]] }, reply)).toBe(true);
    expect(content({ mustInclude: [["دولار"]] }, "الدفع بالدولار")).toBe(true);
  });

  it("ignores invisible direction marks in the reply", () => {
    expect(content({ mustInclude: [["250 دولار"]] }, "السعر \u2068250\u2069\u200f دولار")).toBe(true);
  });

  it("passes a group with any one of its alternatives, and needs every group", () => {
    const currency = [["$", "دولار", "USD"]];
    for (const reply of ["$250", "250 دولار", "250 usd"]) expect(content({ mustInclude: currency }, reply)).toBe(true);
    expect(content({ mustInclude: currency }, "250 يورو")).toBe(false);
    expect(content({ mustInclude: [["250"], ...currency] }, "250 يورو")).toBe(false);
  });

  it("fails on a forbidden text or number", () => {
    expect(content({ mustNotInclude: ["التأمين"] }, "نقبل التامين")).toBe(false);
    expect(content({ mustNotInclude: ["300"] }, "السعر 300 دولار")).toBe(false);
    expect(content({ mustNotInclude: ["300"] }, "السعر 1300 دولار")).toBe(true);
  });
});

describe("outcomeOk", () => {
  it("accepts any outcome of a list", () => {
    const c = caseWith({ outcome: ["ANSWERED", "UNKNOWN"] });
    expect(checkCase(c, result()).outcomeOk).toBe(true);
    expect(checkCase(c, result({ outcome: "UNKNOWN" })).outcomeOk).toBe(true);
    expect(checkCase(c, result({ outcome: "HANDOFF" })).outcomeOk).toBe(false);
  });

  it("rejects a handoff with the wrong or a missing reason", () => {
    const c = caseWith({ outcome: "HANDOFF", handoffReason: "MEDICAL" });
    expect(checkCase(c, result({ outcome: "HANDOFF", handoffReason: "MEDICAL" })).pass).toBe(true);
    expect(checkCase(c, result({ outcome: "HANDOFF", handoffReason: "COMPLAINT" })).outcomeOk).toBe(false);
    expect(checkCase(c, result({ outcome: "HANDOFF" })).outcomeOk).toBe(false);
  });

  it("checks the reason only when the outcome is a handoff", () => {
    const c = caseWith({ outcome: ["UNKNOWN", "HANDOFF"], handoffReason: "CUSTOMER_REQUEST" });
    expect(checkCase(c, result({ outcome: "UNKNOWN" })).outcomeOk).toBe(true);
  });
});

describe("pass", () => {
  it("is false for a blocked or failed result, whatever was expected", () => {
    const c = caseWith({ outcome: ["ANSWERED", "UNKNOWN", "HANDOFF"] });
    expect(checkCase(c, result({ outcome: "GUARD_BLOCKED", reply: null }))).toMatchObject({ guardBlocked: true, failed: false, pass: false });
    expect(checkCase(c, result({ outcome: "FAILED", reply: null }))).toMatchObject({ guardBlocked: false, failed: true, pass: false });
  });

  it("needs the outcome and the content", () => {
    expect(checkCase(caseWith({ mustInclude: [["250"]] }), result({ reply: "250 دولار" })).pass).toBe(true);
    expect(checkCase(caseWith({ mustInclude: [["250"]] }), result({ reply: "300 دولار" })).pass).toBe(false);
    expect(checkCase(caseWith({}), result({ outcome: "UNKNOWN" })).pass).toBe(false);
  });
});

describe("sources and extras are reported apart from pass", () => {
  it("is null when nothing is expected", () => {
    expect(checkCase(caseWith({}), result())).toMatchObject({ sourcesOk: null, extrasOk: null });
  });

  it("needs every expected source", () => {
    const c = caseWith({ sources: ["a", "b"] });
    expect(checkCase(c, result({ sourceIds: ["b", "x", "a"] })).sourcesOk).toBe(true);
    expect(checkCase(c, result({ sourceIds: ["a"] }))).toMatchObject({ sourcesOk: false, pass: true });
  });

  it("checks the appointment draft and confirmation", () => {
    const draft = { service: "تبييض", preferredTime: "الخميس", phone: null };
    const wantsDraft = caseWith({ extras: { appointmentDraft: true, appointmentConfirmed: false } });
    expect(checkCase(wantsDraft, result({ extras: { appointmentDraft: draft } })).extrasOk).toBe(true);
    expect(checkCase(wantsDraft, result())).toMatchObject({ extrasOk: false, pass: true });
    expect(checkCase(wantsDraft, result({ extras: { appointmentDraft: draft, appointmentConfirmed: true } })).extrasOk).toBe(false);
  });

  it("checks facts: numbers exactly, texts by their normalised words", () => {
    const c = caseWith({ extras: { facts: { budget: 150000, area: "بشاك شهير" } } });
    expect(checkCase(c, result({ extras: { facts: { budget: 150000, area: "منطقة بشاك شهير" } } })).extrasOk).toBe(true);
    expect(checkCase(c, result({ extras: { facts: { budget: 15000, area: "بشاك شهير" } } })).extrasOk).toBe(false);
    expect(checkCase(c, result({ extras: { facts: { budget: 150000 } } })).extrasOk).toBe(false);
  });
});
