"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/shared/errors/action-result";

/**
 * Runs a CRM server action in a transition: shows a translated toast on failure and calls onOk on success.
 * The actions revalidate the customer pages, so the page re-renders with fresh data by itself.
 */
export function useCrmAction() {
  const t = useTranslations();
  const [pending, startTransition] = useTransition();
  function run(action: () => Promise<ActionResult>, onOk?: () => void) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) onOk?.();
      else toast.error(t(`errors.${result.code}`));
    });
  }
  return { pending, run };
}

/** "2026-11-26T14:30" for <input type="datetime-local"> in the browser's time zone. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
