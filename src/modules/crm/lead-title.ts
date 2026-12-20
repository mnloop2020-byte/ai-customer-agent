import type { WorkspaceTemplate } from "@/modules/crm/templates";
import type { Locale } from "@/shared/i18n/config";
import ar from "@/shared/i18n/messages/ar.json";
import en from "@/shared/i18n/messages/en.json";

// The title of a lead the agent opens, built by code from the facts it is recording (never written by the model).

const MESSAGES = { ar, en } as const;
const NEED_MAX = 60;

type Choice = keyof typeof ar.facts.choices;

/**
 * REAL_ESTATE: "<type> <for sale/for rent> – <area>" from what is known; GENERAL: the need, cut to 60 chars;
 * otherwise (or nothing known) the generic "New interest", in the given locale.
 */
export function agentLeadTitle(template: WorkspaceTemplate, facts: Record<string, string | number>, locale: Locale): string {
  const m = MESSAGES[locale];
  let title = "";
  if (template === "REAL_ESTATE") {
    const type = typeof facts.propertyType === "string" ? m.facts.choices[facts.propertyType as Choice] : undefined;
    const deal = facts.dealType === "buy" ? m.leadTitle.buy : facts.dealType === "rent" ? m.leadTitle.rent : undefined;
    const head = [type, deal].filter(Boolean).join(" ");
    const area = typeof facts.area === "string" ? facts.area.trim() : "";
    title = [head, area].filter(Boolean).join(" – ");
  } else if (template === "GENERAL" && typeof facts.need === "string") {
    title = facts.need.trim().slice(0, NEED_MAX).trim();
  }
  return title || m.leadTitle.fallback;
}
