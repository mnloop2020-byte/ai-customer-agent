"use server";

// Thin bridges from the staff screens to the messaging module. Each returns an ActionResult the screen
// translates. The sender is always the signed-in user (staff.ts reads it from the session).

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { MessageView } from "@/modules/messaging/conversations";
import { sendStaffMessage } from "@/modules/messaging/staff";
import { setWebChatEnabled } from "@/modules/messaging/web-chat-settings";
import { retryFailedMessage } from "@/modules/whatsapp/outbox";
import { run, runAction, type ActionResult, type ActionValueResult } from "@/shared/errors/action-result";

/** A staff reply. Returns the stored message so the screen can show it without waiting for the next poll. */
export async function sendStaffMessageAction(
  conversationId: string,
  input: { clientMessageId: string; body: string },
): Promise<ActionValueResult<MessageView>> {
  const result = await runAction(async () => sendStaffMessage(await headers(), conversationId, input));
  // The list's "awaiting reply" flag and the customer page change after a reply.
  if (result.ok) revalidatePath("/customers", "layout");
  return result;
}

/**
 * Staff resend one of their WhatsApp messages that failed (the "retry" button). The screen sees the new
 * status through its usual poll.
 */
export async function retryFailedMessageAction(messageId: string): Promise<ActionResult> {
  return run(async () => retryFailedMessage(await headers(), messageId));
}

/** Owner only: turns the public chat page on or off. */
export async function setWebChatEnabledAction(enabled: boolean): Promise<ActionResult> {
  const result = await run(async () => setWebChatEnabled(await headers(), enabled));
  if (result.ok) revalidatePath("/settings", "layout");
  return result;
}
