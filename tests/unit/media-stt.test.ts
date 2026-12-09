import { describe, expect, test } from "vitest";
import { openAiCompatibleStt, STT_PROMPT_HINT } from "@/modules/media/stt";
import { jsonResponse, queuedFetch } from "../helpers/fetch";

const KEY = "gsk_very_secret_stt_key";

function stt(queue: Array<Response | Error | "hang">, timeoutMs = 20_000) {
  const f = queuedFetch(queue);
  return {
    c: openAiCompatibleStt({ baseUrl: "https://api.groq.com/openai/v1", apiKey: KEY, model: "whisper-large-v3-turbo", fetchFn: f.fn, timeoutMs }),
    requests: f.requests,
  };
}

describe("OpenAI-compatible STT client", () => {
  test("stt: sends multipart file/model/response_format=verbose_json and no language field", async () => {
    const { c, requests } = stt([jsonResponse({ text: " مرحبا ", duration: 11.47, language: "Arabic" })]);
    await c.transcribe(Buffer.from("OggS"), "audio/ogg");
    expect(requests[0].url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(requests[0].init.method).toBe("POST");
    expect(new Headers(requests[0].init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    const form = requests[0].init.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("response_format")).toBe("verbose_json");
    expect(form.has("language")).toBe(false);
    const file = form.get("file") as File;
    expect(file.name).toBe("voice.ogg");
    expect(file.type).toBe("audio/ogg");
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe("OggS");
  });

  test("stt: sends a fixed Arabic + English prompt hint (short dialect notes were misdetected as other languages)", async () => {
    const { c, requests } = stt([jsonResponse({ text: "وين مكانكم؟", duration: 3.4 })]);
    await c.transcribe(Buffer.from("OggS"), "audio/ogg");
    const prompt = (requests[0].init.body as FormData).get("prompt");
    expect(prompt).toBe(STT_PROMPT_HINT);
    expect(STT_PROMPT_HINT).toMatch(/[؀-ۿ]/);
    expect(STT_PROMPT_HINT).toMatch(/[A-Za-z]/);
  });

  test("stt: file name follows the type (mp3, m4a, aac, amr)", async () => {
    for (const [mime, name] of [["audio/mpeg", "voice.mp3"], ["audio/mp4", "voice.m4a"], ["audio/aac", "voice.aac"], ["audio/amr", "voice.amr"]]) {
      const { c, requests } = stt([jsonResponse({ text: "x" })]);
      await c.transcribe(Buffer.from("a"), mime);
      expect(((requests[0].init.body as FormData).get("file") as File).name).toBe(name);
    }
  });

  test("stt: verbose_json {text, duration} → {ok, text trimmed, seconds: duration}; usage.seconds used when no duration", async () => {
    expect(await stt([jsonResponse({ text: " مرحبا ", duration: 11.47 })]).c.transcribe(Buffer.from("a"), "audio/ogg")).toEqual({
      ok: true,
      text: "مرحبا",
      seconds: 11.47,
      model: "whisper-large-v3-turbo",
    });
    expect(await stt([jsonResponse({ text: "x", usage: { seconds: 9 } })]).c.transcribe(Buffer.from("a"), "audio/ogg")).toMatchObject({ seconds: 9 });
    expect(await stt([jsonResponse({ text: "x" })]).c.transcribe(Buffer.from("a"), "audio/ogg")).toMatchObject({ seconds: null });
    expect(await stt([jsonResponse({ nothing: 1 })]).c.transcribe(Buffer.from("a"), "audio/ogg")).toEqual({ ok: false, retryable: false, code: "invalid_response" });
  });

  test("stt: 429 and 5xx → retryable; 401 → permanent; timeout/network → retryable; error code never contains the key", async () => {
    const results = [
      await stt([jsonResponse({ error: { message: `rate ${KEY}` } }, 429)]).c.transcribe(Buffer.from("a"), "audio/ogg"),
      await stt([new Response("x", { status: 502 })]).c.transcribe(Buffer.from("a"), "audio/ogg"),
      await stt([jsonResponse({ error: { message: "Invalid API Key" } }, 401)]).c.transcribe(Buffer.from("a"), "audio/ogg"),
      await stt([jsonResponse({ error: { message: "bad" } }, 400)]).c.transcribe(Buffer.from("a"), "audio/ogg"),
      await stt(["hang"], 20).c.transcribe(Buffer.from("a"), "audio/ogg"),
      await stt([new TypeError(`fetch failed ${KEY}`)]).c.transcribe(Buffer.from("a"), "audio/ogg"),
    ];
    expect(results).toEqual([
      { ok: false, retryable: true, code: "http_429" },
      { ok: false, retryable: true, code: "http_502" },
      { ok: false, retryable: false, code: "http_401" },
      { ok: false, retryable: false, code: "http_400" },
      { ok: false, retryable: true, code: "timeout" },
      { ok: false, retryable: true, code: "network" },
    ]);
    expect(JSON.stringify(results)).not.toContain(KEY);
  });

  test("stt: text over 4000 chars is cut to 4000", async () => {
    const result = await stt([jsonResponse({ text: "ب".repeat(4500) })]).c.transcribe(Buffer.from("a"), "audio/ogg");
    expect(result.ok && Array.from(result.text).length).toBe(4000);
  });
});
