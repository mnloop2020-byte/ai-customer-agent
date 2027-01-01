import { describe, expect, it } from "vitest";
import { meteredFetch } from "../../../evals/src/http";

const URL = "https://example.test/chat";
const meterFor = (...responses: Array<Response | Error>) =>
  meteredFetch(async () => {
    const next = responses.shift();
    if (!next || next instanceof Error) throw next ?? new Error("no more responses");
    return next;
  });

describe("meteredFetch", () => {
  it("reads status and cost while the caller still gets the body", async () => {
    const meter = meterFor(Response.json({ choices: [1], usage: { cost: 0.0004 } }));
    const response = await meter.fetchFn(URL);
    expect(await response.json()).toEqual({ choices: [1], usage: { cost: 0.0004 } });
    expect(await meter.take()).toEqual({ statuses: [200], costUsd: 0.0004 });
  });

  it("adds up the calls since the last take, then starts again", async () => {
    const meter = meterFor(new Response("busy", { status: 503 }), Response.json({ usage: { cost: 0.1 } }), Response.json({}));
    await meter.fetchFn(URL);
    await meter.fetchFn(URL);
    expect(await meter.take()).toEqual({ statuses: [503, 200], costUsd: 0.1 });
    await meter.fetchFn(URL);
    expect(await meter.take()).toEqual({ statuses: [200], costUsd: 0 });
  });

  it("reports the error code that OpenRouter puts in the body of a 200", async () => {
    const meter = meterFor(
      Response.json({ error: { code: 429, message: "slow down" } }),
      Response.json({ choices: [{ message: { content: "par" }, finish_reason: "error", error: { code: 502 } }], usage: { cost: 0.2 } }),
    );
    await meter.fetchFn(URL);
    await meter.fetchFn(URL);
    expect(await meter.take()).toEqual({ statuses: [429, 502], costUsd: 0.2 });
  });

  it("passes a network error on and records no status", async () => {
    const meter = meterFor(new Error("offline"));
    await expect(meter.fetchFn(URL)).rejects.toThrow("offline");
    expect(await meter.take()).toEqual({ statuses: [], costUsd: 0 });
  });

  it("keeps the 200 when the body cannot be read", async () => {
    const meter = meterFor(new Response("not json"));
    await meter.fetchFn(URL);
    expect(await meter.take()).toEqual({ statuses: [200], costUsd: 0 });
  });

  it("does not count a reply that stalls or is cut off: nobody answered", async () => {
    const cut = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"choices":['));
        controller.error(new Error("connection lost"));
      },
    });
    const meter = meterFor(new Response(cut), Response.json({ usage: { cost: 0.1 } }));
    const response = await meter.fetchFn(URL);
    await expect(response.text()).rejects.toThrow("connection lost");
    await meter.fetchFn(URL);
    expect(await meter.take()).toEqual({ statuses: [200], costUsd: 0.1 });
  });
});
