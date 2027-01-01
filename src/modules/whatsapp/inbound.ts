import { recordActivity, type Tx } from "@/modules/crm/activity";
import { normalizePhone, toSearchText } from "@/modules/crm/normalize";
import { visitorName } from "@/modules/messaging/body";
import { appendMessageInTx, openConversationInTx } from "@/modules/messaging/conversations";
import { isDeadlock, isMissingParent, isUniqueViolation } from "@/shared/db/errors";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { DEFAULT_LOCALE, isLocale } from "@/shared/i18n/config";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { logger } from "@/shared/logging/logger";
import type { WhatsAppScope } from "./numbers";
import type { InboundEvent, UserIdChangeEvent } from "./payload";

const FALLBACK_NAME = { ar: ar.whatsapp.customerFallbackName, en: en.whatsapp.customerFallbackName } as const;

const MAX_ATTEMPTS = 3;

/**
 * Worth starting over: two writers raced on a unique key (identity or wamid) and the next attempt finds the winner's
 * rows; or the customer was deleted meanwhile (crm/erase.ts) and the next attempt stores them as a new one.
 */
const canStartOver = (error: unknown) =>
  isUniqueViolation(error) || isMissingParent(error) || isDeadlock(error) || (error instanceof AppError && error.code === "NOT_FOUND");

/**
 * Stores one inbound WhatsApp message: finds or creates the customer, opens their WhatsApp conversation
 * and appends the message, in one transaction. Returns null when the sender has neither a phone nor a
 * BSUID (nothing to attach the message to).
 *
 * De-duplication: a wamid already stored in this workspace returns `duplicate: true` and stores nothing.
 * Two simultaneous deliveries of one wamid, or two first messages of a new customer, are judged by the
 * unique indexes: the loser's transaction rolls back (P2002) and is retried, and then finds the winner's rows.
 */
