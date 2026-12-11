"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useEffect, useRef } from "react";
import type { ConversationChannel } from "@/generated/prisma/enums";
import { DeliveryTicks } from "@/shared/ui/chat/delivery-ticks";
import type { ChatMessage, MediaView } from "@/shared/ui/chat/polling";
import { cn } from "@/shared/ui/cn";

/**
 * A conversation as bubbles. Bodies are plain text inside <bdi> (never HTML; mixed Arabic/English keeps its
 * own direction). The viewer's own messages sit on the end side. Each bubble shows its sender and time.
 * Scrolls its scrollable parent (not the page) to the newest message when one arrives.
 * WhatsApp (staff): our messages carry delivery ticks; a voice note, image… shows its kind and caption; a
 * stored image shows as a thumbnail (opens full size) and a voice note as a player with its automatic
 * transcript (Part 3d); `onRetryFailed` adds "retry" to a staff message that was not sent.
 */
export function MessageList({
  messages,
  own,
  ownLabel,
  aiLabel,
  onRetry,
  channel,
  onRetryFailed,
  className,
}: {
  messages: ChatMessage[];
  /** Which direction is "mine": INBOUND for the visitor, OUTBOUND for staff. */
  own: "INBOUND" | "OUTBOUND";
  /** Shown as the sender of the viewer's own messages when they have no name (e.g. "You"). */
  ownLabel: string;
  /** Staff screen: AI replies are labelled with this (and their sources) instead of looking like a staff reply. */
  aiLabel?: string;
  onRetry: (clientMessageId: string) => void;
  /** Staff screen: WhatsApp shows delivery ticks on outbound messages. */
  channel?: ConversationChannel;
  /** Staff screen, WhatsApp window open: resend a stored staff message that failed. */
  onRetryFailed?: (messageId: string) => void;
  className?: string;
}) {
  const t = useTranslations("chat");
  const format = useFormatter();
  const list = useRef<HTMLOListElement>(null);
  const count = messages.length;

  /** "اليوم" / "أمس" / a date, in the viewer's local time like the message times. */
  const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const dayLabel = (d: Date) => {
    const today = new Date();
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (dayKey(d) === dayKey(today)) return t("today");
    if (dayKey(d) === dayKey(yesterday)) return t("yesterday");
    return format.dateTime(d, { day: "numeric", month: "long", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
  };

  useEffect(() => {
    const box = list.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [count]);

  return (
    <ol ref={list} className={cn("flex flex-col gap-3", className)} aria-live="polite" aria-relevant="additions">
      {messages.map((m, i) => {
        const newDay = i === 0 || dayKey(messages[i - 1].createdAt) !== dayKey(m.createdAt);
        const mine = m.pending || m.failed || m.direction === own;
        const agent = Boolean(aiLabel) && m.senderType === "AI";
        const sender = agent ? aiLabel : mine ? (own === "INBOUND" ? ownLabel : (m.senderName ?? ownLabel)) : (m.senderName ?? "");
        const ticks = channel === "WHATSAPP" && m.direction === "OUTBOUND" && !m.pending && !m.failed;
        const notSent = ticks && m.status === "FAILED";
        return (
          <Fragment key={m.id}>
          {newDay && (
            <li role="presentation" className="self-center rounded-full bg-black/5 px-3 py-0.5 text-[11px] font-medium text-muted-foreground">
              {dayLabel(m.createdAt)}
            </li>
          )}
          <li className={cn("flex max-w-[85%] flex-col gap-1", mine ? "items-end self-end" : "items-start self-start")}>
            <div
              className={cn(
                "rounded-[18px] px-3.5 py-2 text-sm leading-6 whitespace-pre-wrap break-words",
                // Staff screen: the agent in night blue, staff in soft indigo, the customer in white.
                agent
                  ? "rounded-se-md bg-night text-night-ink"
                  : aiLabel
                    ? mine
                      ? "rounded-se-md bg-accent text-foreground"
                      : "rounded-ss-md border border-black/6 bg-white text-foreground"
                    : mine
                      ? "bg-primary text-primary-foreground"
                      : "bg-black/5 text-foreground",
                m.pending && "opacity-70",
                (m.failed || notSent) && "bg-destructive/10 text-destructive",
              )}
            >
              {m.contentType !== "TEXT" && <span className="block font-medium">{t(`contentType.${m.contentType}`)}</span>}
              {m.media && <MediaBody id={m.id} kind={m.contentType} media={m.media} />}
              {(m.contentType === "TEXT" || m.body) && <bdi>{m.body}</bdi>}
            </div>
            <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              {sender && <bdi>{sender}</bdi>}
              {m.pending ? (
                <span>{t("sending")}</span>
              ) : m.failed ? (
                <>
                  <span className="text-destructive">{t("failed")}</span>
                  <button
                    type="button"
                    className="font-medium text-primary hover:underline"
                    onClick={() => m.clientMessageId && onRetry(m.clientMessageId)}
                  >
                    {t("retry")}
                  </button>
                </>
              ) : (
                <>
                  <time dateTime={m.createdAt.toISOString()}>{format.dateTime(m.createdAt, { hour: "numeric", minute: "2-digit" })}</time>
                  {ticks && <DeliveryTicks status={m.status} />}
                  {notSent && m.senderType === "USER" && onRetryFailed && (
                    <button type="button" className="font-medium text-primary hover:underline" onClick={() => onRetryFailed(m.id)}>
                      {t("retry")}
                    </button>
                  )}
                </>
              )}
            </div>
            {agent && m.sources && m.sources.length > 0 && (
              <p className="px-1 text-xs text-muted-foreground">
                {t("sources", { titles: m.sources.map((s) => `\u2068${s}\u2069`).join(" · ") })}
              </p>
            )}
          </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/** A customer's image or voice note (staff): the file from /api/media, its transcript, or why it is missing. */
function MediaBody({ id, kind, media }: { id: string; kind: ChatMessage["contentType"]; media: MediaView }) {
  const t = useTranslations("chat.media");
  const src = `/api/media/${encodeURIComponent(id)}`;
  const note = (text: string) => <span className="block text-xs opacity-75">{text}</span>;

  if (media.status === "PENDING") return note(t("downloading"));
  if (media.status !== "STORED") return note(t("failed"));
  if (kind === "IMAGE") {
    return (
      <a href={src} target="_blank" rel="noopener noreferrer" className="my-1 block" aria-label={t("openImage")}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private, authenticated file; next/image would proxy it */}
        <img src={src} alt="" loading="lazy" className="max-h-60 max-w-60 rounded-lg object-cover" />
      </a>
    );
  }
  return (
    <span className="my-1 flex flex-col gap-1">
      <audio controls preload="none" src={src} className="h-9 max-w-64" />
      {media.transcriptStatus === "PENDING" && note(t("transcribing"))}
      {media.transcriptStatus === "DONE" && media.transcript && (
        <>
          <bdi>{media.transcript}</bdi>
          {note(`✎ ${t("autoTranscript")}`)}
        </>
      )}
    </span>
  );
}
