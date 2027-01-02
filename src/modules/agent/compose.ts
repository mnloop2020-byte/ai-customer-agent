import type { Tx } from "@/modules/crm/activity";
import { agentReplyJsonSchema, parseExtras, type AgentExtras } from "@/modules/agent/extras";
import { allowedNumbers, checkReply, priceNumbers, transcriptOnlyNumbers } from "@/modules/agent/guard";
import { loadActiveItemsInTx } from "@/modules/agent/knowledge";
import type { ModelClient } from "@/modules/agent/model";
import { promisesToCheck } from "@/modules/agent/promise";
import { buildPrompt, HISTORY_LIMIT, type PromptInput, type PromptMessage } from "@/modules/agent/prompt";
import { closuresUntil } from "@/modules/agent/hours";
import { loadAgentSettingsInTx, loadScheduleInTx } from "@/modules/agent/settings";
import { isLocale } from "@/shared/i18n/config";

// prompt → model → guard, without writing anything. Shared by the live turn (turn.ts) and the playground,
// so what the owner tries is exactly what customers get.

export type AgentContext = Omit<PromptInput, "history" | "now">;

export type ComposeResult = {
  outcome: "ANSWERED" | "UNKNOWN" | "HANDOFF" | "GUARD_BLOCKED" | "FAILED";
  /** The model's text; null for GUARD_BLOCKED/FAILED (the customer gets a fixed text instead). */
  reply: string | null;
  sourceIds: string[];
  question?: string;
  handoffReason?: "CUSTOMER_REQUEST" | "MEDICAL" | "COMPLAINT";
  /** The checked extra fields (appointment, facts, summary); GUARD_BLOCKED keeps only facts; FAILED has {}. */
  extras: AgentExtras;
  /** Names of malformed extra fields that were left out (for the log; never values). */
  droppedExtras: string[];
  blockedNumber?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs: number;
};

/** Everything the prompt needs about the workspace: name, type, time zone, language, profile, active items. */
export async function loadAgentContext(tx: Tx, workspaceId: string): Promise<AgentContext> {
  const [org, settings, items, schedule] = await Promise.all([
    tx.organization.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { name: true, template: true, timezone: true, defaultLocale: true },
    }),
    loadAgentSettingsInTx(tx),
    loadActiveItemsInTx(tx),
    loadScheduleInTx(tx, workspaceId),
  ]);
  return {
    workspace: {
      name: org.name,
      template: org.template,
      timeZone: org.timezone,
      defaultLocale: isLocale(org.defaultLocale) ? org.defaultLocale : "ar",
    },
    businessDescription: settings.businessDescription,
    openingHours: settings.openingHours,
    items,
    schedule,
  };
}

const NO_EXTRAS = (): Pick<ComposeResult, "extras" | "droppedExtras"> => ({ extras: {}, droppedExtras: [] });

/** Asks the model and checks its reply. Any model error becomes FAILED; nothing is thrown or stored. */
export async function composeReply(
  context: AgentContext,
  history: PromptMessage[],
  model: ModelClient,
  now: Date,
): Promise<ComposeResult> {
  const started = Date.now();
  const sent = history.slice(-HISTORY_LIMIT);
  const elapsed = () => Date.now() - started;

  let generated;
  try {
    generated = await model.generate(buildPrompt({ ...context, history: sent, now }), agentReplyJsonSchema(context.workspace.template));
  } catch {
    return { outcome: "FAILED", reply: null, sourceIds: [], ...NO_EXTRAS(), latencyMs: elapsed() };
  }
  const usage = { model: generated.model, inputTokens: generated.inputTokens, outputTokens: generated.outputTokens };

  const typed = allowedNumbers({
    items: context.items,
    businessDescription: context.businessDescription,
    openingHours: context.openingHours,
    closures: closuresUntil(context.schedule, now, null), // the ones the prompt shows
    timeZone: context.workspace.timeZone,
    now,
    customerTexts: sent.filter((m) => m.role === "customer" && !m.transcript).map((m) => m.body),
    staffTexts: sent.filter((m) => m.role === "staff").map((m) => m.body),
  });
  // Numbers only heard in a voice note: allowed, but only asked back as a question (guard.ts).
  const transcriptOnly = transcriptOnlyNumbers(sent.filter((m) => m.transcript).map((m) => m.body), typed);
  const allowed = new Set([...typed, ...transcriptOnly]);
  const prices = priceNumbers({
    items: context.items,
    businessDescription: context.businessDescription,
    staffTexts: sent.filter((m) => m.role === "staff").map((m) => m.body),
  });
  const checked = checkReply(generated.json, { allowed, prices, activeIds: new Set(context.items.map((i) => i.id)), transcriptOnly });

  if (!checked.ok && checked.outcome === "FAILED") return { outcome: "FAILED", reply: null, sourceIds: [], ...NO_EXTRAS(), ...usage, latencyMs: elapsed() };
  if (!checked.ok) {
    // Facts are checked against the customer's own messages before they are stored (checkedFacts), not against the
    // reply text, so a blocked reply keeps them — and only them (owner acceptance A-5: a budget repeated as a price).
    const { extras, dropped } = parseExtras(generated.json, context.workspace.template);
    return {
      outcome: "GUARD_BLOCKED",
      reply: null,
      sourceIds: [],
      extras: extras.facts ? { facts: extras.facts } : {},
      droppedExtras: dropped.filter((key) => key.startsWith("facts.")),
      blockedNumber: checked.blockedNumber,
      ...usage,
      latencyMs: elapsed(),
    };
  }
  const { reply, sourceIds, question, handoffReason } = checked.reply;
  // Extras are checked only once the core reply passed; a bad extra field is dropped, never fails the turn.
  const { extras, dropped } = parseExtras(generated.json, context.workspace.template);
  // A promised check must reach the team. Not when they already know (turn.ts would hold an UNKNOWN reply back), nor
  // during an appointment's read-back or yes, which have their own steps.
  const unannounced =
    checked.reply.outcome === "ANSWERED" && !context.teamNotified && !extras.appointmentDraft && !extras.appointmentConfirmed && promisesToCheck(reply);
  const outcome = unannounced ? "UNKNOWN" : checked.reply.outcome;
  return { outcome, reply, sourceIds, question, handoffReason, extras, droppedExtras: dropped, ...usage, latencyMs: elapsed() };
}
