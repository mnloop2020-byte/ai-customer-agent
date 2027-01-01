// composeReply turns every model error into FAILED and reports no cost. This wrapper around fetch sees both, so
// the runner can tell "the model answered badly" from "nobody answered", without any change to the product.

export type Metered = { statuses: number[]; costUsd: number };
export type Meter = { fetchFn: typeof fetch; take(): Promise<Metered> };

type Body = { error?: { code?: unknown }; choices?: Array<{ error?: { code?: unknown } }>; usage?: { cost?: unknown } } | null;

/** OpenRouter answers 200 with the error in the body when a model fails while writing; that error is the real status. */
async function readCall(status: number, copy: Response): Promise<{ status: number; cost: number }> {
  const body = (await copy.json().catch(() => null)) as Body;
  const code = (body?.error ?? body?.choices?.[0]?.error)?.code;
  const cost = body?.usage?.cost;
  return { status: typeof code === "number" ? code : status, cost: typeof cost === "number" ? cost : 0 };
}

/** `take()` gives the calls made since the last `take()`. A call that got no response has no status. */
export function meteredFetch(fetchFn: typeof fetch): Meter {
  const calls: Array<Promise<{ status: number; cost: number }>> = [];
  return {
    fetchFn: async (input, init) => {
      const response = await fetchFn(input, init);
      // The caller reads the original at its own pace; an error body is not read (the product drops it too).
      calls.push(response.ok ? readCall(response.status, response.clone()) : Promise.resolve({ status: response.status, cost: 0 }));
      return response;
    },
    async take() {
      const taken = await Promise.all(calls.splice(0));
      return { statuses: taken.map((c) => c.status), costUsd: taken.reduce((sum, c) => sum + c.cost, 0) };
    },
  };
}
