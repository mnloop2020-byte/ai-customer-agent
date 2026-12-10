import { env } from "@/shared/config/env";

// The AI model behind the agent: one OpenRouter call per turn (OpenAI-compatible API, no SDK).
// Tests never reach this: they inject a fake ModelClient. Nothing here logs; errors carry no key and no
// response body (it may echo the key or the conversation).

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ModelResult = { json: unknown; model: string; inputTokens: number; outputTokens: number };

export type ModelClient = { generate(messages: ChatMessage[]): Promise<ModelResult> };

export class ModelError extends Error {
  constructor(
    readonly kind: "timeout" | "http" | "network" | "invalid_json",
    readonly status?: number,
  ) {
    super(`Model request failed: ${kind}${status ? ` ${status}` : ""}`);
    this.name = "ModelError";
  }
}

/**
 * The reply format the provider must follow (strict JSON schema: every field required, optional ones may
 * be null). It matches agentReplySchema in guard.ts, which re-checks the result anyway.
 */
export const AGENT_REPLY_JSON_SCHEMA = {
  type: "object",
  properties: {
    outcome: { type: "string", enum: ["ANSWERED", "UNKNOWN", "HANDOFF"] },
    reply: { type: "string" },
    sourceIds: { type: "array", items: { type: "string" } },
    question: { type: ["string", "null"] },
    handoffReason: { type: ["string", "null"], enum: ["CUSTOMER_REQUEST", "MEDICAL", "COMPLAINT", null] },
  },
  required: ["outcome", "reply", "sourceIds", "question", "handoffReason"],
  additionalProperties: false,
} as const;

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_TIMEOUT_MS = 20_000;

type Attempt = { ok: true; result: ModelResult } | { ok: false; error: ModelError; retryable: boolean };

function parseCompletion(payload: unknown, fallbackModel: string): ModelResult {
  const data = payload as {
    model?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
  } | null;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new ModelError("invalid_json");
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new ModelError("invalid_json");
  }
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  return {
    json,
    model: typeof data?.model === "string" ? data.model : fallbackModel,
    inputTokens: count(data?.usage?.prompt_tokens),
    outputTokens: count(data?.usage?.completion_tokens),
  };
}

/**
 * OpenRouter client. Each attempt times out after `timeoutMs` (default 20 s). One retry, only for
 * temporary failures: 429, 5xx, a network error or a timeout. Other 4xx and unreadable replies fail at once.
 */
export function openRouterModel(opts: { apiKey: string; model: string; fetchFn?: typeof fetch; timeoutMs?: number }): ModelClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function attempt(messages: ChatMessage[]): Promise<Attempt> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetchFn(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          messages,
          response_format: { type: "json_schema", json_schema: { name: "agent_reply", strict: true, schema: AGENT_REPLY_JSON_SCHEMA } },
          provider: { require_parameters: true }, // route only to providers that honour the JSON schema
          temperature: 0.2,
          // A cap, not a cost: reasoning models (e.g. free Nemotron) spent 280–490 tokens thinking before the JSON
          // reply, so 600 cut some replies off (invalid_json). Non-reasoning models write ~100–200 tokens.
          max_tokens: 1500,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        const retryable = response.status === 429 || response.status >= 500;
        return { ok: false, error: new ModelError("http", response.status), retryable };
      }
      const payload = await response.json().catch(() => null);
      return { ok: true, result: parseCompletion(payload, opts.model) };
    } catch (error) {
      if (error instanceof ModelError) return { ok: false, error, retryable: false };
      if (timedOut) return { ok: false, error: new ModelError("timeout"), retryable: true };
      return { ok: false, error: new ModelError("network"), retryable: true };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async generate(messages) {
      const first = await attempt(messages);
      if (first.ok) return first.result;
      if (!first.retryable) throw first.error;
      const second = await attempt(messages);
      if (second.ok) return second.result;
      throw second.error;
    },
  };
}

/** The configured client, or null when OPENROUTER_API_KEY is not set (the agent is then "not configured"). */
export function defaultModelClient(): ModelClient | null {
  if (!env.OPENROUTER_API_KEY || !env.OPENROUTER_MODEL) return null;
  return openRouterModel({ apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL });
}
