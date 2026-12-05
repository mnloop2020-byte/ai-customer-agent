"use server";

// Thin bridges from the inbox and settings screens to the inbox module. Each returns an ActionResult the
// screen translates.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createQuickReply, deleteQuickReply, updateQuickReply, type QuickReplyView } from "@/modules/inbox/quick-replies";
import { markConversationRead } from "@/modules/inbox/read-state";
import { run, runAction, type ActionResult, type ActionValueResult } from "@/shared/errors/action-result";

const refreshQuickReplies = () => {
  revalidatePath("/settings", "layout");
  revalidatePath("/inbox", "layout");
};

/** Called by a visible conversation pane with the highest seq it showed. Nothing to revalidate: screens poll. */
export async function markConversationReadAction(
  conversationId: string,
  seq: number,
  attended: boolean,
): Promise<ActionValueResult<{ unreadCount: number }>> {
  return runAction(async () => markConversationRead(await headers(), conversationId, seq, { attended: attended === true }));
}

export async function createQuickReplyAction(input: { title: string; body: string }): Promise<ActionValueResult<QuickReplyView>> {
  const result = await runAction(async () => createQuickReply(await headers(), input));
  if (result.ok) refreshQuickReplies();
  return result;
}

export async function updateQuickReplyAction(id: string, input: { title: string; body: string }): Promise<ActionValueResult<QuickReplyView>> {
  const result = await runAction(async () => updateQuickReply(await headers(), id, input));
  if (result.ok) refreshQuickReplies();
  return result;
}

export async function deleteQuickReplyAction(id: string): Promise<ActionResult> {
  const result = await run(async () => deleteQuickReply(await headers(), id));
  if (result.ok) refreshQuickReplies();
  return result;
}
