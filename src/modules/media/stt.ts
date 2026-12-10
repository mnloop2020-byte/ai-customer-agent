import { env, sttConfigured } from "@/shared/config/env";
import { baseMime, TRANSCRIPT_MAX } from "./types";

// Voice-to-text through any OpenAI-compatible /audio/transcriptions endpoint (Groq today, OpenRouter or
// another provider by changing STT_* in .env — spec §4.2). No language is sent: the provider detects it, so
// a customer speaking English is not forced into Arabic. A fixed Arabic + English `prompt` (part of the
// OpenAI-compatible API) steers detection: without it, short Saudi-dialect notes (~3 s) came back as Latin
// gibberish (owner's acceptance spike, 2026-12-10: 1/3 right → 3/3). Tests inject fakeStt and never call a provider.
// Results carry a code only — never the key, the audio or the provider's message text.

export type SttResult = { ok: true; text: string; seconds: number | null; model: string } | { ok: false; retryable: boolean; code: string };

export type SttClient = { transcribe(audio: Buffer, mimeType: string): Promise<SttResult> };

const DEFAULT_TIMEOUT_MS = 20_000;

/** Style/language hint only — never customer text, never added to the transcript. */
export const STT_PROMPT_HINT = "السلام عليكم، وش أسعاركم؟ وين مكانكم؟ Hello, how much is it?";

const EXTENSION: Record<string, string> = {
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
};

/** The client for the configured provider (env), or null when STT is not configured. */
export function defaultSttClient(): SttClient | null {
  if (!sttConfigured() || !env.STT_BASE_URL || !env.STT_API_KEY || !env.STT_MODEL) return null;
  return openAiCompatibleStt({ baseUrl: env.STT_BASE_URL, apiKey: env.STT_API_KEY, model: env.STT_MODEL });
}

const seconds = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

export function openAiCompatibleStt(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): SttClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = `${opts.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`;

  return {
    async transcribe(audio, mimeType) {
      const type = baseMime(mimeType);
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(audio)], { type }), `voice.${EXTENSION[type] ?? "ogg"}`);
      form.append("model", opts.model);
      form.append("response_format", "verbose_json");
      form.append("prompt", STT_PROMPT_HINT);

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      try {
        let response: Response;
        try {
          response = await fetchFn(endpoint, {
            method: "POST",
            headers: { Authorization: `Bearer ${opts.apiKey}` },
            body: form,
            signal: controller.signal,
          });
        } catch {
          return { ok: false, retryable: true, code: timedOut ? "timeout" : "network" };
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          return { ok: false, retryable: response.status >= 500 || response.status === 429, code: `http_${response.status}` };
        }
        const payload = (await response.json().catch(() => null)) as { text?: unknown; duration?: unknown; usage?: { seconds?: unknown } } | null;
        if (typeof payload?.text !== "string") return { ok: false, retryable: false, code: "invalid_response" };
        return {
          ok: true,
          text: Array.from(payload.text.trim()).slice(0, TRANSCRIPT_MAX).join(""),
          seconds: seconds(payload.duration) ?? seconds(payload.usage?.seconds),
          model: opts.model,
        };
      } catch {
        return { ok: false, retryable: true, code: timedOut ? "timeout" : "network" };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
