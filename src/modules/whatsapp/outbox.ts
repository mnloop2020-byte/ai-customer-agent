import { after } from "next/server";
import { recordAuditInTx } from "@/modules/audit/record";
import { requireId } from "@/modules/crm/ids";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { defaultWhatsAppClient, type WhatsAppClient } from "./client";
import { numberOfWorkspace } from "./numbers";
import { alertUndeliveredAgentReply, flagUndeliveredAgentReplyInTx } from "./undelivered";
import { isWindowOpen } from "./window";

// The message table is the outbox (spec §5.6): an outbound WhatsApp message is stored PENDING and sent
// here, and only here — right after its transaction commits (scheduleDrain) and again by the sweep (drainDue).

export type DrainDeps = { client?: WhatsAppClient | null; now?: () => Date };

/** How long a drain holds a message it is sending; after that (a crash), another drain may take it. */
const CLAIM_MS = 60_000;
/** Wait after the n-th retryable failure; the 5th failure is final. */
const BACKOFF_MS = [30_000, 60_000, 120_000, 300_000, 600_000];
const MAX_ATTEMPTS = 5;
/** Meta codes meaning our token or app setup is wrong: logged at error level so someone notices. */
const CONFIG_ERROR_CODES = new Set(["190", "10", "200"]);

type Claimed = { id: string; body: string; sendAttempts: number; senderType: string };

const errName = (error: unknown) => (error instanceof Error ? error.name : typeof error);

/**
 * Sends this conversation's PENDING outbound messages in seq order; returns how many were sent.
 * An earlier message that is still pending (claimed by another drain, or waiting for its retry time)
 * holds the later ones back, so the customer always reads them in order. Each message is claimed with one
 * conditional UPDATE, so two drains running at once never send the same message.
 * Not configured (no client or no linked number) → nothing happens; the messages stay PENDING.
 */
