import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";
import type { Locale } from "@/shared/i18n/config";

// What an alert says (spec §5.6), in the recipient's language: title = workspace name, body = contact display
// name + reason. Never the customer's message text.

export type AlertReason =
  | "AGENT_UNKNOWN"
  | "CUSTOMER_REQUEST"
  | "MEDICAL"
  | "AGENT_ERROR"
  | "NON_TEXT"
  | "COMPLAINT"
  | "AWAITING_REPLY"
  | "STILL_WAITING"; // handed off, and nobody has replied yet (agent/reassure.ts)

const copy: Record<Locale, (typeof ar)["notifications"]> = { ar: ar.notifications, en: en.notifications };

/** U+2068/U+2069 around a name, so an Arabic name in an English line (or the reverse) keeps its place. */
const isolate = (value: string) => `⁨${value}⁩`;

export function reasonText(locale: Locale, reason: AlertReason): string {
  return copy[locale].reasons[reason];
}

export function alertText(
  locale: Locale,
  input: { workspaceName: string; contactName: string; reason: AlertReason },
): { title: string; body: string } {
  // One pass with a function: a contact name containing "{reason}" or "$&" is inserted as typed.
  const values: Record<string, string> = { name: isolate(input.contactName), reason: reasonText(locale, input.reason) };
  const body = copy[locale].body.replace(/\{(name|reason)\}/g, (_, key: string) => values[key]);
  return { title: input.workspaceName, body };
}
