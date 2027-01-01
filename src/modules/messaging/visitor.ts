import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { scheduleAgentTurn } from "@/modules/agent/trigger";
import { recordAudit } from "@/modules/audit/record";
import { recordActivity, type Tx } from "@/modules/crm/activity";
import { toSearchText } from "@/modules/crm/normalize";
import { clientMessageId as clientMessageIdSchema, messageBody, visitorName } from "@/modules/messaging/body";
import {
  appendMessageInTx,
  findStartMessage,
  messagesAfter,
  openConversationInTx,
  type MessageView,
} from "@/modules/messaging/conversations";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { isMissingParent } from "@/shared/db/errors";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { logger } from "@/shared/logging/logger";
import { redis } from "@/shared/redis/client";
import { checkRateLimit } from "@/shared/security/rate-limit";

/**
 * The workspace a public chat page belongs to, resolved from its slug. This is the one place where the
 * workspace does not come from a signed-in session, so it is a distinct type: it has no userId/role and
 * cannot be passed where a WorkspaceContext is expected. Only the functions in this file accept it.
 */
export type PublicChatScope = { readonly kind: "public-chat"; workspaceId: string; workspaceName: string };

/** 90 days, in seconds. The cookie is re-sent on every page visit, so an active visitor never expires. */
export const VISITOR_COOKIE_MAX_AGE = 7776000;
const TOKEN_MAX_IDLE_MS = VISITOR_COOKIE_MAX_AGE * 1000;
const LAST_USED_WRITE_EVERY_MS = 24 * 60 * 60 * 1000;
/** How long a "start" can be retried with the same clientMessageId after its response was lost. */
const START_RETRY_WINDOW_MS = 10 * 60 * 1000;

const LIMITS = {
  startPerIp: { limit: 20, windowSec: 3600 },
  startPerWorkspace: { limit: 500, windowSec: 86400 },
  sendPerVisitor: { limit: 20, windowSec: 60 },
  readPerVisitor: { limit: 60, windowSec: 60 },
} as const;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Per-workspace cookie name: "wc_" + 12 hex chars of sha256(workspaceId), so the id itself is not exposed. */
export function visitorCookieName(workspaceId: string): string {
  return `wc_${sha256(workspaceId).slice(0, 12)}`;
}

/**
 * The Set-Cookie value for a visitor token: HttpOnly (scripts cannot read it), SameSite=Lax, 90 days,
 * Secure in production. Re-sent on every page visit so an active visitor's cookie never runs out.
 */
export function visitorSetCookie(workspaceId: string, token: string): string {
  const parts = [`${visitorCookieName(workspaceId)}=${token}`, "Path=/", `Max-Age=${VISITOR_COOKIE_MAX_AGE}`, "HttpOnly", "SameSite=Lax"];
  if (env.NODE_ENV === "production") parts.push("Secure");
  return parts.join("; ");
}

function parse<T>(schema: z.ZodType<T, unknown>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}

/** null when the slug is unknown or the workspace has Web Chat off (callers answer both with the same 404). */
export async function resolvePublicChat(slug: string): Promise<PublicChatScope | null> {
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 100) return null;
  const org = await prisma.organization.findUnique({
    where: { slug },
    select: { id: true, name: true, webChatEnabled: true },
  });
  if (!org?.webChatEnabled) return null;
  return { kind: "public-chat", workspaceId: org.id, workspaceName: org.name };
}

// ───────────────────────────── Rate limits ─────────────────────────────

async function enforce(
  scope: PublicChatScope,
  name: keyof typeof LIMITS,
  key: string,
): Promise<void> {
  const result = await checkRateLimit(key, LIMITS[name]);
  if (result.allowed) return;
  logger.warn({ workspaceId: scope.workspaceId, limit: name }, "web chat rate limit reached");
  if (name === "startPerWorkspace") {
    // One audit entry per limit window: the first request over the cap claims the flag.
    const first = await redis.set(`webchat:daily-audit:${scope.workspaceId}`, "1", "EX", result.retryAfterSec, "NX");
    if (first === "OK") {
      await recordAudit({
        workspaceId: scope.workspaceId,
        actorType: "SYSTEM",
        action: "webchat.daily_limit_reached",
        entityType: "Workspace",
        entityId: scope.workspaceId,
        metadata: { limit: LIMITS.startPerWorkspace.limit },
      });
    }
  }
  throw new AppError("RATE_LIMITED", String(result.retryAfterSec));
}