export async function drainConversation(workspaceId: string, conversationId: string, deps: DrainDeps = {}): Promise<number> {
  const client = deps.client === undefined ? defaultWhatsAppClient() : deps.client;
  if (!client) return 0;
  const now = deps.now ?? (() => new Date());
  const db = scopedDb({ workspaceId });

  const conversation = await db.conversation.findFirst({
    where: { id: conversationId, channel: "WHATSAPP" },
    select: { lastInboundAt: true, contactId: true },
  });
  if (!conversation) return 0;
  const number = await numberOfWorkspace(workspaceId);
  if (!number) {
    logger.warn({ workspaceId, conversationId }, "whatsapp messages waiting: no number linked to the workspace");
    return 0;
  }
  const to = await recipientOf(db, conversation.contactId);

  let undeliveredAgentReply = false;
  /**
   * Writes the outcome of a claimed message (only while it is still PENDING) and touches the conversation.
   * An agent reply that ends FAILED puts the conversation back in the team's hands (see undelivered.ts).
   */
  const settle = (message: Claimed, data: Record<string, unknown>) =>
    db.$transaction(async (tx) => {
      const { count } = await tx.message.updateMany({ where: { id: message.id, status: "PENDING" }, data: { claimedUntil: null, ...data } });
      await tx.conversation.updateMany({ where: { id: conversationId }, data: { updatedAt: new Date() } });
      if (count === 1 && data.status === "FAILED" && message.senderType === "AI") {
        await flagUndeliveredAgentReplyInTx(tx, workspaceId, conversationId, now());
        undeliveredAgentReply = true;
      }
    });

  let sent = 0;
  for (;;) {
    const at = now();
    const [message] = await db.$queryRaw<Claimed[]>`
      UPDATE "message" SET "claimedUntil" = ${new Date(at.getTime() + CLAIM_MS)}
      WHERE "id" = (
        SELECT "id" FROM "message"
        WHERE "workspaceId" = ${workspaceId} AND "conversationId" = ${conversationId}
          AND "direction" = 'OUTBOUND' AND "status" = 'PENDING'
        ORDER BY "seq" ASC
        LIMIT 1
      )
        AND "workspaceId" = ${workspaceId}
        AND "status" = 'PENDING'
        AND ("claimedUntil" IS NULL OR "claimedUntil" < ${at})
        AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${at})
      RETURNING "id", "body", "sendAttempts", "senderType"`;
    if (!message) break; // nothing pending, or the first one is not ours to send now

    if (!isWindowOpen(conversation.lastInboundAt, at)) {
      await settle(message, { status: "FAILED", failureCode: "WINDOW_CLOSED" });
      continue;
    }
    if (!to) {
      await settle(message, { status: "FAILED", failureCode: "NO_RECIPIENT" });
      continue;
    }

    let result: Awaited<ReturnType<WhatsAppClient["sendText"]>>;
    try {
      result = await client.sendText(number.phoneNumberId, to, message.body);
    } catch (error) {
      result = { ok: false, retryable: true, code: "client_error" };
      logger.error({ workspaceId, conversationId, messageId: message.id, errName: errName(error) }, "whatsapp client threw");
    }
    const attempts = message.sendAttempts + 1;

    if (result.ok) {
      await settle(message, { status: "SENT", providerMessageId: result.wamid, sendAttempts: attempts, nextAttemptAt: null, failureCode: null });
      sent += 1;
      continue;
    }
    const log = { workspaceId, conversationId, messageId: message.id, code: result.code, attempts };
    if (!result.retryable) {
      await settle(message, { status: "FAILED", failureCode: result.code, sendAttempts: attempts });
      if (CONFIG_ERROR_CODES.has(result.code)) logger.error(log, "whatsapp send refused: check the access token and app setup");
      else logger.warn(log, "whatsapp send failed");
      continue;
    }
    if (attempts >= MAX_ATTEMPTS) {
      await settle(message, { status: "FAILED", failureCode: "RETRIES_EXHAUSTED", sendAttempts: attempts });
      logger.warn(log, "whatsapp send failed after all retries");
      continue;
    }
    await settle(message, {
      sendAttempts: attempts,
      nextAttemptAt: new Date(at.getTime() + BACKOFF_MS[attempts - 1]),
      failureCode: result.code,
    });
    logger.info(log, "whatsapp send will be retried");
    break; // the later messages wait behind this one
  }

  if (undeliveredAgentReply) await alertUndeliveredAgentReply(workspaceId, conversationId);
  if (sent > 0) await markLatestInboundRead(workspaceId, conversationId, number.phoneNumberId, client);
  return sent;
}

/**
 * Where the reply goes: the phone the customer last wrote from (receiveMessage stamps `lastUsedAt`), else
 * a phone that came from WhatsApp (newest first, for rows from before the stamp), else their WhatsApp
 * account id. A phone staff typed and the customer never wrote from is never used: after a number change
 * the old number may belong to someone else (final review I-2).
 */
