import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import type { Locale } from "@/shared/i18n/config";

// Fixed customer-facing texts used when the model's reply cannot be sent (blocked by the guard, or the
// provider failed), or when no model is asked (a WhatsApp voice note or image without text, or the reassurance after a hand-off). They contain
// no numbers, so they can never carry an invented fact.

const copy: Record<Locale, (typeof ar)["agentReplies"]> = { ar: ar.agentReplies, en: en.agentReplies };

export function fixedReply(locale: Locale, key: "guardBlocked" | "failed" | "askToWrite" | "nonTextHandoff" | "stillWaiting"): string {
  return copy[locale][key];
}

/** The out-of-hours texts (Part 4c), used by agent/closed.ts. */
export function closedCopy(locale: Locale): (typeof ar)["agentReplies"]["closed"] {
  return copy[locale].closed;
}

/** The code-written line appended to a recorded appointment request (agent/closed.ts appointmentLine). */
export function appointmentCopy(locale: Locale): (typeof ar)["agentReplies"]["appointment"] {
  return copy[locale].appointment;
}

/** Handoff summaries written by code, not by the model (in the business default language). */
export function summaryText(locale: Locale, key: "changeManual" | "notRecorded"): string {
  return copy[locale].summary[key];
}
