import { recordAuditInTx } from "@/modules/audit/record";
import { requireId } from "@/modules/crm/ids";
import { nameMatches } from "@/modules/crm/name-match";
import { defaultStorage, mediaKey, type MediaStorage } from "@/modules/media/storage";
import { requireWorkspaceContext, type WorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";

// Permanently deleting a customer (spec 2027-01-01-delete-customer): owner only, no undo. Every table that leads to
// a customer cascades in the database (guard: tests/unit/contact-cascade.test.ts); the files of their images and
// voice notes do not, so they are deleted here, before the commit: a customer never disappears while files remain.

export type DeletionSummary = {
  messages: number;
  images: number;
  voiceNotes: number;
  /** The next confirmed appointment still ahead. */
  upcomingAppointment: Date | null;
  /** An appointment request the team has not decided yet. */
  pendingAppointment: boolean;
  /** The customer's last message has no reply. */
  awaitingReply: boolean;
};

const TX_TIMEOUT_MS = 30_000;
const FILES_AT_ONCE = 20;
const MAX_ATTEMPTS = 3;

/** What the confirmation dialog shows. Owner only. */
export async function contactDeletionSummary(headers: Headers, contactId: string): Promise<DeletionSummary> {
  requireId(contactId);
  const db = scopedDb(await requireWorkspaceContext(headers, { role: "owner" }));
  if (!(await db.contact.findFirst({ where: { id: contactId }, select: { id: true } }))) throw new AppError("NOT_FOUND");
  const ofContact = { conversation: { contactId } };
  const [messages, images, voiceNotes, next, pending, waiting] = await Promise.all([
    db.message.count({ where: ofContact }),
    db.message.count({ where: { ...ofContact, contentType: "IMAGE" } }),
    db.message.count({ where: { ...ofContact, contentType: "AUDIO" } }),
    db.appointmentRequest.findFirst({
      where: { contactId, status: "CONFIRMED", confirmedFor: { gte: new Date() } },
      orderBy: { confirmedFor: "asc" },
      select: { confirmedFor: true },
    }),
    db.appointmentRequest.count({ where: { contactId, status: "PENDING" } }),
    db.conversation.count({ where: { contactId, awaitingReply: true } }),
  ]);
  return { messages, images, voiceNotes, upcomingAppointment: next?.confirmedFor ?? null, pendingAppointment: pending > 0, awaitingReply: waiting > 0 };
}

/**
 * PostgreSQL cancelled this transaction to end a deadlock. Prisma reports it as P2034 or, from inside an interactive
 * transaction, as the driver adapter's error with PostgreSQL's own code (40P01) on its cause.
 */
function isDeadlock(error: unknown): boolean {
  const e = error as { code?: unknown; cause?: { originalCode?: unknown } } | null;
  return e?.code === "P2034" || e?.cause?.originalCode === "40P01";
}

/**
 * Deletes a customer with everything stored about them. `typedName` must name the customer (nameMatches), else
 * VALIDATION. A file that cannot be deleted undoes the whole deletion and throws; calling again is safe.
 */
export async function deleteContact(headers: Headers, contactId: string, typedName: string, deps: { storage?: MediaStorage } = {}): Promise<void> {
  requireId(contactId);
  if (typeof typedName !== "string") throw new AppError("VALIDATION");
  const ctx = await requireWorkspaceContext(headers, { role: "owner" });
  for (let attempt = 1; ; attempt++) {
    try {
      const fileCount = await deleteOnce(ctx, contactId, typedName, deps.storage ?? defaultStorage());
      logger.info({ workspaceId: ctx.workspaceId, contactId, fileCount }, "customer deleted");
      return;
    } catch (error) {
      // Writers that lock a message before its conversation (outbox, statuses) can meet us the other way round.
      if (!isDeadlock(error) || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}

function deleteOnce(ctx: WorkspaceContext, contactId: string, typedName: string, storage: MediaStorage): Promise<number> {
  const { workspaceId, userId } = ctx;
  return scopedDb(ctx).$transaction(
    async (tx) => {
      // Conversations first, like an agent turn, which then touches the contact: the other order could deadlock.
      await tx.$queryRaw`
        SELECT "id" FROM "conversation" WHERE "contactId" = ${contactId} AND "workspaceId" = ${workspaceId}
        ORDER BY "id" FOR UPDATE`;
      const [contact] = await tx.$queryRaw<Array<{ displayName: string }>>`
        SELECT "displayName" FROM "contact" WHERE "id" = ${contactId} AND "workspaceId" = ${workspaceId}
        FOR UPDATE`;
      if (!contact) throw new AppError("NOT_FOUND");
      if (!nameMatches(typedName, contact.displayName)) throw new AppError("VALIDATION");

      // Every media row, whatever its status: a file may be written just before its row says so.
      const media = await tx.messageMedia.findMany({ where: { message: { conversation: { contactId } } }, select: { messageId: true } });
      await tx.contact.deleteMany({ where: { id: contactId } });
      await recordAuditInTx(tx, { workspaceId, actorType: "USER", actorId: userId, action: "contact.deleted", entityType: "Contact", entityId: contactId });

      for (let i = 0; i < media.length; i += FILES_AT_ONCE) {
        await Promise.all(media.slice(i, i + FILES_AT_ONCE).map((m) => storage.delete(mediaKey(workspaceId, m.messageId))));
      }
      return media.length;
    },
    { timeout: TX_TIMEOUT_MS },
  );
}
