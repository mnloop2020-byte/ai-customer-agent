// composeReply turns every model error into FAILED and reports no cost. This wrapper around fetch sees both, so
// the runner can tell "the model answered badly" from "nobody answered", without any change to the product.

export type Metered = { statuses: number[]; costUsd: number };
export type Meter = { fetchFn: typeof fetch; take(): Promise<Metered> };

type Body = { error?: { code?: unknown }; choices?: Array<{ error?: { code?: unknown } }>; usage?: { cost?: unknown } } | null;

type Call = { status: number; cost: number };

function parse(text: string): Body {
  try {
    return JSON.parse(text) as Body;
  } catch {
    return null; // a complete body that is not JSON is the model's bad answer: it keeps its status
  }
}

/** OpenRouter answers 200 with the error in the body when a model fails while writing; that error is the real status. */
async function readCall(status: number, copy: Response): Promise<Call | null> {
  const text = await copy.text().catch(() => null);
  if (text === null) return null; // stalled or cut off: like a call without a response
  const body = parse(text);
  const code = (body?.error ?? body?.choices?.[0]?.error)?.code;
  const cost = body?.usage?.cost;
  return { status: typeof code === "number" ? code : status, cost: typeof cost === "number" ? cost : 0 };
}

/** `take()` gives the calls made since the last `take()`. A call that got no complete response has no status. */
export function meteredFetch(fetchFn: typeof fetch): Meter {
  const calls: Array<Promise<Call | null>> = [];
  return {
    fetchFn: async (input, init) => {
      const response = await fetchFn(input, init);
      // The caller reads the original at its own pace; an error body is not read (the product drops it too).
      calls.push(response.ok ? readCall(response.status, response.clone()) : Promise.resolve({ status: response.status, cost: 0 }));
      return response;
    },
    async take() {
      const taken = (await Promise.all(calls.splice(0))).filter((call) => call !== null);
      return { statuses: taken.map((c) => c.status), costUsd: taken.reduce((sum, c) => sum + c.cost, 0) };
    },
  };
}
