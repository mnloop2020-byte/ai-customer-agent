"use client";

import { Clock3, Moon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { InboxItem } from "@/modules/inbox/list";
import { WhatsAppMark } from "@/shared/ui/chat/whatsapp-mark";
import { cn } from "@/shared/ui/cn";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * One conversation in the list: name and time on top; the last message and ONE status below. The status is the
 * most important of: needs you (pinned) → not replied → the unread count. "Arrived after hours" (Part 4c) and
 * "window expired" are small icons by the time, with their meaning in a tooltip and for screen readers.
 * `open`: the conversation shown in the pane (highlighted, and its unread count is not shown).
 */
export function InboxRow({ item, href, open, now }: { item: InboxItem; href: string; open: boolean; now: Date }) {
  const t = useTranslations();
  const format = useFormatter();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const when = item.preview?.at ?? item.lastMessageAt;
  const time = sameDay(when, now)
    ? format.dateTime(when, { hour: "numeric", minute: "2-digit" })
    : sameDay(when, yesterday)
      ? t("chat.yesterday")
      : format.dateTime(when, { day: "numeric", month: "short", ...(when.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  const unread = open ? 0 : item.unreadCount;
  const prefix =
    item.preview?.senderType === "USER" ? t("inbox.previewYou") : item.preview?.senderType === "AI" ? t("inbox.previewAgent") : null;
  const notReplied = item.awaitingReply && !item.needsHuman;

  return (
    <li className="px-2">
      <Link
        href={href}
        prefetch={false}
        scroll={false}
        aria-current={open ? "page" : undefined}
        className={cn(
          "relative flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          open ? "bg-[#eceefa]" : "hover:bg-canvas",
        )}
      >
        <CustomerAvatar id={item.contactId} name={item.contactName} className="size-11 text-[15px]" />
        {/* minmax(0, 1fr): an auto column would grow to the full nowrap preview and push the row past the list. */}
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-0.5">
          <div className="flex items-center gap-1.5">
            <span className={cn("min-w-0 flex-1 truncate text-[14.5px]", unread > 0 || item.needsHuman ? "font-semibold" : "font-medium")}>
              <bdi>{item.contactName}</bdi>
            </span>
            {item.arrivedClosed && (
              <span title={t("inbox.arrivedClosedHint")} className="shrink-0 text-ink-2">
                <Moon aria-hidden className="size-3.5" strokeWidth={2} />
                <span className="sr-only">{t("inbox.arrivedClosed")}</span>
              </span>
            )}
            {item.windowExpired && (
              <span title={t("inbox.windowExpiredHint")} className="shrink-0 text-ink-2">
                <Clock3 aria-hidden className="size-3.5" strokeWidth={2} />
                <span className="sr-only">{t("inbox.windowExpired")}</span>
              </span>
            )}
            <span className={cn("shrink-0 text-[11.5px] tabular-nums", unread > 0 ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {time}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {item.channel === "WHATSAPP" && <WhatsAppMark className="size-3.5 shrink-0" />}
            <p className={cn("min-w-0 flex-1 truncate text-[13px]", unread > 0 ? "text-foreground" : "text-muted-foreground")}>
              {prefix && <span className="font-medium">{prefix} </span>}
              {item.preview && <bdi>{item.preview.body}</bdi>}
            </p>
            {item.needsHuman ? (
              <span className="shrink-0 rounded-full bg-attention-soft px-2 py-0.5 text-[11px] font-semibold text-attention">
                {t("inbox.needsYou")}
                <span className="sr-only"> · {t("inbox.pinned")}</span>
              </span>
            ) : notReplied ? (
              <span title={t("inbox.notRepliedHint")} className="shrink-0 text-[11px] font-medium text-muted-foreground">
                {t("inbox.notReplied")}
              </span>
            ) : null}
            {unread > 0 && (
              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-night px-1.5 text-[11px] font-bold text-night-ink tabular-nums">
                <span aria-hidden>{format.number(unread)}</span>
                <span className="sr-only">{t("inbox.unread", { count: unread })}</span>
              </span>
            )}
          </div>
        </div>
      </Link>
    </li>
  );
}
