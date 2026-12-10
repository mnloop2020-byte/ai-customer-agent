"use server";

// Thin bridges from the agent screens to the agent module. Each returns an ActionResult the screen
// translates. Roles are checked inside the module (only the owner turns the agent on or off).

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { addClosure, deleteClosure, listClosures, type ClosureView } from "@/modules/agent/closures";
import type { OpeningHours } from "@/modules/agent/hours";
import {
  archiveKnowledgeItem,
  createKnowledgeItem,
  updateKnowledgeItem,
  type KnowledgeItemInput,
  type KnowledgeItemView,
} from "@/modules/agent/knowledge";
import { tryAgent, type TryAgentResult } from "@/modules/agent/playground";
import { saveAgentProfile, setAgentEnabled } from "@/modules/agent/settings";
import { answerUnanswered, dismissUnanswered } from "@/modules/agent/unanswered";
import { resumeAgent } from "@/modules/messaging/staff";
import { run, runAction, type ActionResult, type ActionValueResult } from "@/shared/errors/action-result";

// Paths whose server-rendered data changes (the agent settings page, the knowledge and unanswered pages,
// and the customers list/panel with its "needs human" flags). The layout pages are added in Tasks 7–9.
const refreshSettings = () => revalidatePath("/settings", "layout");
const refreshKnowledge = () => revalidatePath("/knowledge", "layout");
const refreshCustomers = () => revalidatePath("/customers", "layout");

export async function saveAgentProfileAction(input: {
  businessDescription: string;
  openingHours: OpeningHours;
  alwaysOpen: boolean;
}): Promise<ActionResult> {
  const result = await run(async () => saveAgentProfile(await headers(), input));
  if (result.ok) refreshSettings();
  return result;
}

/** Owner and staff: the workspace's holidays (Part 4c). */
export async function listClosuresAction(): Promise<ActionValueResult<ClosureView[]>> {
  return runAction(async () => listClosures(await headers()));
}

/** Owner and staff. Invalid → VALIDATION; over 50 → CONFLICT. */
export async function addClosureAction(input: {
  name: string;
  startDate: string;
  endDate: string;
  note?: string;
}): Promise<ActionValueResult<ClosureView>> {
  const result = await runAction(async () => addClosure(await headers(), input));
  if (result.ok) refreshSettings();
  return result;
}

/** Owner and staff. Unknown or another workspace's → NOT_FOUND. */
export async function deleteClosureAction(id: string): Promise<ActionResult> {
  const result = await run(async () => deleteClosure(await headers(), id));
  if (result.ok) refreshSettings();
  return result;
}

/** Owner only (staff → FORBIDDEN). */
export async function setAgentEnabledAction(enabled: boolean): Promise<ActionResult> {
  const result = await run(async () => setAgentEnabled(await headers(), enabled));
  if (result.ok) refreshSettings();
  return result;
}

export async function createKnowledgeItemAction(input: KnowledgeItemInput): Promise<ActionValueResult<KnowledgeItemView>> {
  const result = await runAction(async () => createKnowledgeItem(await headers(), input));
  if (result.ok) refreshKnowledge();
  return result;
}

export async function updateKnowledgeItemAction(id: string, input: KnowledgeItemInput): Promise<ActionValueResult<KnowledgeItemView>> {
  const result = await runAction(async () => updateKnowledgeItem(await headers(), id, input));
  if (result.ok) refreshKnowledge();
  return result;
}

export async function archiveKnowledgeItemAction(id: string): Promise<ActionResult> {
  const result = await run(async () => archiveKnowledgeItem(await headers(), id));
  if (result.ok) refreshKnowledge();
  return result;
}

export async function answerUnansweredAction(
  id: string,
  input: { title: string; body: string },
): Promise<ActionValueResult<KnowledgeItemView>> {
  const result = await runAction(async () => answerUnanswered(await headers(), id, input));
  if (result.ok) refreshKnowledge();
  return result;
}

export async function dismissUnansweredAction(id: string): Promise<ActionResult> {
  const result = await run(async () => dismissUnanswered(await headers(), id));
  if (result.ok) refreshKnowledge();
  return result;
}

export async function resumeAgentAction(conversationId: string): Promise<ActionResult> {
  const result = await run(async () => resumeAgent(await headers(), conversationId));
  if (result.ok) refreshCustomers();
  return result;
}

/** Nothing is stored, so nothing to revalidate. */
export async function tryAgentAction(
  history: Array<{ role: "customer" | "agent"; body: string }>,
): Promise<ActionValueResult<TryAgentResult>> {
  return runAction(async () => tryAgent(await headers(), history));
}
