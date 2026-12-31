import { Prisma } from "@/generated/prisma/client";
import type { ModelClient } from "@/modules/agent/model";
import { prepareConversationMedia, retryDueMedia, type PrepareDeps } from "@/modules/media/prepare";
import { agentIsSilentInTx } from "@/modules/agent/after-handoff";
import { isClosedForCustomer } from "@/modules/agent/hours";
import { reassure } from "@/modules/agent/reassure";
import { loadScheduleInTx } from "@/modules/agent/settings";
import { runAgentTurn } from "@/modules/agent/turn";
import { considerAlert } from "@/modules/notifications/consider";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { logger } from "@/shared/logging/logger";
import type { WhatsAppClient } from "./client";
import { drainConversation, drainDue } from "./outbox";

// The sweep (spec §5.6), run every minute by POST /api/internal/sweep. It makes sure no message is lost to
// a server restart, on every channel:
//   1. sends due PENDING messages (retries, and sends lost before their immediate attempt);
//   2. lost turns: the customer's message is the latest in its conversation, 2–15 minutes old, the agent is
//      on there and no agent_run exists for it → run the turn now, then considerAlert (as trigger.ts does).
//      Never older: turning the agent on, or deploying, must not answer old messages. A paused
//      conversation is included only while its business is closed (Part 4c: the turn may send the night's
//      acknowledgement); during opening hours it is left to staff, unless its staff pause is over
//      (24 hours after their last message, agent/after-handoff.ts);
//   3. late messages: the same but 15 minutes–24 hours old, unread, no alert pending → alert only, never a
//      late automatic reply;
//   4. stuck turns: a run that never finished (crashed mid-turn), over 5 minutes old → alert only; a second
//      reply could answer the customer twice.
//   5. media (Part 3d): images/voice notes whose download or transcription failed (or never ran) are retried
//      when due, for staff only — never followed by an agent reply. Lost turns (2.) prepare media first.
//   6. reassurances: customers handed off and still waiting when `reassureAt` is due (agent/reassure.ts).
// Global indexes (checked with EXPLAIN on ~10k messages): conversation(awaitingReply, lastMessageAt) — a
// conversation whose latest message is the customer's is "awaiting reply" — and agent_run(outcome, createdAt)
// for unfinished runs. Cross-workspace by design: ids only here; each turn, alert and drain below is scoped
// to its workspace.

export type SweepDeps = { client?: WhatsAppClient | null; model?: ModelClient | null; now?: () => Date } & Pick<
  PrepareDeps,
  "downloader" | "stt" | "storage"
>;
export type SweepResult = { sent: number; recovered: number; alerted: number; media: number; reassured: number };

const MIN = 60_000;
const LOST_MIN_AGE = 2 * MIN; // younger: the turn may simply not have started yet
const LOST_MAX_AGE = 15 * MIN;
const STUCK_AGE = 5 * MIN;
const ALERT_MAX_AGE = 24 * 60 * MIN;
/** Rows per search per sweep; the rest wait for the next minute. */
const BATCH = 100;

type Found = {
  workspaceId: string;
  conversationId: string;
  messageId: string;
  channel: "WEB_CHAT" | "WHATSAPP";
  agentPaused?: boolean; // lost-turn search only, like needsHuman
  needsHuman?: boolean;
};

const errName = (error: unknown) => (error instanceof Error ? error.name : typeof error);
const ago = (now: Date, ms: number) => new Date(now.getTime() - ms);

/** Customer messages, latest in their conversation, between `from` and `to` old, with no agent_run. */
async function unansweredWithoutRun(now: Date, from: number, to: number, extra: "agentCanAnswer" | "unreadNotAlerted") {
  const condition =
    extra === "agentCanAnswer"
      ? Prisma.sql`AND EXISTS (SELECT 1 FROM "agent_settings" s WHERE s."workspaceId" = c."workspaceId" AND s."enabled" = true)`
      : Prisma.sql`AND c."lastReadSeq" < c."lastSeq" AND c."alertPendingSince" IS NULL`;
  return prisma.$queryRaw<Found[]>`
    SELECT c."workspaceId", c."id" AS "conversationId", m."id" AS "messageId", c."channel"::text AS "channel",
      c."agentPaused", c."needsHuman"
    FROM "conversation" c
    JOIN "message" m ON m."conversationId" = c."id" AND m."seq" = c."lastSeq"
    WHERE c."awaitingReply" = true
      AND c."lastMessageAt" > ${ago(now, to)} AND c."lastMessageAt" <= ${ago(now, from)}
      AND m."direction" = 'INBOUND' AND m."senderType" = 'CONTACT'
      AND NOT EXISTS (SELECT 1 FROM "agent_run" r WHERE r."triggerMessageId" = m."id")
      ${condition}
    ORDER BY c."lastMessageAt" ASC
    LIMIT ${BATCH}`;
}

