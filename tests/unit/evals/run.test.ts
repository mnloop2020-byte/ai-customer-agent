import { describe, expect, it } from "vitest";
import { openRouterModel } from "@/modules/agent/model";
import { answer } from "../../helpers/agent";
import { buildContext, loadFixture } from "../../../evals/src/context";
import { meteredFetch } from "../../../evals/src/http";
import { estimateUsd, hostPrice, labelOf, parseCommand, parseLabel, pickModel, runEval, type EvalTask } from "../../../evals/src/run";
import type { ResultLine } from "../../../evals/src/store";
import type { EvalCase } from "../../../evals/src/types";

const KEY = "sk-or-very-secret";
const FREE = { input: 0, output: 0 };
const PAID = { input: 1e-6, output: 2e-6 };

const tasks = (count: number): EvalTask[] =>
  Array.from({ length: count }, (_, i): EvalTask => {
    const c: EvalCase = {
      id: `c-${i + 1}`,
      category: "info",
      lang: "ar",
      at: "open",
      messages: [{ role: "customer", body: "مرحبا" }],
      expect: { outcome: "ANSWERED", mustInclude: [["أهلاً"]] },
    };
    return { c, run: 1, sector: "clinic", version: 1 };
  });

const ok = (cost?: number) => () =>
  Response.json({
    model: "x/y",
    choices: [{ message: { content: JSON.stringify(answer("أهلاً بك")) } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100, ...(cost === undefined ? {} : { cost }) },
  });
const status = (code: number) => () => new Response("no", { status: code });
const offline = () => {
  throw new TypeError("fetch failed");
};

/** Runs through the real openRouterModel and composeReply; `script` is one entry per HTTP call. */
async function run(script: Array<() => Response>, over: { count?: number; price?: typeof PAID; maxUsd?: number } = {}) {
  const lines: ResultLine[] = [];
  const sleeps: number[] = [];
  let calls = 0;
  const meter = meteredFetch(async () => {
    const next = script[calls++];
    if (!next) throw new Error("unexpected call");
    return next();
  });
  const fixture = loadFixture("clinic");
  const result = await runEval({
    todo: tasks(over.count ?? script.length),
    contextFor: (task) => buildContext(fixture, task.c),
    modelId: "x/y",
    model: openRouterModel({ apiKey: KEY, model: "x/y", fetchFn: meter.fetchFn }),
    meter,
    append: (line) => lines.push(line),
    sleep: async (ms) => void sleeps.push(ms),
    maxUsd: over.maxUsd ?? 1,
    price: over.price ?? FREE,
  });
  return { result, lines, sleeps, calls };
}

describe("runEval", () => {
  it("stores checks, tokens and cost, waits between cases, and never stores the key", async () => {
    const { result, lines, sleeps } = await run([ok(0.001), ok(0.002)], { price: PAID });
    expect(result).toEqual({ stop: "done", ran: 2, left: 0, spentUsd: expect.closeTo(0.003) });
    expect(lines[0]).toMatchObject({
      caseId: "c-1", sector: "clinic", version: 1, run: 1, model: "x/y", outcome: "ANSWERED", reply: "أهلاً بك",
      inputTokens: 1000, outputTokens: 100, costUsd: 0.001, statuses: [200], checks: { pass: true },
    });
    expect(sleeps).toEqual([3500]);
    expect(JSON.stringify(lines)).not.toContain(KEY);
  });

  it("waits and tries once more after a 429", async () => {
    const { result, lines, sleeps } = await run([status(429), status(429), ok()], { count: 1 });
    expect(result).toMatchObject({ stop: "done", ran: 1, left: 0 });
    expect(sleeps).toEqual([65_000]);
    expect(lines).toHaveLength(1);
  });

  it("stops at a second 429 and stores nothing for that case", async () => {
    const { result, lines, calls } = await run([ok(), status(429), status(429), status(429), status(429)], { count: 3 });
    expect(result).toMatchObject({ stop: "rate-limit", ran: 1, left: 2 });
    expect(lines.map((l) => l.caseId)).toEqual(["c-1"]);
    expect(calls).toBe(5);
  });

  it("sees a rate limit that arrives inside a 200", async () => {
    const limited = () => Response.json({ error: { code: 429, message: "limit" } });
    const { result, lines } = await run([limited, limited], { count: 1 });
    expect(result.stop).toBe("rate-limit");
    expect(lines).toEqual([]);
  });

  it.each([401, 402, 403])("stops at once on %i", async (code) => {
    const { result, lines } = await run([status(code)], { count: 2 });
    expect(result).toMatchObject({ stop: "account", ran: 0, left: 2 });
    expect(lines).toEqual([]);
  });

  it.each([
    ["the internet is down", offline],
    ["the provider is down", status(503)],
  ])("stops after three cases in a row without an answer (%s), storing none", async (_, fail) => {
    const { result, lines } = await run(Array(6).fill(fail), { count: 5 });
    expect(result).toMatchObject({ stop: "no-answer", ran: 0, left: 5 });
    expect(lines).toEqual([]);
  });

  it("stores a single unanswered case and goes on", async () => {
    const { result, lines } = await run([offline, offline, ok(), offline, offline], { count: 3 });
    expect(result).toMatchObject({ stop: "done", ran: 3, left: 0 });
    expect(lines.map((l) => [l.caseId, l.statuses])).toEqual([["c-1", []], ["c-2", [200]], ["c-3", []]]);
  });

  it("stores an unreadable reply as a failure of the model", async () => {
    const { lines } = await run([() => Response.json({ choices: [{ message: { content: "not json" } }] })]);
    expect(lines[0]).toMatchObject({ outcome: "FAILED", statuses: [200], checks: { failed: true, pass: false } });
  });

  it("stops a paid run when the limit is reached", async () => {
    const { result, lines } = await run([ok(0.6), ok(0.6)], { count: 3, price: PAID, maxUsd: 1 });
    expect(result).toMatchObject({ stop: "budget", ran: 2, left: 1 });
    expect(lines).toHaveLength(2);
  });

  it("counts tokens times price when the provider reports no cost", async () => {
    const { result, lines } = await run([ok()], { price: PAID });
    expect(lines[0].costUsd).toBeCloseTo(0.0012);
    expect(result.spentUsd).toBeCloseTo(0.0012);
  });
});

describe("estimateUsd", () => {
  it("assumes 4,000 in and 600 out until there are results", () => {
    expect(estimateUsd(10, PAID, [])).toBeCloseTo(10 * (0.004 + 0.0012));
  });
  it("then uses the mean of the lines that have tokens", async () => {
    const { lines } = await run([ok()]);
    const noTokens = { ...lines[0], inputTokens: 0, outputTokens: 0 };
    expect(estimateUsd(10, PAID, [...lines, noTokens])).toBeCloseTo(10 * (0.001 + 0.0002));
  });
});

describe("pickModel", () => {
  const params = ["structured_outputs", "response_format", "temperature", "max_tokens"];
  const list = (over: object = {}) => ({
    data: [{ id: "x/y", pricing: { prompt: "0.000001", completion: "0.000002" }, supported_parameters: params, ...over }],
  });
  it("gives the live price", () => {
    expect(pickModel(list(), "x/y")).toEqual({ price: PAID, unsupported: [] });
  });
  it("refuses a missing model, one without structured outputs, and an unknown price", () => {
    expect(() => pickModel(list(), "no/such-model")).toThrow(/no\/such-model/);
    expect(() => pickModel(list({ supported_parameters: ["temperature"] }), "x/y")).toThrow(/structured_outputs/);
    expect(() => pickModel(list({ pricing: { prompt: "-1", completion: "-1" } }), "x/y")).toThrow(/price/);
  });
  it("names the parameters the product sends that the model does not list", () => {
    expect(pickModel(list({ supported_parameters: params.filter((p) => p !== "temperature") }), "x/y").unsupported).toEqual(["temperature"]);
  });
  it("does not name temperature for a Claude model: the product does not send it there", () => {
    const claude = list({ id: "anthropic/claude-haiku-5.5", supported_parameters: params.filter((p) => p !== "temperature") });
    expect(pickModel(claude, "anthropic/claude-haiku-5.5").unsupported).toEqual([]);
  });
});

describe("allowed hosts", () => {
  it("label: the results of a model on chosen hosts are kept apart from any other host", () => {
    expect(labelOf("x/y", [])).toBe("x/y");
    expect(labelOf("x/y", ["h/fp4", "k/eu"])).toBe("x/y@h/fp4,k/eu");
    expect(parseLabel("x/y@h/fp4,k/eu")).toEqual({ id: "x/y", hosts: ["h/fp4", "k/eu"] });
    expect(parseLabel("x/y:free")).toEqual({ id: "x/y:free", hosts: [] });
  });
  it("price: the dearest allowed host, so the limit is never below the real cost", () => {
    const endpoint = (tag: string, prompt: string, completion: string) => ({ tag, pricing: { prompt, completion } });
    const payload = { data: { endpoints: [endpoint("h/fp4", "1e-7", "5e-7"), endpoint("k/eu", "2e-7", "4e-7"), endpoint("z/us", "9", "9")] } };
    expect(hostPrice(payload, ["h/fp4"])).toEqual({ input: 1e-7, output: 5e-7 });
    expect(hostPrice(payload, ["h/fp4", "k/eu"])).toEqual({ input: 2e-7, output: 5e-7 });
    expect(() => hostPrice(payload, ["h/fp4", "gone/eu"])).toThrow(/gone\/eu/);
  });
});

describe("parseCommand", () => {
  it("has safe defaults", () => {
    expect(parseCommand(["--model", "x/y"])).toEqual({ model: "x/y", sectors: ["clinic", "real-estate"], runs: 1, only: null, hosts: null, maxUsd: 1 });
  });
  it("reads every flag", () => {
    expect(parseCommand(["--model", "x/y", "--sector", "clinic", "--runs", "3", "--only", "a, b", "--max-usd", "0.5", "--hosts", "h/fp4, k/eu"])).toEqual({
      model: "x/y", sectors: ["clinic"], runs: 3, only: ["a", "b"], hosts: ["h/fp4", "k/eu"], maxUsd: 0.5,
    });
  });
  it.each([[[]], [["--model", "x/y", "--sector", "shop"]], [["--model", "x/y", "--runs", "0"]], [["--model", "x/y", "--max-usd", "abc"]], [["--model", "x/y", "--max-usd", ""]], [["--model", "x/y", "--modle", "z"]]])(
    "refuses %j",
    (argv) => {
      expect(() => parseCommand(argv)).toThrow();
    },
  );
});
