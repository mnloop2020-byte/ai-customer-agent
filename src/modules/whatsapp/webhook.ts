import { scheduleAgentTurn } from "@/modules/agent/trigger";
import { env } from "@/shared/config/env";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { changeUserId, receiveMessage } from "./inbound";
import { resolveWhatsAppNumber, type WhatsAppScope } from "./numbers";
import { parseWebhook, type WebhookEvent } from "./payload";
import { verifySignature } from "./signature";
import { applyStatus } from "./statuses";

/** Largest webhook body read (Meta batches up to 1000 updates; real ones are far smaller). */
export const MAX_WEBHOOK_BYTES = 1024 * 1024;

const errName = (error: unknown) => (error instanceof Error ? error.name : typeof error);

/**
 * Handles one webhook POST from Meta: size → signature → parse → each event on its own.
 *
 * - 413: body over 1 MB. 401: missing/invalid signature (nothing parsed, nothing stored).
 * - 500: signed but unreadable (body or any item), or a database error on any item. Meta then retries for
 *   up to 7 days and there is no API to fetch a missed webhook, so acknowledging would lose the message.
 *   Retries are safe: stored messages are de-duplicated by wamid. The other items are still handled first.
 * - 200: everything stored (or nothing to store, e.g. an unknown number). Agent turns run after the response.
 *
 * Logs carry ids and error names only: never the payload, phone, BSUID, name, text or wamid.
 */
export async function processWebhook(
  raw: Buffer,
  signature: string | null,
  deps: { appSecret?: string } = {},
): Promise<{ status: 200 | 401 | 413 | 500 }> {
  if (raw.length > MAX_WEBHOOK_BYTES) return { status: 413 };
  if (!verifySignature(raw, signature, deps.appSecret ?? env.WHATSAPP_APP_SECRET ?? "")) return { status: 401 };

  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    logger.error({ bytes: raw.length }, "signed whatsapp webhook is not JSON");
    return { status: 500 };
  }
  const events = parseWebhook(json);
  if (!events) {
    logger.error({ bytes: raw.length }, "signed whatsapp webhook is not a WhatsApp payload");
    return { status: 500 };
  }

  const scopes = new Map<string, WhatsAppScope | null>();
  let failed = false;
  for (const event of events) {
    if (event.kind === "invalid") {
      failed = true;
      logger.error({}, "unreadable item in a signed whatsapp webhook");
      continue;
    }
    let scope = scopes.get(event.phoneNumberId);
    if (scope === undefined) {
      scope = await resolveWhatsAppNumber(event.phoneNumberId);
      scopes.set(event.phoneNumberId, scope);
      if (!scope) logger.info({}, "whatsapp webhook for a number no workspace linked: ignored");
    }
    if (!scope) continue;

    try {
      await handle(scope, event);
    } catch (error) {
      if (error instanceof AppError && error.code === "VALIDATION") {
        // Permanent (e.g. an empty text): a retry would fail the same way, so acknowledge and drop it.
        logger.warn({ workspaceId: scope.workspaceId }, "whatsapp message rejected by validation: skipped");
        continue;
      }
      failed = true;
      logger.error({ workspaceId: scope.workspaceId, kind: event.kind, errName: errName(error) }, "whatsapp webhook item failed");
    }
  }
  return { status: failed ? 500 : 200 };
}

async function handle(scope: WhatsAppScope, event: Exclude<WebhookEvent, { kind: "invalid" }>): Promise<void> {
  switch (event.kind) {
    case "message": {
      const stored = await receiveMessage(scope, event);
      // After commit, and once per message: a re-delivered wamid never starts a second agent turn.
      if (stored && !stored.duplicate) scheduleAgentTurn(scope.workspaceId, stored.messageId);
      return;
    }
    case "status":
      return applyStatus(scope, event);
    case "userIdChange":
      return changeUserId(scope, event);
  }
}
