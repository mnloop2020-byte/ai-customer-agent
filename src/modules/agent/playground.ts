import { z } from "zod";
import { closedKindOf, closedText, customerLocale } from "@/modules/agent/closed";
import { composeReply, loadAgentContext, type ComposeResult } from "@/modules/agent/compose";
import { isClosedForCustomer } from "@/modules/agent/hours";
import { consumeDailyRun } from "@/modules/agent/limits";
import { defaultModelClient, type ModelClient } from "@/modules/agent/model";
import { closedCopy, fixedReply } from "@/modules/agent/replies";
import { messageBody } from "@/modules/messaging/body";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { env } from "@/shared/config/env";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { checkRateLimit } from "@/shared/security/rate-limit";

// "Try the agent": the owner or staff chat with the agent in the browser. Same context, prompt, model and
// guard as real conversations (compose.ts), but nothing is stored: no messages, runs, questions or flags.
// Works whether the agent is on or off; needs the OpenRouter key. Out of hours it shows the closed text a
// customer would receive now (Part 4c), as a Web Chat customer with no earlier notice.

export type TryAgentResult = {
  outcome: ComposeResult["outcome"];
  /** What the customer would have seen: the model's text, or the fixed text for GUARD_BLOCKED/FAILED. */
  reply: string;
  /** Titles of the catalog items the reply used. */
  sources: string[];
  blockedNumber?: string;
  /** Closed for customers right now: the screen says the reply is what a customer would get now. */
  closedNow: boolean;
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
  deps: { model?: ModelClient | null; now?: () => Date } = {},
): Promise<TryAgentResult> {
  const parsed = historySchema.safeParse(history);
  if (!parsed.success) throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers);
  const model = deps.model === undefined ? defaultModelClient() : deps.model;
  if (!env.OPENROUTER_API_KEY || !model) throw new AppError("VALIDATION");

  if (!(await checkRateLimit(`agent:try:${ctx.userId}`, TRY_LIMIT)).allowed) throw new AppError("RATE_LIMITED");
  if (!(await consumeDailyRun(ctx.workspaceId))) throw new AppError("RATE_LIMITED");

  const now = (deps.now ?? (() => new Date()))();
  const context = await loadAgentContext(scopedDb(ctx), ctx.workspaceId);
  const result = await composeReply(context, parsed.data, model, now);
  logger.info({ workspaceId: ctx.workspaceId, userId: ctx.userId, outcome: result.outcome, latencyMs: result.latencyMs }, "agent try");

  const titles = new Map(context.items.map((i) => [i.id, i.title]));
  const locale = customerLocale(parsed.data.at(-1)?.body ?? "", context.workspace.defaultLocale);
  const closedNow = isClosedForCustomer(context.schedule, now);
  let reply: string;
  if (result.outcome === "ANSWERED") reply = result.reply as string;
  else if (closedNow) {
    reply = closedText({
      kind: closedKindOf(result.outcome, result.handoffReason),
      schedule: context.schedule,
      now,
      locale,
      clinic: context.workspace.template === "CLINIC",
      windowEndsAt: null,
      noticeActive: false,
    })!.text;
  } else {
    const text = result.reply ?? fixedReply(locale, result.outcome === "GUARD_BLOCKED" ? "guardBlocked" : "failed");
    reply = result.outcome === "HANDOFF" && result.handoffReason === "MEDICAL" ? `${text}\n\n${closedCopy(locale).emergency}` : text;
  }
  return {
    outcome: result.outcome,
    reply,
    sources: result.sourceIds.map((id) => titles.get(id)).filter((t): t is string => Boolean(t)),
    ...(result.blockedNumber !== undefined ? { blockedNumber: result.blockedNumber } : {}),
    closedNow,
  };
}
