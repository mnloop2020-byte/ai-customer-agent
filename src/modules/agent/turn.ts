import { Prisma, type AgentOutcome, type NeedsHumanReason } from "@/generated/prisma/client";
import type { Tx } from "@/modules/crm/activity";
import { agentIsSilentInTx, isHigher, reassureDueAt, stopsAgent } from "@/modules/agent/after-handoff";
import { appointmentLine, closedKindOf, closedText, customerLocale, type ClosedKind } from "@/modules/agent/closed";
import { composeReply, loadAgentContext, type ComposeResult } from "@/modules/agent/compose";
import { loadCustomerContext } from "@/modules/agent/customer";
import { isClosedForCustomer } from "@/modules/agent/hours";
import { consumeDailyRun } from "@/modules/agent/limits";
import { defaultModelClient, type ModelClient } from "@/modules/agent/model";
import { HISTORY_LIMIT, type PromptMessage } from "@/modules/agent/prompt";
import { checkedDraft, decideAppointmentInTx, parseDraft, parsePhoneAsks, parseRecorded, recordFactsInTx, type AppointmentDecision } from "@/modules/agent/record";
import { appointmentCopy, closedCopy, fixedReply, summaryText } from "@/modules/agent/replies";
import { loadAgentSettingsInTx, loadScheduleInTx } from "@/modules/agent/settings";
import { TEMPLATES } from "@/modules/crm/templates";
import { appendMessageInTx } from "@/modules/messaging/conversations";
import { isWatched } from "@/modules/notifications/watch";
import { scheduleDrain } from "@/modules/whatsapp/outbox";
import { isWindowOpen, windowOpenUntil } from "@/modules/whatsapp/window";
import { scopedDb } from "@/shared/db/scoped";
import { isLocale } from "@/shared/i18n/config";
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
//
// After a hand-off (agent/after-handoff.ts) the conversation is flagged for the team, and the agent keeps answering
// what it knows; only a medical or complaint hand-off pauses it. In a flagged conversation a further message it
// cannot answer gets no second promise: nothing is sent and the message stays "awaiting reply", unless the new
// reason is more serious than the flag.
//
// Out of hours (Part 4c): while the business is closed for the customer (agent/hours.ts), a reply that is not
// ANSWERED is replaced by a fixed text that names the next opening (agent/closed.ts). A repeated request for a
// person is silent once this closed stretch had its notice; a repeated unknown question gets a short text.
// Fixed texts follow the language of the customer's message.
//
// A staff reply pauses the agent; that pause ends 24 hours after the last staff message (agent/after-handoff.ts),
// checked when the customer writes again.
//
// When the agent will not answer at night (paused conversation, daily limit), the customer still gets one
// code-written acknowledgement per closed stretch with the next opening ("closedAck", no model call), unless
// someone is watching the conversation or staff already wrote tonight (closedNoticeUntil).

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
  const now = (deps.now ?? (() => new Date()))(); // one instant for the prompt, the hours and the window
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
    let whatsapp = false;
    const skip = async (reason: Skip) => {
      const outcome = await finish(db, "SKIPPED", { skipReason: reason, latencyMs: Date.now() - started });
      logger.info({ workspaceId, conversationId, runId, outcome, skipReason: reason }, "agent turn");
      return outcome;
    };

    /**
     * The night's acknowledgement instead of a silent skip (spec §5.4). Null when it must not be sent: someone
     * is watching, a newer customer or staff message exists, the agent was turned off, the business is open
     * again, or this closed stretch already had its notice.
     */
    const closedAck = async (): Promise<AgentOutcome | null> => {
      if (await isWatched(workspaceId, trigger.conversationId)) return null;
      const sent = await db.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<Array<{ closedNoticeUntil: Date | null; lastInboundAt: Date | null }>>`
          SELECT "closedNoticeUntil", "lastInboundAt" FROM "conversation"
          WHERE "id" = ${trigger.conversationId} AND "workspaceId" = ${workspaceId}
          FOR UPDATE`;
        if (!locked) return null;
        const later = await tx.message.count({
          where: { conversationId: trigger.conversationId, seq: { gt: trigger.seq }, OR: [{ direction: "INBOUND" }, { senderType: "USER" }] },
        });
        if (later > 0 || !(await loadAgentSettingsInTx(tx)).enabled) return null;
        const schedule = await loadScheduleInTx(tx, workspaceId, now);
        if (!isClosedForCustomer(schedule, now)) return null;
        const org = await tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { template: true, defaultLocale: true } });
        const notice = closedText({
          kind: "ack",
          schedule,
          now,
          locale: customerLocale(transcriptOf(trigger) ?? trigger.body, isLocale(org.defaultLocale) ? org.defaultLocale : "ar"),
          clinic: org.template === "CLINIC",
          windowEndsAt: whatsapp ? windowOpenUntil(locked.lastInboundAt) : null,
          noticeActive: locked.closedNoticeUntil !== null && locked.closedNoticeUntil > now,
        });
        if (!notice) return null;
        const message = await appendMessageInTx(tx, trigger.conversationId, {
          direction: "OUTBOUND",
          senderType: "AI",
          body: notice.text,
          status: whatsapp ? "PENDING" : "SENT",
        });
        // Appending marked the conversation answered, but the customer still waits for a person: keep it in
        // "needs you" and let considerAlert alert (plan Review Focus 1).
        await tx.conversation.updateMany({
          where: { id: trigger.conversationId },
          data: { closedNoticeUntil: notice.noticeUntil, awaitingReply: true },
        });
        await finish(tx, "CLOSED_ACK", { replyMessageId: message.id, latencyMs: Date.now() - started });
        return message.id;
      });
      if (!sent) return null;
      logger.info({ workspaceId, conversationId, runId, outcome: "CLOSED_ACK" }, "agent turn");
      if (whatsapp) scheduleDrain(workspaceId, trigger.conversationId);
      return "CLOSED_ACK";
    };

    const conversation = await db.conversation.findFirstOrThrow({
      where: { id: trigger.conversationId },
      select: { agentPaused: true, needsHuman: true, channel: true, lastInboundAt: true, contactId: true },
    });
    const closedNow = isClosedForCustomer(await loadScheduleInTx(db, workspaceId, now), now);
    whatsapp = conversation.channel === "WHATSAPP";
    // A reply could not be delivered (e.g. Meta sent the message a day late): no model call; the alert
    // that follows every turn tells the team, since the message still awaits a reply.
    const windowOpen = !whatsapp || isWindowOpen(conversation.lastInboundAt, now);
    const model = deps.model === undefined ? defaultModelClient() : deps.model;
    /** At night, a skip for "paused" or "daily_limit" may become the acknowledgement (never when not configured). */
    const ackOrSkip = async (reason: "paused" | "daily_limit") =>
      (closedNow && model && windowOpen ? await closedAck() : null) ?? (await skip(reason));

    // Re-checked under the lock below.
    if (await agentIsSilentInTx(db, trigger.conversationId, conversation, now)) return await ackOrSkip("paused");
    if (!windowOpen) return await skip("window_closed");
    const wordless = isWordless(trigger);
    if (!model) return await skip("not_configured");
    const newer = await db.message.count({
      where: { conversationId: trigger.conversationId, direction: "INBOUND", seq: { gt: trigger.seq } },
    });
    if (newer > 0) return await skip("superseded"); // the newer message's run answers everything
    // A fixed reply costs no model call, so it does not use up the daily quota.
    if (!wordless && !(await consumeDailyRun(workspaceId))) return await ackOrSkip("daily_limit");

    const [context, history] = await Promise.all([
      loadAgentContext(db, workspaceId),
      wordless ? Promise.resolve([]) : recentHistory(db, trigger.conversationId),
    ]);
    // What the agent already knows about this customer, so it does not ask again (needs the template first).
    if (!wordless) {
      context.customer = await loadCustomerContext(db, {
        contactId: conversation.contactId,
        template: context.workspace.template,
        timeZone: context.workspace.timeZone,
        now,
      });
      if (conversation.needsHuman) context.teamNotified = true;
    }
    const result: ComposeResult | null = wordless
      ? null
      : await composeReply(context, history, model, now);

    const { outcome, skipReason } = await db.$transaction(async (tx) => {
      // Lock the conversation, then re-check what may have changed while the model was thinking.
      const [locked] = await tx.$queryRaw<
        Array<{
          agentPaused: boolean;
          needsHuman: boolean;
          needsHumanReason: NeedsHumanReason | null;
          closedNoticeUntil: Date | null;
          lastInboundAt: Date | null;
          appointmentDraft: unknown;
        }>
      >`
        SELECT "agentPaused", "needsHuman", "needsHumanReason", "closedNoticeUntil", "lastInboundAt", "appointmentDraft" FROM "conversation"
        WHERE "id" = ${trigger.conversationId} AND "workspaceId" = ${workspaceId}
        FOR UPDATE`;
      // Closed or open is decided here, under the lock, with the same instant as the prompt (spec §5.4).
      const schedule = await loadScheduleInTx(tx, workspaceId, now);
      const closed = isClosedForCustomer(schedule, now);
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
            : !locked || (await agentIsSilentInTx(tx, trigger.conversationId, locked, now))
              ? "paused"
              : null;
      const usage = result
        ? { model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, latencyMs: Date.now() - started }
        : { latencyMs: Date.now() - started };
      if (reason) return { outcome: await finish(tx, "SKIPPED", { skipReason: reason, ...usage }), skipReason: reason };
      // Paused but not silent: the staff pause is over, the agent is back in this conversation.
      if (locked.agentPaused) await tx.conversation.updateMany({ where: { id: trigger.conversationId }, data: { agentPaused: false } });

      const locale = customerLocale(transcriptOf(trigger) ?? trigger.body, context.workspace.defaultLocale);
      // WhatsApp: the reply must be possible before the window closes (5 minutes early, like every send).
      const windowEndsAt = whatsapp ? windowOpenUntil(locked.lastInboundAt) : null;
      const storedDraft = parseDraft(locked.appointmentDraft);
      /** Any turn that is not a read-back clears a stored draft (or recorded marker): the customer moved on (spec §9.1). */
      const setDraft = async (draft: object | null) => {
        if (!draft && locked.appointmentDraft == null) return;
        await tx.conversation.updateMany({
          where: { id: trigger.conversationId },
          data: { appointmentDraft: draft ? (draft as Prisma.InputJsonValue) : Prisma.DbNull },
        });
      };
      const closedReply = (kind: ClosedKind) =>
        closedText({
          kind,
          schedule,
          now,
          locale,
          clinic: context.workspace.template === "CLINIC",
          windowEndsAt,
          noticeActive,
        })!; // never null: only "ack" can be
      /** The first flag, or a reason more serious than the one the conversation already has. */
      const raises = (reason: NeedsHumanReason) => !locked.needsHuman || isHigher(reason, locked.needsHumanReason);
      const noticeActive = locked.closedNoticeUntil !== null && locked.closedNoticeUntil > now;
      /** The customer was already told that the team will reply, and this adds nothing: send no second promise. */
      const alreadyPromised = (reason: NeedsHumanReason, kind: ClosedKind) =>
        !raises(reason) && (!closed || (kind === "handoff" && noticeActive));
      /**
       * Flags the conversation for staff; `noticeUntil` is set only for a closed text, `handoffSummary` only for
       * a model HANDOFF that wrote one. A lesser reason never replaces the one already there.
       */
      const flag = (needsHumanReason: NeedsHumanReason, noticeUntil: Date | null, handoffSummary?: string) =>
        tx.conversation.updateMany({
          where: { id: trigger.conversationId },
          data: {
            needsHuman: true,
            ...(raises(needsHumanReason)
              ? {
                  needsHumanReason,
                  reassureAt: reassureDueAt(schedule, now), // a customer still waiting then hears from us once (reassure.ts)
                  ...(closed ? { needsHumanWhileClosed: true } : {}),
                  ...(locked.needsHuman ? { alertPendingSince: null } : {}), // more serious: alert again, with this reason
                }
              : {}),
            ...(stopsAgent(needsHumanReason) ? { agentPaused: true } : {}),
            ...(noticeUntil ? { closedNoticeUntil: noticeUntil } : {}),
            ...(handoffSummary ? { handoffSummary } : {}),
          },
        });
      const append = (body: string) =>
        appendMessageInTx(tx, trigger.conversationId, {
          direction: "OUTBOUND",
          senderType: "AI",
          body,
          status: whatsapp ? "PENDING" : "SENT", // WhatsApp: the outbox sends it after the commit
        });

      if (!result) {
        await setDraft(null);
        const key = await wordlessReply(tx, trigger.conversationId, trigger.seq);
        if (key === "askToWrite") {
          const message = await append(fixedReply(locale, key));
          return { outcome: await finish(tx, "ASKED_TO_WRITE", { replyMessageId: message.id, ...usage }), skipReason: null };
        }
        if (alreadyPromised("NON_TEXT", "handoff")) return { outcome: await finish(tx, "HANDOFF", usage), skipReason: null };
        const notice = closed ? closedReply("handoff") : null;
        const message = await append(notice ? notice.text : fixedReply(locale, key));
        await flag("NON_TEXT", notice?.noticeUntil ?? null);
        return { outcome: await finish(tx, "HANDOFF", { replyMessageId: message.id, ...usage }), skipReason: null };
      }

      // Clinic appointments (spec §9): a "yes" records the request read back on the previous turn, checked by code.
      const clinic = TEMPLATES[context.workspace.template].appointments;
      const confirmed = clinic && result.extras.appointmentConfirmed === true;
      const line = confirmed ? appointmentLine({ schedule, now, locale, windowEndsAt }) : null;
      const decision: AppointmentDecision = confirmed
        ? await decideAppointmentInTx(tx, {
            workspaceId,
            contactId: conversation.contactId,
            conversationId: trigger.conversationId,
            triggerSeq: trigger.seq,
            draft: storedDraft,
            recordedMessageId: parseRecorded(locked.appointmentDraft),
            sameReplyDraft: result.extras.appointmentDraft ?? null,
            confirmed,
            windowExpired: line!.windowExpired,
          })
        : { kind: "none" };
      // A read-back is checked before it is sent: a Web Chat customer's phone the code cannot use (not one they typed, or
      // not a valid number) is asked again by a fixed text, once; a second one in a row ends in the "couldn't record"
      // handoff (owner acceptance A-3). The model cannot tell a valid number, so the code decides.
      const readBack = clinic && !confirmed && result.outcome === "ANSWERED" ? result.extras.appointmentDraft : undefined;
      const needsPhone = context.customer?.needsPhone ?? false;
      const country = readBack && needsPhone
        ? (await tx.organization.findUniqueOrThrow({ where: { id: workspaceId }, select: { country: true } })).country
        : "";
      const checked = readBack
        ? checkedDraft({
            draft: readBack,
            messageId: "",
            needsPhone,
            typedTexts: history.filter((m) => m.role === "customer" && !m.transcript).map((m) => m.body),
            country,
          })
        : null;
      const phoneUnusable = readBack !== undefined && checked === null;
      const askPhone = phoneUnusable && parsePhoneAsks(locked.appointmentDraft) === 0;
      const phoneGaveUp = phoneUnusable && !askPhone;

      const codeSummary =
        decision.kind === "not_recorded"
          ? summaryText(context.workspace.defaultLocale, decision.summary)
          : phoneGaveUp
            ? summaryText(context.workspace.defaultLocale, "notRecorded")
            : undefined;
      // Nothing was recorded, so the model's reply may claim what did not happen: a fixed text and a handoff
      // instead (§9.6). A medical or complaint handoff keeps its own reply rules (emergency line), with the code summary.
      const notRecorded =
        phoneGaveUp ||
        (decision.kind === "not_recorded" && !(result.outcome === "HANDOFF" && (result.handoffReason === "MEDICAL" || result.handoffReason === "COMPLAINT")));

      let outcome: AgentOutcome = result.outcome;
      let message: { id: string } | null; // null: nothing was sent (alreadyPromised)
      if (notRecorded) {
        const notice = closed ? closedReply("handoff") : null;
        message = await append(notice ? notice.text : appointmentCopy(locale).notRecorded);
        await flag("CUSTOMER_REQUEST", notice?.noticeUntil ?? null, codeSummary);
        outcome = "HANDOFF";
      } else if (askPhone) {
        message = await append(appointmentCopy(locale).phoneUnclear);
      } else if (result.outcome === "ANSWERED") {
        // The confirmation promise is written by code, never by the model (spec §3).
        message = await append(decision.kind === "recorded" ? `${result.reply}\n${line!.text}` : (result.reply as string));
      } else {
        const needsHumanReason = NEEDS_HUMAN[result.outcome] ?? result.handoffReason ?? "CUSTOMER_REQUEST";
        const summary = result.outcome === "HANDOFF" ? (codeSummary ?? result.extras.summary) : undefined;
        const kind = closedKindOf(result.outcome, result.handoffReason);
        if (alreadyPromised(needsHumanReason, kind)) {
          message = null;
          await flag(needsHumanReason, null, summary);
        } else if (closed) {
          // The code writes every promise and every time outside hours (spec §4, approach 1).
          const notice = closedReply(kind);
          message = await append(notice.text);
          await flag(needsHumanReason, notice.noticeUntil, summary);
        } else {
          const text = result.reply ?? fixedReply(locale, result.outcome === "GUARD_BLOCKED" ? "guardBlocked" : "failed");
          const medical = result.outcome === "HANDOFF" && needsHumanReason === "MEDICAL";
          message = await append(medical ? `${text}\n\n${closedCopy(locale).emergency}` : text);
          await flag(needsHumanReason, null, summary);
        }
      }
      // Facts from a reply the guard passed, or from a GUARD_BLOCKED one (facts only; FAILED has none).
      if (result.extras.facts && Object.keys(result.extras.facts).length > 0) {
        await recordFactsInTx(tx, {
          workspaceId,
          contactId: conversation.contactId,
          template: context.workspace.template,
          locale: context.workspace.defaultLocale, // the lead title is for staff
          runId: runId as string,
          facts: result.extras.facts,
          customerTexts: history.filter((m) => m.role === "customer").map((m) => m.body), // typed + transcripts
        });
      }
      // A read-back stores its draft (with this reply's id); a recording keeps this reply's id as the marker that lets
      // only an immediate second yes pass; a phone asked again keeps { phoneAsks: 1 }; every other turn clears them.
      await setDraft(
        !message
          ? null
          : decision.kind === "recorded"
            ? { recordedMessageId: message.id }
            : askPhone
              ? { phoneAsks: 1 }
              : checked
                ? { ...checked, messageId: message.id }
                : null,
      );
      if (outcome === "UNKNOWN" || outcome === "GUARD_BLOCKED") {
        const question = (result.outcome === "UNKNOWN" && result.question) || cut(transcriptOf(trigger) ?? trigger.body, QUESTION_MAX);
        await tx.unansweredQuestion.create({
          data: { workspaceId, conversationId: trigger.conversationId, messageId: trigger.id, question: cut(question, QUESTION_MAX) },
        });
      }
      return {
        outcome: await finish(tx, outcome, { replyMessageId: message?.id ?? null, sourceIds: result.sourceIds, ...usage }),
        skipReason: null,
      };
    });

    logger.info(
      { workspaceId, conversationId, runId, outcome, skipReason, latencyMs: result?.latencyMs ?? null, droppedExtras: result?.droppedExtras ?? [] },
      "agent turn",
    );
    if (whatsapp && !skipReason) scheduleDrain(workspaceId, trigger.conversationId);
    return outcome;
  } catch (error) {
    // The run (if created) keeps outcome null; the customer's message stays "awaiting reply" for staff.
    logger.error({ workspaceId, conversationId, runId, error: error instanceof Error ? error.name : "unknown" }, "agent turn failed");
    return null;
  }
}
