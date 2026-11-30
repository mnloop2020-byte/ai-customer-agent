import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import type { Locale } from "@/shared/i18n/config";

// Fixed customer-facing texts used when the model's reply cannot be sent (blocked by the guard, or the
// provider failed). They contain no numbers, so they can never carry an invented fact.

const copy: Record<Locale, (typeof ar)["agentReplies"]> = { ar: ar.agentReplies, en: en.agentReplies };

export function fixedReply(locale: Locale, key: "guardBlocked" | "failed"): string {
  return copy[locale][key];
}
