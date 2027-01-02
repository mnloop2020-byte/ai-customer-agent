// Asks a model every question of the eval, through the production composeReply, and stores the checked replies.
// Usage: npm run eval -- --model <openrouter id> [--sector clinic|real-estate] [--runs 1] [--only <id,id>] [--max-usd 1] [--hosts <slug,slug>]
// Hosts: OPENROUTER_PROVIDERS of .env unless --hosts is given (--hosts any = no limit). Each choice has its own results file.
// Run the same command again to continue after a stop: answered cases are skipped.
// Prints ids, outcomes and counts; never the key.
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { composeReply, type AgentContext } from "@/modules/agent/compose";
import { acceptsTemperature, openRouterModel, type ModelClient } from "@/modules/agent/model";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { redis } from "@/shared/redis/client";
import { checkCase } from "./checks";
import { buildContext, loadFixture, loadQuestions, nowFor } from "./context";
import { meteredFetch, type Meter } from "./http";
import { appendResult, isSettled, readResults, remaining, slugOf, type ResultLine } from "./store";
import { SECTORS, type EvalCase, type Sector } from "./types";

const PAUSE_MS = 3_500; // at most 17 cases a minute; the free limit is 20 requests
const RATE_LIMIT_WAIT_MS = 65_000;
const MAX_UNANSWERED = 3;

/** USD per token. */
export type Price = { input: number; output: number };
export type EvalTask = { c: EvalCase; run: number; sector: Sector; version: number };
export type StopReason = "done" | "rate-limit" | "account" | "no-answer" | "budget";

const costOf = (tokens: Price, price: Price) => tokens.input * price.input + tokens.output * price.output;

/**
 * Runs the tasks one by one. Cases that stop the run (rate limit, account, three in a row without an answer) are
 * not stored: they say nothing about the model.
 */
export async function runEval(input: {
  todo: EvalTask[];
  contextFor: (task: EvalTask) => AgentContext;
  modelId: string;
  model: ModelClient;
  meter: Meter;
  append: (line: ResultLine) => void;
  sleep: (ms: number) => Promise<void>;
  maxUsd: number;
  price: Price;
}): Promise<{ stop: StopReason; ran: number; left: number; spentUsd: number }> {
  const { todo, meter, price, sleep } = input;
  const paid = price.input + price.output > 0;
  let spentUsd = 0;
  let ran = 0;
  let unanswered: ResultLine[] = []; // held back until we know it was not an outage

  const store = (lines: ResultLine[]) => {
    lines.forEach(input.append);
    ran += lines.length;
  };
  const end = (stop: StopReason) => ({ stop, ran, left: todo.length - ran, spentUsd });

  async function ask(task: EvalTask): Promise<ResultLine> {
    const { c, run, sector, version } = task;
    const at = new Date().toISOString();
    const r = await composeReply(input.contextFor(task), c.messages, input.model, nowFor(c.at));
    const { statuses, costUsd: reported } = await meter.take();
    const inputTokens = r.inputTokens ?? 0;
    const outputTokens = r.outputTokens ?? 0;
    const costUsd = reported || costOf({ input: inputTokens, output: outputTokens }, price);
    spentUsd += costUsd;
    const { outcome, reply, sourceIds, handoffReason, extras, blockedNumber, latencyMs } = r;
    return {
      caseId: c.id, sector, version, run, model: input.modelId, at,
      outcome, reply, sourceIds, handoffReason, extras, blockedNumber,
      checks: checkCase(c, r), inputTokens, outputTokens, costUsd, latencyMs, statuses,
    };
  }

  const limited = (line: ResultLine) => !isSettled(line) && line.statuses.includes(429);

  for (const [i, task] of todo.entries()) {
    if (paid && spentUsd >= input.maxUsd) {
      store(unanswered);
      return end("budget");
    }
    if (i > 0) await sleep(PAUSE_MS);
    let line = await ask(task);
    if (limited(line)) {
      await sleep(RATE_LIMIT_WAIT_MS);
      line = await ask(task);
      if (limited(line)) return end("rate-limit");
    }
    if (isSettled(line)) {
      store([...unanswered, line]);
      unanswered = [];
      continue;
    }
    if (line.statuses.some((s) => s === 401 || s === 402 || s === 403)) return end("account");
    unanswered.push(line);
    if (unanswered.length === MAX_UNANSWERED) return end("no-answer");
  }
  store(unanswered);
  return end("done");
}