// ───────────────────────────── Visitor identity ─────────────────────────────

type Visitor = { identityId: string; contactId: string };

/**
 * The visitor a token belongs to in this workspace, or null when the token is unknown, forged, from
 * another workspace, or unused for 90 days. A valid use moves lastUsedAt, at most once per 24 h.
 */
async function findVisitor(scope: PublicChatScope, token: string | null): Promise<Visitor | null> {
  if (typeof token !== "string" || token.length === 0 || token.length > 128) return null;
  const db = scopedDb(scope);
  const identity = await db.contactIdentity.findFirst({
    where: { kind: "WEB_VISITOR", value: sha256(token) },
    select: { id: true, contactId: true, lastUsedAt: true },
  });
  if (!identity?.lastUsedAt) return null;

  const idleMs = Date.now() - identity.lastUsedAt.getTime();
  if (idleMs > TOKEN_MAX_IDLE_MS) return null;
  if (idleMs > LAST_USED_WRITE_EVERY_MS) {
    await db.contactIdentity.updateMany({ where: { id: identity.id }, data: { lastUsedAt: new Date() } });
  }
  return { identityId: identity.id, contactId: identity.contactId };
}

async function requireVisitor(scope: PublicChatScope, token: string | null): Promise<Visitor> {
  const visitor = await findVisitor(scope, token);
  if (!visitor) throw new AppError("NOT_FOUND");
  return visitor;
}

async function appendInbound(
  tx: Tx,
  contactId: string,
  input: { clientMessageId: string; body: string },
): Promise<MessageView> {
  const { conversationId } = await openConversationInTx(tx, { contactId, channel: "WEB_CHAT" });
  return appendMessageInTx(tx, conversationId, {
    direction: "INBOUND",
    senderType: "CONTACT",
    body: input.body,
    clientMessageId: input.clientMessageId,
    status: "RECEIVED",
  });
}

// ───────────────────────────── Visitor commands ─────────────────────────────

/** Whether the token belongs to a live visitor of this workspace (the page shows the chat, else the start form). */
export async function hasVisitorChat(scope: PublicChatScope, token: string | null): Promise<boolean> {
  return (await findVisitor(scope, token)) !== null;
}

/**
 * The visitor's first message. A valid token just adds the message to its conversation (no new customer,
 * start limits untouched). Otherwise a new customer, identity, conversation and the message are created
 * together: there is never a customer without a message. Returns the token to set as the cookie.
 */
export async function startVisitorChat(
  scope: PublicChatScope,
  input: { token: string | null; name: string; clientMessageId: string; body: string; ip: string },
): Promise<{ token: string; message: MessageView; created: boolean }> {
  const name = parse(visitorName, input.name);
  const body = parse(messageBody, input.body);
  const clientMessageId = parse(clientMessageIdSchema, input.clientMessageId);

  const existing = await findVisitor(scope, input.token);
  if (existing && input.token) {
    const message = await postAs(scope, existing, { clientMessageId, body });
    return { token: input.token, message, created: false };
  }

  // A retry whose first attempt was stored but whose response (and cookie) never arrived: hand the same
  // visitor a fresh token instead of creating a second customer. Only the sender knows a clientMessageId
  // (neither side is shown the other's), it is a random UUID, and the window is short.
  const retried = await findStartMessage(scopedDb(scope), clientMessageId, new Date(Date.now() - START_RETRY_WINDOW_MS));
  if (retried) {
    const token = randomBytes(32).toString("base64url");
    await scopedDb(scope).contactIdentity.updateMany({
      where: { contactId: retried.contactId, kind: "WEB_VISITOR" },
      data: { value: sha256(token), lastUsedAt: new Date() },
    });
    return { token, message: retried.message, created: false };
  }

  // Without a trusted client IP every visitor shares "unknown": keep that bucket per workspace, or one
  // workspace's flood would stop new chats on every workspace for an hour.
  const ipKey = input.ip === "unknown" ? `unknown:${scope.workspaceId}` : input.ip;
  await enforce(scope, "startPerIp", `webchat:start-ip:${ipKey}`);
  await enforce(scope, "startPerWorkspace", `webchat:start-ws:${scope.workspaceId}`);

  const token = randomBytes(32).toString("base64url");
  const message = await scopedDb(scope).$transaction(async (tx) => {
    const contact = await tx.contact.create({
      data: { workspaceId: scope.workspaceId, displayName: name, searchText: toSearchText(name) },
      select: { id: true },
    });
    await tx.contactIdentity.create({
      data: {
        workspaceId: scope.workspaceId,
        contactId: contact.id,
        kind: "WEB_VISITOR",
        source: "WEB_CHAT",
        value: sha256(token),
        verified: false,
        lastUsedAt: new Date(),
      },
    });
    await recordActivity(tx, { contactId: contact.id, type: "CONTACT_CREATED", actor: { type: "SYSTEM" } });
    return appendInbound(tx, contact.id, { clientMessageId, body });
  });
  scheduleAgentTurn(scope.workspaceId, message.id); // after commit; the agent answers once the response is sent
  return { token, message, created: true };
}

