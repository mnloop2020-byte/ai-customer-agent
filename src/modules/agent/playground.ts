import { z } from "zod";
import { composeReply, loadAgentContext, type ComposeResult } from "@/modules/agent/compose";
import { consumeDailyRun } from "@/modules/agent/limits";
import { defaultModelClient, type ModelClient } from "@/modules/agent/model";
import { fixedReply } from "@/modules/agent/replies";
import { messageBody } from "@/modules/messaging/body";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { env } from "@/shared/config/env";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { checkRateLimit } from "@/shared/security/rate-limit";

// "Try the agent": the owner or staff chat with the agent in the browser. Same context, prompt, model and
// guard as real conversations (compose.ts), but nothing is stored: no messages, runs, questions or flags.
// Works whether the agent is on or off; needs the OpenRouter key.

export type TryAgentResult = {
  outcome: ComposeResult["outcome"];
  /** What the customer would have seen: the model's text, or the fixed text for GUARD_BLOCKED/FAILED. */
  reply: string;
  /** Titles of the catalog items the reply used. */
  sources: string[];
  blockedNumber?: string;
};

const TRY_LIMIT = { limit: 30, windowSec: 3600 } as const;

const historySchema = z
  .array(z.object({ role: z.enum(["customer", "agent"]), body: messageBody }).strict())
  .min(1)
  .max(10)
  .refine((h) => h.at(-1)?.role === "customer"); // Zod runs this even when min(1) failed

export async function tryAgent(
  headers: Headers,
  history: Array<{ role: "customer" | "agent"; body: string }>,
  deps: { model?: ModelClient | null } = {},
): Promise<TryAgentResult> {
  const parsed = historySchema.safeParse(history);
  if (!parsed.success) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const model = deps.model === undefined ? defaultModelClient() : deps.model;
  if (!env.OPENROUTER_API_KEY || !model) throw new AppError("VALIDATION");

  if (!(await checkRateLimit(`agent:try:${ctx.userId}`, TRY_LIMIT)).allowed) throw new AppError("RATE_LIMITED");
  if (!(await consumeDailyRun(ctx.workspaceId))) throw new AppError("RATE_LIMITED");

  const context = await loadAgentContext(scopedDb(ctx), ctx.workspaceId);
  const result = await composeReply(context, parsed.data, model, new Date());
  logger.info({ workspaceId: ctx.workspaceId, userId: ctx.userId, outcome: result.outcome, latencyMs: result.latencyMs }, "agent try");

  const titles = new Map(context.items.map((i) => [i.id, i.title]));
  const locale = context.workspace.defaultLocale;
  const reply = result.reply ?? fixedReply(locale, result.outcome === "GUARD_BLOCKED" ? "guardBlocked" : "failed");
  return {
    outcome: result.outcome,
    reply,
    sources: result.sourceIds.map((id) => titles.get(id)).filter((t): t is string => Boolean(t)),
    ...(result.blockedNumber !== undefined ? { blockedNumber: result.blockedNumber } : {}),
  };
}
