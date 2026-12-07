"use client";

import { Check, CheckCheck, Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { MessageStatus } from "@/generated/prisma/enums";
import { cn } from "@/shared/ui/cn";

const ICON = { PENDING: Clock, SENT: Check, DELIVERED: CheckCheck, READ: CheckCheck } as const;

/**
 * Where one of our WhatsApp messages is, as on the customer's phone: a clock while waiting to be sent, ✓ sent,
 * ✓✓ grey delivered, ✓✓ blue read, red "not sent". Each state has a label for screen readers (the icons are
 * hidden). A customer's own message (RECEIVED) shows nothing.
 */
export function DeliveryTicks({ status, className }: { status: MessageStatus; className?: string }) {
  const t = useTranslations("chat.ticks");
  if (status === "RECEIVED") return null;
  if (status === "FAILED") {
    return (
      <span data-tick="FAILED" className={cn("font-medium text-destructive", className)}>
        {t("FAILED")}
      </span>
    );
  }
  const Icon = ICON[status];
  return (
    <span data-tick={status} role="img" aria-label={t(status)} title={t(status)} className={cn("inline-flex", className)}>
      <Icon aria-hidden className={cn("size-3.5", status === "READ" ? "text-read" : "text-muted-foreground")} />
    </span>
  );
}
