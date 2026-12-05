import { z } from "zod";
import { auth } from "@/modules/identity/auth";
import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { validatePushEndpoint } from "./endpoint";
import { myMember } from "./member";

// Push devices (spec §5.3–5.4). A subscription belongs to one member in one workspace; the same browser endpoint
// can be stored once per workspace. A member manages only their own rows. Endpoint and keys are secrets: they are
// never logged or returned.

export const MAX_DEVICES_PER_MEMBER = 10;

const base64url = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const inputSchema = z
  .object({ endpoint: z.string(), keys: z.object({ p256dh: base64url, auth: base64url }) })
  .strip(); // the browser's toJSON() also sends expirationTime; it is not stored

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

function parseEndpoint(endpoint: unknown): string {
  if (typeof endpoint !== "string") throw new AppError("VALIDATION");
  validatePushEndpoint(endpoint);
  return endpoint;
}

/**
 * Stores this device for the signed-in member (upsert by endpoint: re-subscribing updates the keys, and a browser
 * now used by another member of this workspace moves to them). Beyond 10 devices the oldest are removed.
 */
export async function saveMyPushSubscription(headers: Headers, input: PushSubscriptionInput): Promise<void> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  const endpoint = parseEndpoint(parsed.data.endpoint);
  const { p256dh, auth: authKey } = parsed.data.keys;

  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  await scopedDb(ctx).$transaction(async (tx) => {
    // Serialises one member's saves so the device cap holds under concurrent subscribes.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`push_subscription:${member.id}`}))`;
    await tx.pushSubscription.upsert({
      where: { workspaceId_endpoint: { workspaceId: ctx.workspaceId, endpoint } },
      create: { workspaceId: ctx.workspaceId, memberId: member.id, endpoint, p256dh, auth: authKey },
      update: { memberId: member.id, p256dh, auth: authKey },
    });
    const extra = await tx.pushSubscription.findMany({
      where: { memberId: member.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: MAX_DEVICES_PER_MEMBER,
      select: { id: true },
    });
    if (extra.length > 0) await tx.pushSubscription.deleteMany({ where: { id: { in: extra.map((r) => r.id) } } });
  });
}

/**
 * Turns Push off for this device in the active workspace only. Not the member's device here → NOT_FOUND.
 * `stillUsedElsewhere`: the same user still has this endpoint in another workspace, so the browser subscription
 * must be kept (the client calls `unsubscribe()` only when false).
 */
export async function removeMyPushSubscription(
  headers: Headers,
  endpointInput: string,
): Promise<{ stillUsedElsewhere: boolean }> {
  const endpoint = parseEndpoint(endpointInput);
  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  const { count } = await scopedDb(ctx).pushSubscription.deleteMany({ where: { endpoint, memberId: member.id } });
  if (count === 0) throw new AppError("NOT_FOUND");

  for (const other of await membershipsOf(ctx.userId, ctx.workspaceId)) {
    const used = await scopedDb({ workspaceId: other.organizationId }).pushSubscription.count({
      where: { endpoint, memberId: other.id },
    });
    if (used > 0) return { stillUsedElsewhere: true };
  }
  return { stillUsedElsewhere: false };
}

/** On sign-out: deletes this user's rows for the endpoint in every workspace they belong to (nobody else's). */
export async function removeMyDeviceEverywhere(headers: Headers, endpointInput: string): Promise<void> {
  const endpoint = parseEndpoint(endpointInput);
  const session = await auth.api.getSession({ headers });
  if (!session) throw new AppError("UNAUTHENTICATED");
  for (const membership of await membershipsOf(session.user.id, null)) {
    await scopedDb({ workspaceId: membership.organizationId }).pushSubscription.deleteMany({
      where: { endpoint, memberId: membership.id },
    });
  }
}

/** Whether this device receives Push from the active workspace for the signed-in member. */
export async function hasMyPushSubscription(headers: Headers, endpointInput: string): Promise<boolean> {
  const endpoint = parseEndpoint(endpointInput);
  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  return (await scopedDb(ctx).pushSubscription.count({ where: { endpoint, memberId: member.id } })) > 0;
}

/** The user's memberships, except `excludeWorkspaceId` when given. */
function membershipsOf(userId: string, excludeWorkspaceId: string | null) {
  return prisma.member.findMany({
    where: { userId, ...(excludeWorkspaceId ? { organizationId: { not: excludeWorkspaceId } } : {}) },
    select: { id: true, organizationId: true },
  });
}