async function postAs(
  scope: PublicChatScope,
  visitor: Visitor,
  input: { clientMessageId: string; body: string },
): Promise<MessageView> {
  await enforce(scope, "sendPerVisitor", `webchat:send:${visitor.identityId}`);
  const message = await scopedDb(scope)
    .$transaction((tx) => appendInbound(tx, visitor.contactId, input))
    .catch((error: unknown) => {
      // The customer was deleted after the token was checked (crm/erase.ts): the same answer as an unknown token.
      throw isMissingParent(error) ? new AppError("NOT_FOUND") : error;
    });
  // After commit. A retried send returns the stored message and schedules again; one run per message holds.
  scheduleAgentTurn(scope.workspaceId, message.id);
  return message;
}

/** A further message from a visitor. Invalid token → NOT_FOUND; 20 per minute per visitor. */
export async function postVisitorMessage(
  scope: PublicChatScope,
  token: string,
  input: { clientMessageId: string; body: string },
): Promise<MessageView> {
  const body = parse(messageBody, input.body);
  const clientMessageId = parse(clientMessageIdSchema, input.clientMessageId);
  const visitor = await requireVisitor(scope, token);
  return postAs(scope, visitor, { clientMessageId, body });
}

/**
 * The visitor's messages after `after`. Staff replies carry the workspace name, never a staff name.
 * Invalid token → NOT_FOUND; 60 reads per minute per visitor.
 */
export async function visitorMessages(
  scope: PublicChatScope,
  token: string,
  after: number,
): Promise<{ messages: MessageView[]; lastSeq: number }> {
  return readVisitorMessages(scope, token, () => after);
}

/**
 * The newest 100 messages (oldest first) for opening the chat page, so a long conversation shows its latest
 * replies and the returned lastSeq matches the last message on screen (polling continues from there).
 */
export async function visitorLatestMessages(
  scope: PublicChatScope,
  token: string,
): Promise<{ messages: MessageView[]; lastSeq: number }> {
  return readVisitorMessages(scope, token, (lastSeq) => Math.max(lastSeq - LATEST_TAKE, 0));
}

const LATEST_TAKE = 100;

async function readVisitorMessages(
  scope: PublicChatScope,
  token: string,
  afterFor: (lastSeq: number) => number,
): Promise<{ messages: MessageView[]; lastSeq: number }> {
  const visitor = await requireVisitor(scope, token);
  await enforce(scope, "readPerVisitor", `webchat:read:${visitor.identityId}`);

  const db = scopedDb(scope);
  const conversation = await db.conversation.findFirst({
    where: { contactId: visitor.contactId, channel: "WEB_CHAT" },
    select: { id: true, lastSeq: true },
  });
  if (!conversation) throw new AppError("NOT_FOUND");

  const page = await messagesAfter(db, conversation.id, afterFor(conversation.lastSeq), LATEST_TAKE);
  return {
    lastSeq: page.lastSeq,
    messages: page.messages.map((m) => ({
      ...m,
      senderName: m.direction === "OUTBOUND" ? scope.workspaceName : null,
      clientMessageId: m.direction === "INBOUND" ? m.clientMessageId : null, // only the visitor's own
    })),
  };
}
