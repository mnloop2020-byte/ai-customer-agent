import type { PushPayload, PushResult, PushSender } from "@/modules/notifications/push";

export type FakePushCall = { endpoint: string; payload: PushPayload; opts: { urgency: string; ttl: number } };

/**
 * A push sender that never touches the network. Every send is recorded in `calls`. Answers come from `answers`:
 * a list (consumed in call order, then `{ ok: true }`) or a function of the endpoint (deterministic when sends
 * run in parallel). A function that throws simulates a push service that cannot be reached.
 */
export function fakePush(
  answers: Array<PushResult> | ((endpoint: string) => PushResult) = [],
): PushSender & { calls: FakePushCall[] } {
  const calls: FakePushCall[] = [];
  const queue = Array.isArray(answers) ? [...answers] : null;
  return {
    calls,
    async send(sub, payload, opts) {
      calls.push({ endpoint: sub.endpoint, payload, opts });
      if (queue) return queue.shift() ?? { ok: true };
      return (answers as (endpoint: string) => PushResult)(sub.endpoint);
    },
  };
}
