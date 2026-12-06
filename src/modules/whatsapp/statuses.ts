import type { WhatsAppScope } from "./numbers";
import type { StatusEvent } from "./payload";

/**
 * Moves an outbound message's delivery status from a status webhook. Stub until Task 3 (sending) lands;
 * the signature is final so the webhook already routes status events here.
 */
export async function applyStatus(scope: WhatsAppScope, e: StatusEvent): Promise<void> {
  void scope;
  void e;
}
