import { afterEach, describe, expect, test, vi } from "vitest";
import { AGENT_REPLY_JSON_SCHEMA, ModelError, openRouterModel } from "@/modules/agent/model";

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

/** A fetch that answers from a queue of responses (or errors) and records each request. */
function queuedFetch(queue: Array<Response | Error | "hang">) {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (next === "hang") {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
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

describe("openRouterModel", () => {
  test("sends model, json_schema and require_parameters; parses content and usage", async () => {
    const f = queuedFetch([ok()]);
    const client = openRouterModel({ apiKey: KEY, model: "anthropic/claude-haiku-5.5", fetchFn: f.fn });
    const result = await client.generate(MESSAGES);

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
      response_format: { type: "json_schema", json_schema: { name: "agent_reply", strict: true, schema: AGENT_REPLY_JSON_SCHEMA } },
      provider: { require_parameters: true },
      temperature: 0.2,
      max_tokens: 1500, // reasoning models spend most of it thinking before the JSON reply
    });
  });

  test("the JSON schema requires every field and allows null for the optional ones", () => {
    expect(AGENT_REPLY_JSON_SCHEMA.required).toEqual(["outcome", "reply", "sourceIds", "question", "handoffReason"]);
    expect(AGENT_REPLY_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(AGENT_REPLY_JSON_SCHEMA.properties.question.type).toEqual(["string", "null"]);
    expect(AGENT_REPLY_JSON_SCHEMA.properties.handoffReason.enum).toEqual(["CUSTOMER_REQUEST", "MEDICAL", "COMPLAINT", null]);
  });

  test("one retry on 503 then success; one retry on a network error", async () => {
    const a = queuedFetch([new Response("busy", { status: 503 }), ok()]);
    await openRouterModel({ apiKey: KEY, model: "m", fetchFn: a.fn }).generate(MESSAGES);
    expect(a.calls()).toBe(2);

    const b = queuedFetch([new TypeError("fetch failed"), ok()]);
    await openRouterModel({ apiKey: KEY, model: "m", fetchFn: b.fn }).generate(MESSAGES);
    expect(b.calls()).toBe(2);
  });

  test("429 twice → ModelError('http') after exactly two attempts", async () => {
    const f = queuedFetch([new Response("", { status: 429 }), new Response("", { status: 429 }), ok()]);
    const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES));
    expect(error.kind).toBe("http");
    expect(f.calls()).toBe(2);
  });

  test("no retry on 400 or 401", async () => {
    for (const status of [400, 401]) {
      const f = queuedFetch([new Response("bad", { status }), ok()]);
      const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES));
      expect(error.kind).toBe("http");
      expect(f.calls()).toBe(1);
    }
  });

  test("timeout after 20 s → ModelError('timeout') after one retry", async () => {
    vi.useFakeTimers();
    const f = queuedFetch(["hang", "hang"]);
    const pending = errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(f.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(20_000);
    const error = await pending;
    expect(error.kind).toBe("timeout");
    expect(f.calls()).toBe(2);
  });

  test("non-JSON content or a missing choice → ModelError('invalid_json'), not retried", async () => {
    const a = queuedFetch([completion("Sure! The price is 800")]);
    expect((await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: a.fn }).generate(MESSAGES))).kind).toBe("invalid_json");
    expect(a.calls()).toBe(1);

    const b = queuedFetch([new Response(JSON.stringify({ choices: [] }), { status: 200 })]);
    expect((await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: b.fn }).generate(MESSAGES))).kind).toBe("invalid_json");
  });

  test("thrown errors never contain the api key or the response body", async () => {
    const f = queuedFetch([new Response(`invalid key ${KEY} for user`, { status: 401 })]);
    const error = await errorOf(openRouterModel({ apiKey: KEY, model: "m", fetchFn: f.fn }).generate(MESSAGES));
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("invalid key");
    expect(JSON.stringify(error)).not.toContain(KEY);
    expect(error.status).toBe(401);
  });
});