/** Expected cost of `count` cases, from the mean tokens of the results so far or, without any, 4,000 in / 600 out. */
export function estimateUsd(count: number, price: Price, lines: ResultLine[]): number {
  const used = lines.filter((l) => l.inputTokens > 0);
  const mean = (key: "inputTokens" | "outputTokens") => used.reduce((sum, l) => sum + l[key], 0) / used.length;
  const tokens = used.length ? { input: mean("inputTokens"), output: mean("outputTokens") } : { input: 4_000, output: 600 };
  return count * costOf(tokens, price);
}

const modelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      pricing: z.object({ prompt: z.coerce.number(), completion: z.coerce.number() }),
      supported_parameters: z.array(z.string()).default([]),
    }),
  ),
});

/** A model limited to some hosts is measured apart: "x/y@host/a,host/b". */
export const labelOf = (id: string, hosts: string[]): string => (hosts.length ? `${id}@${hosts.join(",")}` : id);
export function parseLabel(label: string): { id: string; hosts: string[] } {
  const [id, hosts] = label.split("@");
  return { id, hosts: hosts ? hosts.split(",") : [] };
}

const endpointsSchema = z.object({
  data: z.object({
    endpoints: z.array(z.object({ tag: z.string(), pricing: z.object({ prompt: z.coerce.number(), completion: z.coerce.number() }) })),
  }),
});

/** The dearest of the allowed hosts: any of them may answer. Throws when one does not run the model now. */
export function hostPrice(payload: unknown, hosts: string[]): Price {
  const { endpoints } = endpointsSchema.parse(payload).data;
  const prices = hosts.map((slug) => {
    const host = endpoints.find((e) => e.tag === slug);
    if (!host) throw new Error(`"${slug}" does not run this model now. Copy the slug from the model's page on openrouter.ai.`);
    return host.pricing;
  });
  return { input: Math.max(...prices.map((p) => p.prompt)), output: Math.max(...prices.map((p) => p.completion)) };
}

export async function fetchHostPrice(id: string, hosts: string[]): Promise<Price> {
  const response = await fetch(`https://openrouter.ai/api/v1/models/${id}/endpoints`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`OpenRouter's host list answered ${response.status}.`);
  return hostPrice(await response.json(), hosts);
}

/** What openRouterModel sends besides the schema; it only accepts providers that support all of it. */
const sentParameters = (id: string) => ["response_format", "max_tokens", ...(acceptsTemperature(id) ? ["temperature"] : [])];

/** Finds the model in OpenRouter's live list; throws when it cannot be used here. */
export function pickModel(payload: unknown, id: string): { price: Price; unsupported: string[] } {
  const model = modelsSchema.parse(payload).data.find((m) => m.id === id);
  if (!model) throw new Error(`OpenRouter has no model "${id}". Copy the id from openrouter.ai/models.`);
  if (!model.supported_parameters.includes("structured_outputs")) throw new Error(`"${id}" does not support structured_outputs, which the agent needs.`);
  const price = { input: model.pricing.prompt, output: model.pricing.completion };
  if (!(price.input >= 0 && price.output >= 0)) throw new Error(`"${id}" has no fixed price, so its cost cannot be limited.`);
  return { price, unsupported: sentParameters(id).filter((p) => !model.supported_parameters.includes(p)) };
}

export function parseCommand(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string" },
      sector: { type: "string" },
      runs: { type: "string", default: "1" },
      only: { type: "string" },
      hosts: { type: "string" },
      "max-usd": { type: "string", default: "1" },
    },
  });
  const sector = SECTORS.find((s) => s === values.sector);
  const runs = Number(values.runs);
  const maxUsd = Number(values["max-usd"]);
  if (!values.model) throw new Error("--model <openrouter id> is required.");
  if (values.sector !== undefined && !sector) throw new Error(`--sector must be one of: ${SECTORS.join(", ")}.`);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error("--runs must be a whole number from 1 to 10.");
  if (!(maxUsd > 0 && Number.isFinite(maxUsd))) throw new Error("--max-usd must be a number above 0.");
  const list = (text?: string) => text?.split(",").map((part) => part.trim()).filter(Boolean) ?? null;
  const only = list(values.only);
  const hosts = values.hosts === "any" ? [] : list(values.hosts); // null → as in .env
  return { model: values.model, sectors: sector ? [sector] : [...SECTORS], runs, only, hosts, maxUsd };
}

