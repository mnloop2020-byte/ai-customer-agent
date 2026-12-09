import { vi } from "vitest";

/** A fetch that answers from a queue (a Response, an Error to throw, or "hang" until aborted) and records requests. */
export function queuedFetch(queue: Array<Response | Error | "hang">) {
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
  return { fn: fn as unknown as typeof fetch, requests };
}

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
