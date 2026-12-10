import { isOpenAt } from "@/modules/agent/hours";
import { loadScheduleInTx } from "@/modules/agent/settings";
import { env } from "@/shared/config/env";
import { prisma } from "@/shared/db/client";
import { scopedDb } from "@/shared/db/scoped";
import { sendEmail } from "@/shared/email/send";
import { alertTemplate } from "@/shared/email/templates";
import { DEFAULT_LOCALE, isLocale } from "@/shared/i18n/config";
import { logger } from "@/shared/logging/logger";
import { alertText, reasonText, type AlertReason } from "./content";
import { settingsForMembers } from "./preferences";
import { defaultPushSender, type PushPayload, type PushSender } from "./push";

// The single entry point for sending an alert (spec §5.9 rule 4): callers decide *whether* to alert
// (considerAlert), notify() decides *how*. Moving to an outbox + worker later changes only this file.

export type Alert = { workspaceId: string; conversationId: string; contactName: string; reason: AlertReason };
export type NotifyDeps = { push?: PushSender | null; now?: () => Date };
export type NotifyCounts = { push: number; email: number; failed: number };

const PUSH_TTL_SECONDS = 3600; // an alert older than an hour is not useful
const TWO_PULSES = [200, 150, 200];

type Outcome =
  | { channel: "email"; memberId: string; ok: boolean }
  | { channel: "push"; memberId: string; subscriptionId: string; ok: boolean; gone: boolean; status: number | null };

/**
 * Sends one alert to every current member of the workspace: email when their setting allows it, Push to each of
 * their devices (silent or two vibrations outside opening hours, per their setting). Recipients are read now, so
 * a removed member gets nothing. Sends run in parallel; one failure does not stop the others. Never throws.
 * Logs carry ids, channels and counts only.
 */
export async function notify(alert: Alert, deps: NotifyDeps = {}): Promise<NotifyCounts> {
  const counts: NotifyCounts = { push: 0, email: 0, failed: 0 };
  const ids = { workspaceId: alert.workspaceId, conversationId: alert.conversationId };
  try {
    const push = deps.push === undefined ? defaultPushSender() : deps.push;
    const now = (deps.now ?? (() => new Date()))();
    const db = scopedDb({ workspaceId: alert.workspaceId });

    const workspace = await prisma.organization.findUnique({
      where: { id: alert.workspaceId },
      select: { name: true, timezone: true },
    });
    if (!workspace) return counts;
    const members = await prisma.member.findMany({
      where: { organizationId: alert.workspaceId },
      select: { id: true, role: true, user: { select: { email: true, locale: true } } },
    });
    const [settings, schedule, subscriptions] = await Promise.all([
      settingsForMembers(alert.workspaceId, members.map((m) => ({ memberId: m.id, role: m.role }))),
      loadScheduleInTx(db, alert.workspaceId, now),
      push
        ? db.pushSubscription.findMany({
            where: { memberId: { in: members.map((m) => m.id) } },
            select: { id: true, memberId: true, endpoint: true, p256dh: true, auth: true },
          })
        : Promise.resolve([]),
    ]);
    const open = isOpenAt(schedule, now); // holidays count as closed (Part 4c); no closing margin for alerts
    const path = `/open/${alert.workspaceId}/${alert.conversationId}`;

    const sends: Array<Promise<Outcome>> = [];
    for (const member of members) {
      const locale = isLocale(member.user.locale) ? member.user.locale : DEFAULT_LOCALE;
      const mine = settings.get(member.id)!;

      if (mine.emailEnabled) {
        const mail = alertTemplate(locale, {
          workspaceName: workspace.name,
          contactName: alert.contactName,
          reasonText: reasonText(locale, alert.reason),
          url: `${env.BETTER_AUTH_URL}${path}`,
          settingsUrl: `${env.BETTER_AUTH_URL}/settings/notifications`,
        });
        sends.push(
          sendEmail({ to: member.user.email, ...mail }).then(
            () => ({ channel: "email", memberId: member.id, ok: true }),
            () => ({ channel: "email", memberId: member.id, ok: false }),
          ),
        );
      }

      if (!push) continue;
      const text = alertText(locale, { workspaceName: workspace.name, contactName: alert.contactName, reason: alert.reason });
      const silent = !open && mine.outsideHours === "SILENT";
      const payload: PushPayload = { ...text, url: path, tag: alert.conversationId, silent };
      if (!open && mine.outsideHours === "VIBRATE") payload.vibrate = TWO_PULSES;
      const opts = { urgency: silent ? "normal" : "high", ttl: PUSH_TTL_SECONDS } as const;

      for (const sub of subscriptions.filter((s) => s.memberId === member.id)) {
        sends.push(
          push.send(sub, payload, opts).then(
            (r) => ({ channel: "push", memberId: member.id, subscriptionId: sub.id, ...(r.ok ? { ok: true, gone: false, status: null } : r) }),
            () => ({ channel: "push", memberId: member.id, subscriptionId: sub.id, ok: false, gone: false, status: null }),
          ),
        );
      }
    }

    const outcomes = await Promise.all(sends); // each send already turned its failure into an outcome
    const delivered = outcomes.flatMap((o) => (o.channel === "push" && o.ok ? [o.subscriptionId] : []));
    const gone = outcomes.flatMap((o) => (o.channel === "push" && o.gone ? [o.subscriptionId] : []));
    if (delivered.length > 0) {
      await db.pushSubscription.updateMany({ where: { id: { in: delivered } }, data: { lastSuccessAt: now } });
    }
    if (gone.length > 0) await db.pushSubscription.deleteMany({ where: { id: { in: gone } } });

    for (const o of outcomes) {
      if (o.ok) {
        counts[o.channel] += 1;
        continue;
      }
      counts.failed += 1;
      const outcome = o.channel === "push" && o.gone ? "removed" : `failed:${o.channel === "push" ? (o.status ?? "network") : "send"}`;
      logger.warn({ ...ids, memberId: o.memberId, channel: o.channel, outcome }, "alert channel failed");
    }
    // `email` is a key the logger censors: the count is logged as emailCount.
    const { email: emailCount, ...rest } = counts;
    logger.info({ ...ids, reason: alert.reason, recipients: members.length, ...rest, emailCount, removed: gone.length }, "alert sent");
    return counts;
  } catch (error) {
    logger.error({ ...ids, errName: error instanceof Error ? error.name : typeof error }, "alert failed");
    return { push: 0, email: 0, failed: 0 };
  }
}
