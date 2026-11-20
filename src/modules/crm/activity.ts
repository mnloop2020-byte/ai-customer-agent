import type { ActivityType, Prisma } from "@/generated/prisma/client";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { scopedDb, type ScopedTx } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import type { WorkspaceContext } from "@/modules/workspaces/context";

/** A scoped transaction client (see ScopedTx). */
export type Tx = ScopedTx;

/** Flat values only: ids, statuses, field keys, amounts. Never names, phones, emails or note text. */
export type ActivityData = Record<string, string | number | boolean | null>;

export type ActivityEntry = {
  id: string;
  type: ActivityType;
  actorType: "USER" | "AI" | "SYSTEM";
  actorName: string | null;
  data: ActivityData | null;
  createdAt: Date;
};

/**
 * Appends one entry to a contact's timeline and moves the contact's lastActivityAt.
 * Call inside the same transaction as the change it describes. The contact must belong
 * to the transaction's workspace (the composite FK refuses anything else).
 */
export async function recordActivity(
  tx: Tx,
  entry: {
    contactId: string;
    type: ActivityType;
    actor: { type: "USER" | "AI" | "SYSTEM"; id?: string };
    data?: ActivityData;
  },
): Promise<void> {
  const created = await tx.contactActivity.create({
    data: {
      contactId: entry.contactId,
      type: entry.type,
      actorType: entry.actor.type,
      actorId: entry.actor.id,
      data: entry.data as Prisma.InputJsonValue | undefined,
    } as Prisma.ContactActivityUncheckedCreateInput, // workspaceId is filled in by scopedDb
    select: { createdAt: true },
  });
  await tx.contact.updateMany({ where: { id: entry.contactId }, data: { lastActivityAt: created.createdAt } });
}

/** A contact's timeline, newest first. Another workspace's contact → NOT_FOUND. */
export async function listActivity(
  headers: Headers,
  contactId: string,
  opts?: { take?: number },
): Promise<ActivityEntry[]> {
  const ctx = await requireWorkspaceContext(headers);
  const contact = await scopedDb(ctx).contact.findFirst({ where: { id: contactId }, select: { id: true } });
  if (!contact) throw new AppError("NOT_FOUND");
  return activityOf(ctx, contactId, opts);
}

/** The timeline of a contact already known to belong to ctx's workspace (used by getContact). */
export async function activityOf(
  ctx: WorkspaceContext,
  contactId: string,
  opts?: { take?: number },
): Promise<ActivityEntry[]> {
  const db = scopedDb(ctx);
  const rows = await db.contactActivity.findMany({
    where: { contactId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(opts?.take ?? 50, 1), 200),
    select: { id: true, type: true, actorType: true, actorId: true, data: true, createdAt: true },
  });

  // USER actors are user ids; show their current name.
  const userIds = [...new Set(rows.filter((r) => r.actorType === "USER" && r.actorId).map((r) => r.actorId!))];
  const users = userIds.length
    ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(users.map((u) => [u.id, u.name]));

  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    actorType: r.actorType,
    actorName: r.actorType === "USER" && r.actorId ? (names.get(r.actorId) ?? null) : null,
    data: (r.data as ActivityData | null) ?? null,
    createdAt: r.createdAt,
  }));
}
