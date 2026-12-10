import type { ChatMessage, ModelClient } from "@/modules/agent/model";

/**
 * A model client that never touches the network: `respond` decides the reply JSON for each call (throw to
 * simulate a provider failure). Every call's messages are kept in `calls` so tests can inspect the prompt.
 */
export function fakeModel(
  respond: (messages: ChatMessage[]) => unknown | Promise<unknown>,
): ModelClient & { calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  return {
    calls,
    async generate(messages) {
      calls.push(messages);
      const json = await respond(messages);
      return { json, model: "fake/model", inputTokens: 100, outputTokens: 20 };
    },
  };
}

export const answer = (reply: string, sourceIds: string[] = []) => ({ outcome: "ANSWERED", reply, sourceIds, question: null, handoffReason: null });
export const unknown = (reply: string, question: string) => ({ outcome: "UNKNOWN", reply, sourceIds: [], question, handoffReason: null });
export const handoff = (reply: string, reason: "CUSTOMER_REQUEST" | "MEDICAL" | "COMPLAINT") => ({
  outcome: "HANDOFF",
  reply,
  sourceIds: [],
  question: null,
  handoffReason: reason,
});

/**
 * Turns the agent on in a test workspace. Since Part 4c the agent needs a schedule: "always open" keeps the
 * pre-4c behaviour (answers at any hour) for tests that are not about opening hours.
 */
export async function enableAgent(ownerHeaders: Headers): Promise<void> {
  const { saveAgentProfile, setAgentEnabled } = await import("@/modules/agent/settings");
  const { EMPTY_HOURS } = await import("@/modules/agent/hours");
  await saveAgentProfile(ownerHeaders, { businessDescription: "", openingHours: EMPTY_HOURS, alwaysOpen: true });
  await setAgentEnabled(ownerHeaders, true);
}
