import { afterEach, describe, expect, test, vi } from "vitest";
import { defaultModelClient, ModelError, openRouterModel } from "@/modules/agent/model";
import { env } from "@/shared/config/env";

const KEY = "sk-or-v1-very-secret";
const MESSAGES = [
  { role: "system" as const, content: "rules" },
  { role: "user" as const, content: "كم التبييض؟" },
];

function completion(content: string, status = 200) {
  return new Response(
    JSON.stringify({
      model: "anthropic/claude-haiku-5.5",
      choices: [{ message: { role: "assistant", content } }],
      usage: { prompt_tokens: 321, completion_tokens: 45 },
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

const ok = () => completion(JSON.stringify({ outcome: "ANSWERED", reply: "800 ريال", sourceIds: ["svc1"], question: null, handoffReason: null }));

/**
 * A fetch that answers from a queue of responses (or errors) and records each request. "hang": no answer at all;
 * "stall": the headers arrive, then the body stops; "cut": the connection drops in the middle of the body.
 */
function queuedFetch(queue: Array<Response | Error | "hang" | "stall" | "cut">) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (next === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    }
    if (next === "stall" || next === "cut") {
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(new TextEncoder().encode("{"));
          if (next === "cut") stream.error(new TypeError("terminated"));
          init?.signal?.addEventListener("abort", () => stream.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body, { status: 200 });
    }
    if (next instanceof Error) throw next;
    if (!next) throw new Error("no more responses");
    return next;
  });
  return { fn: fn as unknown as typeof fetch, requests, calls: () => fn.mock.calls.length };
}

async function errorOf(promise: Promise<unknown>): Promise<ModelError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ModelError) return error;
    throw error;
  }
  throw new Error("expected a ModelError");
}

afterEach(() => {
  vi.useRealTimers();
});

/** Any schema: the client sends the one it is given (agentReplyJsonSchema builds the real one, per template). */
const SCHEMA = { type: "object", properties: { reply: { type: "string" } }, required: ["reply"], additionalProperties: false };