/** Customer messages, latest in their conversation, whose run started over 5 minutes ago and never finished. */
function stuckTurns(now: Date) {
  return prisma.$queryRaw<Found[]>`
    SELECT c."workspaceId", c."id" AS "conversationId", m."id" AS "messageId", c."channel"::text AS "channel"
    FROM "conversation" c
    JOIN "message" m ON m."conversationId" = c."id" AND m."seq" = c."lastSeq"
    JOIN "agent_run" r ON r."triggerMessageId" = m."id"
    WHERE c."awaitingReply" = true
      AND c."lastMessageAt" > ${ago(now, ALERT_MAX_AGE)} AND c."lastMessageAt" <= ${ago(now, STUCK_AGE)}
      AND c."alertPendingSince" IS NULL
      AND r."outcome" IS NULL AND r."createdAt" > ${ago(now, ALERT_MAX_AGE)} AND r."createdAt" <= ${ago(now, STUCK_AGE)}
    ORDER BY c."lastMessageAt" ASC
    LIMIT ${BATCH}`;
}

/** One sweep. Never throws: each step's failure is logged (ids only) and the next step still runs. */
export async function runSweep(deps: SweepDeps = {}): Promise<SweepResult> {
  const now = (deps.now ?? (() => new Date()))();
  const drainDeps = { client: deps.client, now: deps.now };
  const result: SweepResult = { sent: 0, recovered: 0, alerted: 0, media: 0, reassured: 0 };
  const mediaDeps: PrepareDeps = { downloader: deps.downloader, stt: deps.stt, storage: deps.storage, now: deps.now };
  const alert = async (f: Found) => {
    if ((await considerAlert({ workspaceId: f.workspaceId, triggerMessageId: f.messageId })) === "sent") result.alerted += 1;
  };
  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (error) {
      logger.error({ step: name, errName: errName(error) }, "sweep step failed");
    }
  };

  await step("drain", async () => {
    result.sent += await drainDue(drainDeps, BATCH);
  });

  await step("lostTurns", async () => {
    for (const f of await unansweredWithoutRun(now, LOST_MIN_AGE, LOST_MAX_AGE, "agentCanAnswer")) {
      try {
        const db = scopedDb({ workspaceId: f.workspaceId });
        const state = { agentPaused: f.agentPaused === true, needsHuman: f.needsHuman === true };
        const silent = await agentIsSilentInTx(db, f.conversationId, state, now);
        if (silent && !isClosedForCustomer(await loadScheduleInTx(db, f.workspaceId, now), now)) continue;
        await prepareConversationMedia(f.workspaceId, f.conversationId, mediaDeps);
        const outcome = await runAgentTurn({ workspaceId: f.workspaceId, triggerMessageId: f.messageId }, { model: deps.model, now: deps.now });
        if (outcome) result.recovered += 1;
        await alert(f);
        // Send the WhatsApp reply now rather than wait for the next sweep (the turn also scheduled a drain).
        if (f.channel === "WHATSAPP") result.sent += await drainConversation(f.workspaceId, f.conversationId, drainDeps);
      } catch (error) {
        logger.error({ workspaceId: f.workspaceId, conversationId: f.conversationId, errName: errName(error) }, "sweep lost turn failed");
      }
    }
  });

  await step("lateMessages", async () => {
    for (const f of await unansweredWithoutRun(now, LOST_MAX_AGE, ALERT_MAX_AGE, "unreadNotAlerted")) await alert(f);
  });

  await step("stuckTurns", async () => {
    for (const f of await stuckTurns(now)) await alert(f);
  });

  await step("reassure", async () => {
    const due = await prisma.$queryRaw<Array<Pick<Found, "workspaceId" | "conversationId" | "channel">>>`
      SELECT "workspaceId", "id" AS "conversationId", "channel"::text AS "channel" FROM "conversation"
      WHERE "reassureAt" <= ${now}
      ORDER BY "reassureAt" ASC
      LIMIT ${BATCH}`;
    for (const f of due) {
      if ((await reassure(f, { now: deps.now })) !== "sent") continue;
      result.reassured += 1;
      if (f.channel === "WHATSAPP") result.sent += await drainConversation(f.workspaceId, f.conversationId, drainDeps);
    }
  });

  await step("media", async () => {
    result.media += await retryDueMedia(mediaDeps, BATCH);
  });

  logger.info(result, "sweep");
  return result;
}
