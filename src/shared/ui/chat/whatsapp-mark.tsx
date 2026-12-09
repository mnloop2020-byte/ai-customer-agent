"use client";

import { MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/shared/ui/cn";

/** Marks a WhatsApp conversation (a generic chat-bubble icon in green, not Meta's logo), labelled for screen readers. */
export function WhatsAppMark({ className }: { className?: string }) {
  const t = useTranslations("conversation");
  return (
    <span role="img" aria-label={t("channel_WHATSAPP")} title={t("channel_WHATSAPP")} className={cn("inline-flex shrink-0", className)}>
      <MessageCircle aria-hidden className="size-full text-success" />
    </span>
  );
}