describe("openRouterModel", () => {
  test("sends model, json_schema and require_parameters; parses content and usage", async () => {
    const f = queuedFetch([ok()]);
    const client = openRouterModel({ apiKey: KEY, model: "anthropic/claude-haiku-5.5", fetchFn: f.fn });
    const result = await client.generate(MESSAGES, SCHEMA);

    expect(result).toEqual({
      json: { outcome: "ANSWERED", reply: "800 ريال", sourceIds: ["svc1"], question: null, handoffReason: null },
      model: "anthropic/claude-haiku-5.5",
      inputTokens: 321,
      outputTokens: 45,
    });
    const { url, init } = f.requests[0];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      model: "anthropic/claude-haiku-5.5",
      messages: MESSAGES,
      response_format: { type: "json_schema", json_schema: { name: "agent_reply", strict: true, schema: SCHEMA } },
      provider: { require_parameters: true },
      max_tokens: 1500, // reasoning models spend most of it thinking before the JSON reply
    });
  });

  test("temperature is sent, except to Claude models: with require_parameters no provider would take the call", async () => {
    const sent = async (model: string) => {
      const f = queuedFetch([ok()]);
      await openRouterModel({ apiKey: KEY, model, fetchFn: f.fn }).generate(MESSAGES, SCHEMA);
      return JSON.parse(String(f.requests[0].init.body)) as Record<string, unknown>;
    };
    expect(await sent("nvidia/nemotron-3.5-super-vl:free")).toHaveProperty("temperature", 0.2);
    expect(await sent("deepseek/deepseek-v4.1-flash")).toHaveProperty("temperature", 0.2);
    expect(await sent("anthropic/claude-haiku-5.5")).not.toHaveProperty("temperature");
  });

  test("allowed hosts are sent as the only ones, in order, with no storage and no training; none set → any host", async () => {
    const sent = async (hosts?: string[]) => {
      const f = queuedFetch([ok()]);
      await openRouterModel({ apiKey: KEY, model: "m", hosts, fetchFn: f.fn }).generate(MESSAGES, SCHEMA);
      return (JSON.parse(String(f.requests[0].init.body)) as { provider: unknown }).provider;
    };
    const hosts = ["inceptron/fp4", "doubleword/fp8/eu"];
    expect(await sent(hosts)).toEqual({ require_parameters: true, only: hosts, order: hosts, zdr: true, data_collection: "deny" });
    expect(await sent()).toEqual({ require_parameters: true });
    expect(await sent([])).toEqual({ require_parameters: true });
  });

  test("the configured client uses OPENROUTER_PROVIDERS", async () => {
    const before = { ...env };
    const f = queuedFetch([ok()]);
    vi.stubGlobal("fetch", f.fn);
    try {
      Object.assign(env, { OPENROUTER_API_KEY: KEY, OPENROUTER_MODEL: "m", OPENROUTER_PROVIDERS: ["a/eu"] });
      await defaultModelClient()!.generate(MESSAGES, SCHEMA);
    } finally {
      Object.assign(env, before);
      vi.unstubAllGlobals();
    }
    expect(JSON.parse(String(f.requests[0].init.body)).provider).toMatchObject({ only: ["a/eu"], zdr: true });
  });

  test("one retry on 503 then success; one retry on a network error", async () => {
    const a = queuedFetch([new Response("busy", { status: 503 }), ok()]);
    await openRouterModel({ apiKey: KEY, model: "m", fetchFn: a.fn }).generate(MESSAGES, SCHEMA);
    expect(a.calls()).toBe(2);

    const b = queuedFetch([new TypeError("fetch failed"), ok()]);
    await openRouterModel({ apiKey: KEY, model: "m", fetchFn: b.fn }).generate(MESSAGES, SCHEMA);
    expect(b.calls()).toBe(2);
  });

  test("429 twice → ModelError('http') after exactly two attempts", async () => {
    const f = queuedFetch([new Response("", { status: 429 }), new Response("", { status: 429 }), ok()]);
    const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA));
    expect(error.kind).toBe("http");
    expect(f.calls()).toBe(2);
  });

  test("no retry on 400 or 401", async () => {
    for (const status of [400, 401]) {
      const f = queuedFetch([new Response("bad", { status }), ok()]);
      const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA));
      expect(error.kind).toBe("http");
      expect(f.calls()).toBe(1);
    }
  });

  test("timeout after 20 s → ModelError('timeout') after one retry", async () => {
    vi.useFakeTimers();
    const f = queuedFetch(["hang", "hang"]);
    const pending = errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(f.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(20_000);
    const error = await pending;
    expect(error.kind).toBe("timeout");
    expect(f.calls()).toBe(2);
  });

  test("a reply that starts, then stalls → timeout, retried once like any other timeout", async () => {
    vi.useFakeTimers();
    const f = queuedFetch(["stall", ok()]);
    const pending = openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toMatchObject({ inputTokens: 321 });
    expect(f.calls()).toBe(2);

    const twice = queuedFetch(["stall", "stall"]);
    const failed = errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: twice.fn }).generate(MESSAGES, SCHEMA));
    await vi.advanceTimersByTimeAsync(40_000);
    expect((await failed).kind).toBe("timeout");
    expect(twice.calls()).toBe(2);
  });

  test("a connection lost in the middle of the reply → retried once as a network error", async () => {
    const f = queuedFetch(["cut", ok()]);
    const result = await openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA).catch((error: unknown) => error);
    expect(result).toMatchObject({ inputTokens: 321 });
    expect(f.calls()).toBe(2);
  });

  test("a complete body that is not JSON → invalid_json, not retried", async () => {
    const f = queuedFetch([new Response("<html>oops</html>", { status: 200 }), ok()]);
    expect((await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA))).kind).toBe("invalid_json");
    expect(f.calls()).toBe(1);
  });

  test("non-JSON content or a missing choice → ModelError('invalid_json'), not retried", async () => {
    const a = queuedFetch([completion("Sure! The price is 800")]);
    expect((await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: a.fn }).generate(MESSAGES, SCHEMA))).kind).toBe("invalid_json");
    expect(a.calls()).toBe(1);

    const b = queuedFetch([new Response(JSON.stringify({ choices: [] }), { status: 200 })]);
    expect((await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: b.fn }).generate(MESSAGES, SCHEMA))).kind).toBe("invalid_json");
  });

  test("thrown errors never contain the api key or the response body", async () => {
    const f = queuedFetch([new Response(`invalid key ${KEY} for user`, { status: 401 })]);
    const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES, SCHEMA));
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("invalid key");
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect(error.status).toBe(401);
  });
});
