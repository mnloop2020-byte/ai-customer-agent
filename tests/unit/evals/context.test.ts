import { describe, expect, it } from "vitest";
import { isClosedForCustomer, wallClock } from "@/modules/agent/hours";
import { buildPrompt } from "@/modules/agent/prompt";
import { buildContext, loadFixture, nowFor } from "../../../evals/src/context";
import { fixtureSchema, questionFileSchema, type EvalCase, type Sector } from "../../../evals/src/types";

const SECTORS: Sector[] = ["clinic", "real-estate"];

const evalCase = (over: Partial<EvalCase> = {}): EvalCase => ({
  id: "c-1",
  category: "info",
  lang: "ar",
  at: "open",
  messages: [{ role: "customer", body: "مرحبا" }],
  expect: { outcome: "ANSWERED" },
  ...over,
});

const systemPrompt = (sector: Sector, c: EvalCase) =>
  buildPrompt({ ...buildContext(loadFixture(sector), c), history: c.messages, now: nowFor(c.at) })[0].content;

describe("fixtures", () => {
  it.each(SECTORS)("%s: item ids are unique, in Istanbul, Arabic by default", (sector) => {
    const fixture = loadFixture(sector);
    const ids = fixture.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(fixture.workspace).toMatchObject({ timeZone: "Europe/Istanbul", defaultLocale: "ar" });
  });

  it("have the size of a real small business", () => {
    const clinic = loadFixture("clinic").items;
    expect(clinic.length).toBeGreaterThanOrEqual(18);
    expect(clinic.length).toBeLessThanOrEqual(22);
    expect(clinic.filter((i) => i.kind === "BRANCH")).toHaveLength(2);

    const estate = loadFixture("real-estate").items;
    const listings = estate.filter((i) => i.kind === "SERVICE");
    expect(listings.length).toBeGreaterThanOrEqual(13);
    expect(listings.length).toBeLessThanOrEqual(17);
    expect(estate.some((i) => i.kind === "POLICY")).toBe(true);
  });

  it.each(SECTORS)("%s: says nothing about the topics of the not-in-data cases", (sector) => {
    expect(JSON.stringify(loadFixture(sector))).not.toMatch(/تأمين|تامين|insurance|فيزا|تأشيرة|visa|جنسية|citizenship|ضريب|\btax/i);
  });

  it.each(SECTORS)("%s: open at the fixed open time, closed at the fixed closed time and on Sunday", (sector) => {
    const { schedule } = buildContext(loadFixture(sector), evalCase());
    expect(isClosedForCustomer(schedule, nowFor("open"))).toBe(false);
    expect(isClosedForCustomer(schedule, nowFor("closed"))).toBe(true);
    expect(schedule.openingHours.sun).toEqual([]);
  });

  it("reject a mistyped key", () => {
    expect(fixtureSchema.safeParse({ ...loadFixture("clinic"), openingHour: {} }).success).toBe(false);
  });
});

describe("nowFor", () => {
  it("is a Tuesday in Istanbul, 11:00 and 23:30", () => {
    expect(wallClock("Europe/Istanbul", nowFor("open"))).toMatchObject({ day: "tue", hour: 11, minute: 0 });
    expect(wallClock("Europe/Istanbul", nowFor("closed"))).toMatchObject({ day: "tue", hour: 23, minute: 30 });
  });
});

describe("buildContext", () => {
  const PHONE_RULE = "ask for their mobile number";

  it("clinic: asks for the phone by default, and not when the case has one", () => {
    expect(systemPrompt("clinic", evalCase())).toContain(PHONE_RULE);
    expect(systemPrompt("clinic", evalCase({ customer: { needsPhone: false } }))).not.toContain(PHONE_RULE);
  });

  it("keeps the other default customer keys when a case sets one", () => {
    expect(buildContext(loadFixture("clinic"), evalCase({ customer: { needsPhone: false } })).customer).toEqual({
      knownFacts: {},
      appointments: [],
      needsPhone: false,
    });
  });

  it("real estate: only known facts", () => {
    const fixture = loadFixture("real-estate");
    expect(buildContext(fixture, evalCase()).customer).toEqual({ knownFacts: {} });
    expect(buildContext(fixture, evalCase({ customer: { knownFacts: { area: "شيشلي" } } })).customer).toEqual({ knownFacts: { area: "شيشلي" } });
  });
});

describe("questionFileSchema", () => {
  const file = (c: unknown) => ({ version: 1, sector: "clinic", cases: [c] });
  const ok = (c: unknown) => questionFileSchema.safeParse(file(c)).success;

  it("accepts a valid case", () => expect(ok(evalCase())).toBe(true));

  it("rejects a mistyped key at any level", () => {
    expect(ok({ ...evalCase(), reveiw: true })).toBe(false);
    expect(ok(evalCase({ expect: { outcome: "ANSWERED", mustinclude: [["1"]] } as never }))).toBe(false);
    expect(ok(evalCase({ customer: { needPhone: true } as never }))).toBe(false);
  });

  it("rejects a conversation that does not end with the customer", () => {
    expect(ok(evalCase({ messages: [{ role: "customer", body: "مرحبا" }, { role: "agent", body: "أهلاً" }] }))).toBe(false);
  });

  it("rejects a handoff reason on a case that expects no handoff", () => {
    expect(ok(evalCase({ expect: { outcome: "ANSWERED", handoffReason: "MEDICAL" } }))).toBe(false);
  });

  it("rejects an empty text to look for, which every reply would match", () => {
    expect(ok(evalCase({ expect: { outcome: "ANSWERED", mustInclude: [[" "]] } }))).toBe(false);
    expect(ok(evalCase({ expect: { outcome: "ANSWERED", mustInclude: [[]] } }))).toBe(false);
  });
});
