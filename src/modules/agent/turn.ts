import { Prisma, type AgentOutcome, type NeedsHumanReason } from "@/generated/prisma/client";
import type { Tx } from "@/modules/crm/activity";
import { composeReply, loadAgentContext, type ComposeResult } from "@/modules/agent/compose";
import { consumeDailyRun } from "@/modules/agent/limits";
import { defaultModelClient, type ModelClient } from "@/modules/agent/model";
import { HISTORY_LIMIT, type PromptMessage } from "@/modules/agent/prompt";
import { fixedReply } from "@/modules/agent/replies";
import { loadAgentSettingsInTx } from "@/modules/agent/settings";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { scheduleDrain } from "@/modules/whatsapp/outbox";
import { isWindowOpen } from "@/modules/whatsapp/window";
import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";

// One agent turn: the agent's answer to one customer message (spec §5.2). Runs after the visitor's request
// has been answered (Next.js after()), so it never throws: failures are logged with ids only.
//
// Order of safety checks: one run per message (unique triggerMessageId) → skip checks → model → reply
// guard → under the conversation lock, check again that nothing changed while the model was thinking
// (newer customer message, staff reply, agent paused or turned off) → append the reply as an "AI" sender.
//
// WhatsApp (Part 3b): the reply is stored PENDING and sent by the outbox after the commit. A voice note or
// image without text is not sent to the model: the first gets a fixed "please write" reply, a second one in a
// row hands the conversation to the team (needsHuman NON_TEXT).

type Skip = "paused" | "not_configured" | "superseded" | "daily_limit" | "staff_replied" | "disabled" | "window_closed";

/** What the conversation flags become after each outcome (spec §5.2 table). */
const NEEDS_HUMAN: Record<Exclude<ComposeResult["outcome"], "ANSWERED">, NeedsHumanReason | null> = {
  UNKNOWN: "AGENT_UNKNOWN",
  HANDOFF: null, // the model's handoffReason, else CUSTOMER_REQUEST
  GUARD_BLOCKED: "AGENT_UNKNOWN",
  FAILED: "AGENT_ERROR",
};

const QUESTION_MAX = 300;
const cut = (text: string, max: number) => Array.from(text).slice(0, max).join("");

const SENDER_ROLE = { CONTACT: "customer", USER: "staff", AI: "agent" } as const;

async function recentHistory(tx: Tx, conversationId: string): Promise<PromptMessage[]> {
  const rows = await tx.message.findMany({
    where: { conversationId, senderType: { in: ["CONTACT", "USER", "AI"] } },
    orderBy: { seq: "desc" },
    take: HISTORY_LIMIT,
    select: { senderType: true, body: true, contentType: true, media: { select: { transcriptStatus: true, transcript: true } } },
  });
  return rows.reverse().map((m) => {
    const role = SENDER_ROLE[m.senderType as keyof typeof SENDER_ROLE];
    const spoken = transcriptOf(m);
    if (spoken) return { role, body: spoken, transcript: true as const }; // a voice note's words (Part 3d)
    return { role, body: m.body, ...(m.contentType !== "TEXT" ? { attachment: m.contentType } : {}) };
  });
}

type WithMedia = { contentType: string; body: string; media?: { transcriptStatus: string; transcript: string | null } | null };

/** A voice note's transcript when it has words (Part 3d); null otherwise. */
const transcriptOf = (m: WithMedia): string | null =>
  m.contentType === "AUDIO" && m.media?.transcriptStatus === "DONE" && m.media.transcript?.trim() ? m.media.transcript : null;

/** A voice note, image, sticker… with no caption and no transcript: there is nothing the model could read. */
const isWordless = (m: WithMedia) => m.contentType !== "TEXT" && m.body.trim() === "" && !transcriptOf(m);

/**
 * The fixed reply to a wordless message: "please write", or — when the agent already asked them to write
 * since their last message with words — a handoff to the team. Counting the agent's request (not just the
 * previous message) means two photos sent together, or a voice note that arrived while the agent was
 * paused, still get "please write" first (final review I-3).
 */
