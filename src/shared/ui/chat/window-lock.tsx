"use client";

import { Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { ConversationChannel } from "@/generated/prisma/enums";

/**
 * WhatsApp only: true once `windowOpenUntil` (ISO, from the server) has passed, or when the customer never
 * wrote (null). Web Chat has no window.
 */
export function isWindowClosed(channel: ConversationChannel, windowOpenUntil: string | null, now: Date): boolean {
  if (channel !== "WHATSAPP") return false;
  return windowOpenUntil === null || now.getTime() >= Date.parse(windowOpenUntil);
}

/** The reply box, or — when the WhatsApp window has closed — the reason staff cannot reply now. */
export function ComposerGate({
  channel,
  windowOpenUntil,
  now,
  children,
}: {
  channel: ConversationChannel;
  windowOpenUntil: string | null;
  now: Date;
  children: ReactNode;
}) {
  const t = useTranslations("conversation");
  if (!isWindowClosed(channel, windowOpenUntil, now)) return <>{children}</>;
  return (
    <p role="status" className="mt-2.5 flex items-start gap-2 rounded-lg border border-black/7 bg-white px-3 py-2.5 text-sm text-ink-2">
      <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
      {t("windowClosed")}
    </p>
  );
}
