import type { Tx } from "@/modules/crm/activity";
import { customerAmounts } from "@/modules/agent/customer-numbers";
import { agentLeadTitle } from "@/modules/crm/lead-title";
import { applyLeadDetailsInTx, openLeadForAgentInTx } from "@/modules/crm/leads";
import { TEMPLATES, type WorkspaceTemplate } from "@/modules/crm/templates";
import type { Locale } from "@/shared/i18n/config";

// What the agent writes to the CRM inside the turn's locked transaction (agent writes to the CRM, spec §5.5).
// The model's extras were already checked field by field (extras.ts); here code checks them against what the
// customer actually said before anything is stored.

/**
 * Stores the customer facts of one turn on the customer's open lead, opening one (titled by code) when there is
 * none; never for a clinic. A money fact is kept only when the customer wrote or said that amount
 * (`customerTexts`: typed messages and voice-note transcripts). Nothing left → no lead is opened. STAFF facts are
 * never overwritten (applyLeadDetailsInTx).
 */
export async function recordFactsInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    contactId: string;
    template: WorkspaceTemplate;
    locale: Locale;
    runId: string;
    facts: Record<string, string | number>;
    customerTexts: string[];
  },
): Promise<void> {
  // No clinic facts (spec): a clinic records appointment requests instead.
  if (TEMPLATES[input.template].appointments) return;
  const fields = TEMPLATES[input.template].fields;
  const said = customerAmounts(input.customerTexts);
  const kept: Record<string, string | number> = {};
  for (const field of fields) {
    const value = input.facts[field.key];
    if (value === undefined) continue;
    if (field.kind === "money" && !(typeof value === "number" && said.has(Math.round(value * 100) / 100))) continue;
    kept[field.key] = value;
  }
  if (Object.keys(kept).length === 0) return;

  // The title only matters when a lead is opened now, and then this turn's facts are all that is known.
  const { leadId } = await openLeadForAgentInTx(tx, {
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    title: agentLeadTitle(input.template, kept, input.locale),
  });
  await applyLeadDetailsInTx(tx, input.workspaceId, leadId, kept, { type: "AGENT", ref: input.runId }, { type: "AI" });
}