async function wordlessReply(tx: Tx, conversationId: string, seq: number): Promise<"askToWrite" | "nonTextHandoff"> {
  const lastWithWords = await tx.message.findFirst({
    where: {
      conversationId,
      senderType: "CONTACT",
      seq: { lt: seq },
      // A transcribed voice note has words too (Part 3d).
      OR: [{ contentType: "TEXT" }, { body: { not: "" } }, { contentType: "AUDIO", media: { transcriptStatus: "DONE", transcript: { not: "" } } }],
    },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  const asked = await tx.agentRun.count({
    where: { conversationId, outcome: "ASKED_TO_WRITE", triggerMessage: { seq: { gt: lastWithWords?.seq ?? 0, lt: seq } } },
  });
  return asked > 0 ? "nonTextHandoff" : "askToWrite";
}

/**
 * Answers the customer message `triggerMessageId` if the agent should. Returns the run's outcome, or null
 * when no run was recorded (agent off, unknown message, a run for this message already exists, or an
 * unexpected error). `deps.model` defaults to the configured OpenRouter client (null when not configured).
 */
export async function runAgentTurn(
  input: { workspaceId: string; triggerMessageId: string },
  deps: { model?: ModelClient | null; now?: () => Date } = {},
): Promise<AgentOutcome | null> {
  const { workspaceId, triggerMessageId } = input;
  const db = scopedDb({ workspaceId });
  let runId: string | null = null;
  let conversationId: string | null = null;

  const finish = async (tx: Tx, outcome: AgentOutcome, data: Prisma.AgentRunUpdateManyMutationInput = {}) => {
    await tx.agentRun.updateMany({ where: { id: runId as string }, data: { outcome, ...data } });
    return outcome;
  };

  try {
    const settings = await loadAgentSettingsInTx(db);
    if (!settings.enabled) return null; // plan decision: no run rows for workspaces with the agent off

    const trigger = await db.message.findFirst({
      where: { id: triggerMessageId, direction: "INBOUND", senderType: "CONTACT" },
      select: { id: true, seq: true, body: true, contentType: true, conversationId: true, media: { select: { transcriptStatus: true, transcript: true } } },
    });
    if (!trigger) return null;
    conversationId = trigger.conversationId;

    try {
      const run = await db.agentRun.create({
        data: { workspaceId, conversationId: trigger.conversationId, triggerMessageId },
        select: { id: true },
      });
      runId = run.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null; // already handled
      throw error;
    }

    const started = Date.now();
    const skip = async (reason: Skip) => {
      const outcome = await finish(db, "SKIPPED", { skipReason: reason, latencyMs: Date.now() - started });
      logger.info({ workspaceId, conversationId, runId, outcome, skipReason: reason }, "agent turn");
      return outcome;
    };

    const conversation = await db.conversation.findFirstOrThrow({
      where: { id: trigger.conversationId },
      select: { agentPaused: true, needsHuman: true, channel: true, lastInboundAt: true },
    });
    if (conversation.agentPaused || conversation.needsHuman) return await skip("paused");
    const whatsapp = conversation.channel === "WHATSAPP";
    // A reply could not be delivered (e.g. Meta sent the message a day late): no model call; the alert
    // that follows every turn tells the team, since the message still awaits a reply.
    if (whatsapp && !isWindowOpen(conversation.lastInboundAt, (deps.now ?? (() => new Date()))())) return await skip("window_closed");
    const wordless = isWordless(trigger);
    const model = deps.model === undefined ? defaultModelClient() : deps.model;
    if (!model) return await skip("not_configured");
    const newer = await db.message.count({
      where: { conversationId: trigger.conversationId, direction: "INBOUND", seq: { gt: trigger.seq } },
    });
    if (newer > 0) return await skip("superseded"); // the newer message's run answers everything
    // A fixed reply costs no model call, so it does not use up the daily quota.
    if (!wordless && !(await consumeDailyRun(workspaceId))) return await skip("daily_limit");

    const [context, history] = await Promise.all([
      loadAgentContext(db, workspaceId),
      wordless ? Promise.resolve([]) : recentHistory(db, trigger.conversationId),
    ]);
    const result: ComposeResult | null = wordless
      ? null
      : await composeReply(context, history, model, (deps.now ?? (() => new Date()))());

    const { outcome, skipReason } = await db.$transaction(async (tx) => {
      // Lock the conversation, then re-check what may have changed while the model was thinking.
      const [locked] = await tx.$queryRaw<Array<{ agentPaused: boolean; needsHuman: boolean }>>`
        SELECT "agentPaused", "needsHuman" FROM "conversation"
        WHERE "id" = ${trigger.conversationId} AND "workspaceId" = ${workspaceId}
        FOR UPDATE`;
      const later = await tx.message.findMany({
        where: { conversationId: trigger.conversationId, seq: { gt: trigger.seq } },
        select: { direction: true, senderType: true },
      });
      const reason: Skip | null = !(await loadAgentSettingsInTx(tx)).enabled
        ? "disabled"
        : later.some((m) => m.senderType === "USER")
          ? "staff_replied"
          : later.some((m) => m.direction === "INBOUND")
            ? "superseded"
            : !locked || locked.agentPaused || locked.needsHuman
              ? "paused"
              : null;
      const usage = result
        ? { model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, latencyMs: Date.now() - started }
        : { latencyMs: Date.now() - started };
      if (reason) return { outcome: await finish(tx, "SKIPPED", { skipReason: reason, ...usage }), skipReason: reason };

      const locale = context.workspace.defaultLocale;
      const append = (body: string) =>
        appendMessageInTx(tx, trigger.conversationId, {
          direction: "OUTBOUND",
          senderType: "AI",
          body,
          status: whatsapp ? "PENDING" : "SENT", // WhatsApp: the outbox sends it after the commit
        });

      if (!result) {
        const key = await wordlessReply(tx, trigger.conversationId, trigger.seq);
        const message = await append(fixedReply(locale, key));
        if (key === "askToWrite") {
          return { outcome: await finish(tx, "ASKED_TO_WRITE", { replyMessageId: message.id, ...usage }), skipReason: null };
        }
        await tx.conversation.updateMany({
          where: { id: trigger.conversationId },
          data: { needsHuman: true, needsHumanReason: "NON_TEXT", agentPaused: true },
        });
        return { outcome: await finish(tx, "HANDOFF", { replyMessageId: message.id, ...usage }), skipReason: null };
      }

      const body =
        result.reply ?? fixedReply(locale, result.outcome === "GUARD_BLOCKED" ? "guardBlocked" : "failed");
      const message = await append(body);

      if (result.outcome !== "ANSWERED") {
        const needsHumanReason = NEEDS_HUMAN[result.outcome] ?? result.handoffReason ?? "CUSTOMER_REQUEST";
        await tx.conversation.updateMany({
          where: { id: trigger.conversationId },
          data: { needsHuman: true, needsHumanReason, agentPaused: true },
        });
      }
      if (result.outcome === "UNKNOWN" || result.outcome === "GUARD_BLOCKED") {
        const question = (result.outcome === "UNKNOWN" && result.question) || cut(transcriptOf(trigger) ?? trigger.body, QUESTION_MAX);
        await tx.unansweredQuestion.create({
          data: { workspaceId, conversationId: trigger.conversationId, messageId: trigger.id, question: cut(question, QUESTION_MAX) },
        });
      }
      return {
        outcome: await finish(tx, result.outcome, { replyMessageId: message.id, sourceIds: result.sourceIds, ...usage }),
        skipReason: null,
      };
    });

    logger.info({ workspaceId, conversationId, runId, outcome, skipReason, latencyMs: result?.latencyMs ?? null }, "agent turn");
    if (whatsapp && !skipReason) scheduleDrain(workspaceId, trigger.conversationId);
    return outcome;
  } catch (error) {
    // The run (if created) keeps outcome null; the customer's message stays "awaiting reply" for staff.
    logger.error({ workspaceId, conversationId, runId, error: error instanceof Error ? error.name : "unknown" }, "agent turn failed");
    return null;
  }
}