export async function receiveMessage(
  scope: WhatsAppScope,
  e: InboundEvent,
): Promise<{ messageId: string; duplicate: boolean } | null> {
  const phone = e.phone ? normalizePhone(`+${e.phone.replace(/^\+/, "")}`, "SA") : null;
  const bsuid = e.bsuid;
  if (!phone && !bsuid) {
    logger.warn({ workspaceId: scope.workspaceId }, "whatsapp message without a usable sender id skipped");
    return null;
  }

  const db = scopedDb(scope);
  for (let attempt = 1; ; attempt++) {
    const existing = await db.message.findFirst({ where: { providerMessageId: e.wamid }, select: { id: true } });
    if (existing) return { messageId: existing.id, duplicate: true };

    try {
      const messageId = await db.$transaction(async (tx) => {
        const contactId = await findOrCreateContact(tx, scope, { phone, bsuid, profileName: e.profileName });
        // The outbox replies to the phone the customer last wrote from (it may have changed: final review I-2).
        if (phone) {
          await tx.contactIdentity.updateMany({ where: { contactId, kind: "PHONE", value: phone }, data: { lastUsedAt: new Date() } });
        }
        const { conversationId } = await openConversationInTx(tx, { contactId, channel: "WHATSAPP" });
        const message = await appendMessageInTx(tx, conversationId, {
          direction: "INBOUND",
          senderType: "CONTACT",
          status: "RECEIVED",
          body: e.text,
          contentType: e.contentType,
          bodySchema: e.contentType === "TEXT" ? "whatsappInbound" : "caption",
          providerMessageId: e.wamid,
          providerTimestamp: e.timestamp,
        });
        if (e.media) {
          // Downloaded, stored and (voice) transcribed after the commit, before the agent turn (Part 3d).
          await tx.messageMedia.create({
            data: {
              workspaceId: scope.workspaceId,
              messageId: message.id,
              kind: e.media.kind,
              providerMediaId: e.media.id,
              mimeType: e.media.mimeType,
              sha256: e.media.sha256,
              transcriptStatus: e.media.kind === "AUDIO" ? "PENDING" : "NONE",
            },
          });
        }
        return message.id;
      });
      return { messageId, duplicate: false };
    } catch (error) {
      if (!canStartOver(error) || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}

/**
 * The customer this sender is. Lookup: BSUID → phone → new contact. Identities missing on a known
 * contact are added. When the BSUID and the phone belong to different contacts, the BSUID's contact wins
 * (it is the person's WhatsApp account) and nothing is merged or moved.
 */
async function findOrCreateContact(
  tx: Tx,
  scope: WhatsAppScope,
  sender: { phone: string | null; bsuid: string | null; profileName: string | null },
): Promise<string> {
  const identityOf = (kind: "PHONE" | "WHATSAPP_USER", value: string | null) =>
    value ? tx.contactIdentity.findFirst({ where: { kind, value }, select: { contactId: true } }) : null;
  const byBsuid = await identityOf("WHATSAPP_USER", sender.bsuid); // one connection in a transaction: one at a time
  const byPhone = await identityOf("PHONE", sender.phone);

  const addIdentity = (contactId: string, kind: "PHONE" | "WHATSAPP_USER", value: string) =>
    tx.contactIdentity.create({
      data: { workspaceId: scope.workspaceId, contactId, kind, value, source: "WHATSAPP" },
    });

  if (byBsuid) {
    if (sender.phone && byPhone && byPhone.contactId !== byBsuid.contactId) {
      logger.warn(
        { workspaceId: scope.workspaceId, contactId: byBsuid.contactId, otherContactId: byPhone.contactId },
        "whatsapp sender's BSUID and phone belong to different contacts",
      );
    } else if (sender.phone && !byPhone) {
      await addIdentity(byBsuid.contactId, "PHONE", sender.phone);
    }
    return byBsuid.contactId;
  }
  if (byPhone) {
    if (sender.bsuid) await addIdentity(byPhone.contactId, "WHATSAPP_USER", sender.bsuid);
    return byPhone.contactId;
  }

  const displayName = await newContactName(tx, scope, sender);
  const contact = await tx.contact.create({
    data: {
      workspaceId: scope.workspaceId,
      displayName,
      primaryPhone: sender.phone,
      searchText: toSearchText(displayName, sender.phone),
    },
    select: { id: true },
  });
  if (sender.bsuid) await addIdentity(contact.id, "WHATSAPP_USER", sender.bsuid);
  if (sender.phone) await addIdentity(contact.id, "PHONE", sender.phone);
  await recordActivity(tx, { contactId: contact.id, type: "CONTACT_CREATED", actor: { type: "SYSTEM" } });
  return contact.id;
}

/** The WhatsApp profile name (cleaned, 1–60), else the phone, else "WhatsApp customer" in the workspace language. */
async function newContactName(tx: Tx, scope: WhatsAppScope, sender: { phone: string | null; profileName: string | null }) {
  const name = visitorName.safeParse(sender.profileName ?? "");
  if (name.success) return name.data;
  if (sender.phone) return sender.phone;
  const org = await tx.organization.findUnique({ where: { id: scope.workspaceId }, select: { defaultLocale: true } });
  return FALLBACK_NAME[isLocale(org?.defaultLocale) ? org.defaultLocale : DEFAULT_LOCALE];
}

/** The customer's BSUID changed: move their WHATSAPP_USER identity to the new value (no visible message). */
export async function changeUserId(scope: WhatsAppScope, e: UserIdChangeEvent): Promise<void> {
  try {
    const { count } = await scopedDb(scope).contactIdentity.updateMany({
      where: { kind: "WHATSAPP_USER", value: e.oldBsuid },
      data: { value: e.newBsuid },
    });
    if (count === 0) logger.info({ workspaceId: scope.workspaceId }, "whatsapp user id change for an unknown sender ignored");
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // The new BSUID is already on another contact (it wrote first): keep both as they are, merge nothing.
    logger.warn({ workspaceId: scope.workspaceId }, "whatsapp user id change skipped: new id already on a contact");
  }
}