async function recipientOf(db: ReturnType<typeof scopedDb>, contactId: string): Promise<{ phone: string } | { bsuid: string } | null> {
  const identities = await db.contactIdentity.findMany({
    where: { contactId, kind: { in: ["PHONE", "WHATSAPP_USER"] } },
    select: { kind: true, value: true, source: true, lastUsedAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
  const phones = identities.filter((i) => i.kind === "PHONE");
  const used = phones
    .filter((i) => i.lastUsedAt)
    .sort((a, b) => (b.lastUsedAt as Date).getTime() - (a.lastUsedAt as Date).getTime())[0];
  const phone = used ?? phones.find((i) => i.source === "WHATSAPP");
  if (phone) return { phone: phone.value };
  const bsuid = identities.find((i) => i.kind === "WHATSAPP_USER");
  return bsuid ? { bsuid: bsuid.value } : null;
}

/** Blue ticks, only after a reply went out (spec §5.7). Best effort: a failure is logged, never retried. */
async function markLatestInboundRead(workspaceId: string, conversationId: string, phoneNumberId: string, client: WhatsAppClient) {
  const latest = await scopedDb({ workspaceId }).message.findFirst({
    where: { conversationId, direction: "INBOUND", providerMessageId: { not: null } },
    orderBy: { seq: "desc" },
    select: { providerMessageId: true },
  });
  if (!latest?.providerMessageId) return;
  const ok = await client.markRead(phoneNumberId, latest.providerMessageId).catch(() => false);
  if (!ok) logger.warn({ workspaceId, conversationId }, "whatsapp read receipt failed");
}

/**
 * Drains every conversation (all workspaces) that has a due, unclaimed PENDING message — for the sweep.
 * At most `limit` conversations per call. Returns the number of messages sent.
 */
export async function drainDue(deps: DrainDeps = {}, limit = 100): Promise<number> {
  const client = deps.client === undefined ? defaultWhatsAppClient() : deps.client;
  if (!client) return 0;
  const at = (deps.now ?? (() => new Date()))();
  // Cross-workspace by design (the sweep): ids only; each drain below is scoped to its workspace.
  const due = await prisma.$queryRaw<Array<{ workspaceId: string; conversationId: string }>>`
    SELECT DISTINCT "workspaceId", "conversationId" FROM "message"
    WHERE "status" = 'PENDING' AND "direction" = 'OUTBOUND'
      AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${at})
      AND ("claimedUntil" IS NULL OR "claimedUntil" < ${at})
    LIMIT ${limit}`;
  let sent = 0;
  for (const { workspaceId, conversationId } of due) {
    try {
      sent += await drainConversation(workspaceId, conversationId, { ...deps, client });
    } catch (error) {
      logger.error({ workspaceId, conversationId, errName: errName(error) }, "whatsapp drain failed");
    }
  }
  return sent;
}

/**
 * Sends this conversation's pending messages once the current response has gone out (Next.js after()).
 * Outside a request (seed, scripts) nothing is scheduled: the messages stay PENDING for the sweep.
 */
export function scheduleDrain(workspaceId: string, conversationId: string): void {
  try {
    after(async () => {
      try {
        await drainConversation(workspaceId, conversationId);
      } catch (error) {
        logger.error({ workspaceId, conversationId, errName: errName(error) }, "whatsapp drain failed");
      }
    });
  } catch {
    logger.warn({ workspaceId, conversationId }, "whatsapp drain not scheduled: no request scope");
  }
}

/**
 * Staff resend a staff message that failed (the "retry" button). Only FAILED staff messages, only while
 * the 24-hour window is open; else VALIDATION. Another workspace's message → NOT_FOUND.
 * Audit `message.retried` with ids only.
 */
export async function retryFailedMessage(headers: Headers, messageId: string): Promise<void> {
  requireId(messageId);
  const ctx = await requireWorkspaceContext(headers);
  const db = scopedDb(ctx);

  const conversationId = await db.$transaction(async (tx) => {
    const message = await tx.message.findFirst({
      where: { id: messageId },
      select: { status: true, senderType: true, conversation: { select: { id: true, channel: true, lastInboundAt: true } } },
    });
    if (!message) throw new AppError("NOT_FOUND");
    const retryable =
      message.status === "FAILED" &&
      message.senderType === "USER" &&
      message.conversation.channel === "WHATSAPP" &&
      isWindowOpen(message.conversation.lastInboundAt, new Date());
    if (!retryable) throw new AppError("VALIDATION");

    const { count } = await tx.message.updateMany({
      where: { id: messageId, status: "FAILED" },
      data: { status: "PENDING", sendAttempts: 0, nextAttemptAt: null, claimedUntil: null, failureCode: null },
    });
    if (count !== 1) throw new AppError("VALIDATION");
    await recordAuditInTx(tx, {
      workspaceId: ctx.workspaceId,
      actorType: "USER",
      actorId: ctx.userId,
      action: "message.retried",
      entityType: "Message",
      entityId: messageId,
      metadata: { conversationId: message.conversation.id },
    });
    return message.conversation.id;
  });
  scheduleDrain(ctx.workspaceId, conversationId);
}