const STOPPED: Record<StopReason, string> = {
  done: "Done: every case has an answer or was tried.",
  "rate-limit": "Stopped: OpenRouter's request limit. The free daily limit starts again at 00:00 UTC. Run the same command again then.",
  account: "Stopped: OpenRouter refused the key, the credit or the access (401/402/403). Fix that, then run the same command again.",
  "no-answer": "Stopped: three cases in a row without an answer (internet, the provider, or timeouts). Run the same command again later.",
  budget: "Stopped: the spend reached --max-usd. Run the same command again to continue with a new limit.",
};

async function main(): Promise<void> {
  const command = parseCommand(process.argv.slice(2));
  const { model: id, runs, only, maxUsd } = command;
  const hosts = command.hosts ?? env.OPENROUTER_PROVIDERS;
  const modelId = labelOf(id, hosts);
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("Set OPENROUTER_API_KEY in .env first.");

  const response = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`OpenRouter's model list answered ${response.status}.`);
  const { price: listPrice, unsupported } = pickModel(await response.json(), id);
  const price = hosts.length ? await fetchHostPrice(id, hosts) : listPrice;
  if (unsupported.length) console.warn(`Warning: "${modelId}" does not list ${unsupported.join(", ")}, which the agent sends; OpenRouter may refuse every call.`);

  const files = command.sectors.map(loadQuestions);
  const unknownIds = only?.filter((id) => !files.some((f) => f.cases.some((c) => c.id === id)));
  if (unknownIds?.length) throw new Error(`Unknown case id: ${unknownIds.join(", ")}.`);

  const resultsFile = path.join(process.cwd(), "evals", "results", `${slugOf(modelId)}.jsonl`);
  const lines = readResults(resultsFile);
  const todo = files
    .flatMap(({ sector, version, cases }) =>
      remaining(only ? cases.filter((c) => only.includes(c.id)) : cases, lines, { version, runs }).map((t) => ({ ...t, sector, version })),
    )
    .sort((a, b) => a.run - b.run); // stable: both sectors of run 1 first
  console.log(`${modelId}: ${todo.length} to run.`);

  const estimate = estimateUsd(todo.length, price, lines);
  if (estimate > 0) console.log(`Estimated cost $${estimate.toFixed(4)}, limit $${maxUsd}.`);
  if (estimate > maxUsd) throw new Error("The estimate is above the limit; nothing was sent. Raise --max-usd to go on.");

  const fixtures = new Map(command.sectors.map((sector) => [sector, loadFixture(sector)]));
  const meter = meteredFetch(fetch);
  let count = 0;
  const { stop, ran, left, spentUsd } = await runEval({
    todo,
    contextFor: ({ c, sector }) => buildContext(fixtures.get(sector)!, c),
    modelId,
    model: openRouterModel({ apiKey, model: id, hosts, fetchFn: meter.fetchFn }),
    meter,
    append: (line) => {
      appendResult(resultsFile, line);
      const verdict = !isSettled(line) ? "no answer, will run again" : line.checks.pass ? "pass" : "fail";
      console.log(`[${++count}/${todo.length}] ${line.caseId} run ${line.run}: ${line.outcome}, ${verdict} (${(line.latencyMs / 1000).toFixed(1)} s)`);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    maxUsd,
    price,
  });
  console.log(`${STOPPED[stop]}\nStored ${ran}, left ${left}, spent $${spentUsd.toFixed(4)}.`);
  if (stop !== "done") process.exitCode = 2;
}

// Only as a command; tests import this file.
if (/[\\/]evals[\\/]src[\\/]run\.ts$/.test(process.argv[1] ?? "")) {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
      redis.disconnect();
    });
}
