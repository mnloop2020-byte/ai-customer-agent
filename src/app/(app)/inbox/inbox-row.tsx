"use client";

import { Pin } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import type { InboxItem } from "@/modules/inbox/list";
import { WhatsAppMark } from "@/shared/ui/chat/whatsapp-mark";
import { cn } from "@/shared/ui/cn";
import { CustomerAvatar } from "@/shared/ui/crm/customer-avatar";

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * One conversation in the list, WhatsApp style: name and time on top; the last message, the "not replied"
 * mark and the green unread count below. Needs-human rows carry the orange tag and a pin; Part 4c adds
 * «وصل خارج الدوام» (flagged while closed) and «انتهت المهلة» (WhatsApp window closed).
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

  return (
    <li>
      <Link
        href={href}
        prefetch={false}
        scroll={false}
        aria-current={open ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 border-b border-black/5 px-3.5 py-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          open ? "bg-accent" : "hover:bg-white/70",
        )}
      >
        <CustomerAvatar id={item.contactId} name={item.contactName} className="size-11 text-sm" />
        {/* minmax(0, 1fr): an auto column would grow to the full nowrap preview and push the row past the list. */}
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
          <div className="flex items-baseline gap-2">
            {item.channel === "WHATSAPP" && <WhatsAppMark className="size-3.5 self-center" />}
            <span className={cn("min-w-0 flex-1 truncate text-[15px]", unread > 0 ? "font-semibold" : "font-medium")}>
              <bdi>{item.contactName}</bdi>
            </span>
            <span className={cn("shrink-0 text-xs tabular-nums", unread > 0 ? "font-semibold text-success" : "text-muted-foreground")}>
              {time}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <p className={cn("min-w-0 flex-1 truncate text-[13px]", unread > 0 ? "text-foreground" : "text-muted-foreground")}>
              {prefix && <span className="font-medium">{prefix} </span>}
              {item.preview && <bdi>{item.preview.body}</bdi>}
            </p>
            {item.needsHuman && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-attention-soft px-2 py-0.5 text-[11px] font-semibold text-attention">
                <Pin aria-hidden className="size-3" />
                {t("inbox.needsYou")}
                <span className="sr-only"> · {t("inbox.pinned")}</span>
              </span>
            )}
            {item.arrivedClosed && (
              <span title={t("inbox.arrivedClosedHint")} className="shrink-0 rounded-full bg-black/6 px-2 py-0.5 text-[11px] font-medium text-ink-2">
                {t("inbox.arrivedClosed")}
              </span>
            )}
            {item.windowExpired && (
              <span title={t("inbox.windowExpiredHint")} className="shrink-0 rounded-full bg-black/6 px-2 py-0.5 text-[11px] font-medium text-ink-2">
                {t("inbox.windowExpired")}
              </span>
            )}
            {item.awaitingReply && !item.needsHuman && (
              <span title={t("inbox.notRepliedHint")} className="shrink-0 rounded-full bg-black/6 px-2 py-0.5 text-[11px] font-medium text-ink-2">
                {t("inbox.notReplied")}
              </span>
            )}
            {unread > 0 && (
              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-success px-1.5 text-[11px] font-bold text-white tabular-nums">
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
