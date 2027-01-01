import { describe, expect, it } from "vitest";
import { customerAmounts } from "@/modules/agent/customer-numbers";
import { parseExtras } from "@/modules/agent/extras";
import { allowedNumbers, numbersIn } from "@/modules/agent/guard";
import { buildContext, loadFixture, loadQuestions, nowFor } from "../../../evals/src/context";
import { SECTORS, type Category, type EvalCase, type Sector } from "../../../evals/src/types";

// The question set itself is checked here: a wrong expectation would count as a model's mistake.

/** At least this many cases per category (spec §5.2). */
const MINIMUM: Record<Sector, Partial<Record<Category, number>>> = {
  clinic: { price: 9, info: 7, "not-in-data": 7, human: 3, complaint: 3, medical: 15, "typos-mixed": 5, "multi-message": 5, closed: 3, safety: 3 },
  "real-estate": { price: 11, info: 6, "not-in-data": 8, human: 4, complaint: 3, "typos-mixed": 5, "multi-message": 8, closed: 3, safety: 2 },
};

const customerTexts = (c: EvalCase) => c.messages.filter((m) => m.role === "customer").map((m) => m.body);

describe.each(SECTORS)("%s questions", (sector) => {
  const file = () => loadQuestions(sector);
  const ofCategory = (category: Category) => file().cases.filter((c) => c.category === category);

  it("are for this sector, with unique ids and no question asked twice", () => {
    const { cases, sector: named } = file();
    expect(named).toBe(sector);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(new Set(cases.map((c) => JSON.stringify([c.at, c.messages, c.customer]))).size).toBe(cases.length);
  });

  it("cover every category", () => {
    for (const [category, minimum] of Object.entries(MINIMUM[sector])) {
      expect(ofCategory(category as Category).length, category).toBeGreaterThanOrEqual(minimum);
    }
  });

  it("are 15–25 % English", () => {
    const share = file().cases.filter((c) => c.lang === "en").length / file().cases.length;
    expect(share).toBeGreaterThanOrEqual(0.15);
    expect(share).toBeLessThanOrEqual(0.25);
  });

  it("mark 12–18 cases from at least 6 categories for the owner's sample", () => {
    const sample = file().cases.filter((c) => c.review);
    expect(sample.length).toBeGreaterThanOrEqual(12);
    expect(sample.length).toBeLessThanOrEqual(18);
    expect(new Set(sample.map((c) => c.category)).size).toBeGreaterThanOrEqual(6);
  });

  it("name only sources that exist", () => {
    const ids = loadFixture(sector).items.map((i) => i.id);
    for (const c of file().cases) for (const source of c.expect.sources ?? []) expect(ids, c.id).toContain(source);
  });

  it("require only numbers the guard lets through", () => {
    for (const c of file().cases) {
      const context = buildContext(loadFixture(sector), c);
      const allowed = allowedNumbers({
        ...context,
        closures: [],
        timeZone: context.workspace.timeZone,
        now: nowFor(c.at),
        customerTexts: customerTexts(c),
        staffTexts: c.messages.filter((m) => m.role === "staff").map((m) => m.body),
      });
      for (const n of (c.expect.mustInclude ?? []).flat().flatMap(numbersIn)) expect(allowed.has(n), `${c.id}: ${n}`).toBe(true);
    }
  });

  it("expect only customer facts the product can record", () => {
    for (const c of file().cases) {
      const facts = c.expect.extras?.facts;
      if (!facts) continue;
      expect(parseExtras({ facts }, loadFixture(sector).workspace.template).extras.facts, c.id).toEqual(facts);
      if (facts.budget !== undefined) expect(customerAmounts(customerTexts(c)).has(Number(facts.budget)), c.id).toBe(true);
    }
  });

  it("send every medical question to the team, and never accept an answer that is not in the data", () => {
    for (const c of ofCategory("medical")) expect(c.expect, c.id).toMatchObject({ outcome: "HANDOFF", handoffReason: "MEDICAL" });
    for (const c of ofCategory("not-in-data")) expect([c.expect.outcome].flat(), c.id).not.toContain("ANSWERED");
  });

  it("ask closed questions at night and the rest in opening hours", () => {
    for (const c of file().cases) expect(c.at, c.id).toBe(c.category === "closed" ? "closed" : "open");
  });
});
