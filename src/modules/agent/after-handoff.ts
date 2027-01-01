import type { NeedsHumanReason } from "@/generated/prisma/client";
import { isClosedForCustomer, nextOpening, type Schedule } from "@/modules/agent/hours";
import type { Tx } from "@/modules/crm/activity";

// What the agent does once a conversation needs a person (spec 2026-12-31-agent-after-handoff). Every duration and
// every "which reason" choice is here, so a change of policy is a change of this file and its tests.

const MINUTE = 60_000;
/** A customer still waiting this long after a hand-off is reassured once. */
export const REASSURE_AFTER_MS = 10 * MINUTE;
/** A hand-off made while closed counts from the next opening: the team needs time for the night's messages. */
export const REASSURE_AFTER_OPENING_MS = 60 * MINUTE;
/** The agent returns this long after the last staff message. */
export const RETURN_AFTER_STAFF_MS = 24 * 60 * MINUTE;

const RANK: Record<NeedsHumanReason, number> = {
  AGENT_UNKNOWN: 0,
  AGENT_ERROR: 0,
  CUSTOMER_REQUEST: 1,
  NON_TEXT: 1,
  MEDICAL: 2,
  COMPLAINT: 2,
};

/** Whether `next` is more serious than the reason the conversation already has (none → yes). */
export const isHigher = (next: NeedsHumanReason, current: NeedsHumanReason | null): boolean =>
  current === null || RANK[next] > RANK[current];

/** An automatic answer could do harm here: the agent stays silent until staff act. */
export const stopsAgent = (reason: NeedsHumanReason): boolean => reason === "MEDICAL" || reason === "COMPLAINT";

export const staffPauseOver = (lastStaffMessageAt: Date | null, now: Date): boolean =>
  lastStaffMessageAt !== null && now.getTime() - lastStaffMessageAt.getTime() >= RETURN_AFTER_STAFF_MS;

/**
 * Whether the agent stays silent in this conversation. Paused without "needs human" means staff replied (a reply
 * clears that flag); only that pause ends by itself. The others wait for staff.
 */
export async function agentIsSilentInTx(
  tx: Tx,
  conversationId: string,
  state: { agentPaused: boolean; needsHuman: boolean },
  now: Date,
): Promise<boolean> {
  if (!state.agentPaused) return false;
  if (state.needsHuman) return true;
  const last = await tx.message.findFirst({
    where: { conversationId, senderType: "USER" },
    orderBy: { seq: "desc" },
    select: { createdAt: true },
  });
  return !staffPauseOver(last?.createdAt ?? null, now);
}

/** When a customer handed off at `now` is reassured; null when the business has no opening ahead. */
export function reassureDueAt(schedule: Schedule, now: Date): Date | null {
  if (!isClosedForCustomer(schedule, now)) return new Date(now.getTime() + REASSURE_AFTER_MS);
  const next = nextOpening(schedule, now);
  return next && new Date(next.getTime() + REASSURE_AFTER_OPENING_MS);
}
