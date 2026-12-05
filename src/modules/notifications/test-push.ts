import { requireWorkspaceContext } from "@/modules/workspaces/context";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { AppError } from "@/shared/errors/app-error";
import { DEFAULT_LOCALE, isLocale } from "@/shared/i18n/config";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import { checkRateLimit } from "@/shared/security/rate-limit";
import { validatePushEndpoint } from "./endpoint";
import { myMember } from "./member";
import { defaultPushSender, type PushSender } from "./push";

// "Send test" on the settings page (spec §5.4): one Push to this device, which must be the member's own
// subscription in the active workspace. 5 per minute per member.

const TEST_LIMIT = { limit: 5, windowSec: 60 };
const TEST_TEXT = { ar: ar.notifications.test, en: en.notifications.test };

/**
 * Not the member's device here → NOT_FOUND; over the limit → RATE_LIMITED; Push not configured → VALIDATION.
 * A device the push service no longer knows (404/410) is removed; `delivered` says whether the service accepted it.
 */
export async function sendTestPush(
  headers: Headers,
  endpoint: string,
  deps: { push?: PushSender | null } = {},
): Promise<{ delivered: boolean }> {
  if (typeof endpoint !== "string") throw new AppError("VALIDATION");
  validatePushEndpoint(endpoint);
  const push = deps.push === undefined ? defaultPushSender() : deps.push;
  if (!push) throw new AppError("VALIDATION");

  const ctx = await requireWorkspaceContext(headers);
  const member = await myMember(ctx);
  if (!(await checkRateLimit(`push-test:${member.id}`, TEST_LIMIT)).allowed) throw new AppError("RATE_LIMITED");

  const db = scopedDb(ctx);
  const sub = await db.pushSubscription.findFirst({
    where: { endpoint, memberId: member.id },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (!sub) throw new AppError("NOT_FOUND");

  const [workspace, user] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: ctx.workspaceId }, select: { name: true } }),
    prisma.user.findUniqueOrThrow({ where: { id: ctx.userId }, select: { locale: true } }),
  ]);
  const locale = isLocale(user.locale) ? user.locale : DEFAULT_LOCALE;
  const result = await push.send(
    sub,
    { title: workspace.name, body: TEST_TEXT[locale], url: "/settings/notifications", tag: "test", silent: false },
    { urgency: "high", ttl: 60 },
  );
  if (result.ok) {
    await db.pushSubscription.updateMany({ where: { id: sub.id }, data: { lastSuccessAt: new Date() } });
  } else if (result.gone) {
    await db.pushSubscription.deleteMany({ where: { id: sub.id } });
  }
  return { delivered: result.ok };
}
