import type { Tx } from "@/modules/crm/activity";
import { customerAmounts, phonesIn } from "@/modules/agent/customer-numbers";
import type { AppointmentDraftInput } from "@/modules/agent/extras";
import { recordAgentAppointmentInTx } from "@/modules/crm/appointments";
import { agentLeadTitle } from "@/modules/crm/lead-title";
import { applyLeadDetailsInTx, openLeadForAgentInTx } from "@/modules/crm/leads";
import { normalizePhone } from "@/modules/crm/normalize";
import { TEMPLATES, type WorkspaceTemplate } from "@/modules/crm/templates";
import type { Locale } from "@/shared/i18n/config";

// What the agent writes to the CRM inside the turn's locked transaction (agent writes to the CRM, spec §5.5).
// The model's extras were already checked field by field (extras.ts); here code checks them against what the
// customer actually said before anything is stored.

/**
 * The facts code accepts from the model: the template's fact keys only, and a money fact only when the customer wrote
 * or said that amount (`customerTexts`: typed messages and voice-note transcripts). None for a clinic (spec: no
 * clinic facts; a clinic records appointment requests instead). Shared by the live turn and the playground.
 */
export function checkedFacts(
  template: WorkspaceTemplate,
  facts: Record<string, string | number>,
  customerTexts: string[],
): Record<string, string | number> {
  if (TEMPLATES[template].appointments) return {};
  const said = customerAmounts(customerTexts);
  const kept: Record<string, string | number> = {};
  for (const field of TEMPLATES[template].fields) {
    const value = facts[field.key];
    if (value === undefined) continue;
    if (field.kind === "money" && !(typeof value === "number" && said.has(Math.round(value * 100) / 100))) continue;
    kept[field.key] = value;
  }
  return kept;
}

/**
 * Stores the customer facts of one turn (checkedFacts) on the customer's open lead, opening one (titled by code)
 * when there is none. Nothing left → no lead is opened. STAFF facts are never overwritten (applyLeadDetailsInTx).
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
  const kept = checkedFacts(input.template, input.facts, input.customerTexts);
  if (Object.keys(kept).length === 0) return;

  // The title only matters when a lead is opened now, and then this turn's facts are all that is known.
  const { leadId } = await openLeadForAgentInTx(tx, {
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    title: agentLeadTitle(input.template, kept, input.locale),
  });
  await applyLeadDetailsInTx(tx, input.workspaceId, leadId, kept, { type: "AGENT", ref: input.runId }, { type: "AI" });
}

/** The appointment read back to the customer, awaiting their yes (`conversation.appointmentDraft`). */
export type AppointmentDraft = { service: string; preferredTime: string; phone: string | null; messageId: string };

export type AppointmentDecision =
  | { kind: "none" }
  | { kind: "recorded"; windowExpired: boolean }
  | { kind: "not_recorded"; summary: "changeManual" | "notRecorded" };

/**
 * After a request is recorded, the conversation keeps the id of that reply instead of a draft, so only a "yes" right
 * after it counts as a harmless second yes (final review I-2).
 */
export type RecordedMarker = { recordedMessageId: string };

/** The id of the reply that recorded a request, when the stored value is that marker. */
export function parseRecorded(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const id = (raw as Record<string, unknown>).recordedMessageId;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** How many times in a row the code asked the customer to type their phone again (`{ phoneAsks: n }`), else 0. */
export function parsePhoneAsks(raw: unknown): number {
  if (!raw || typeof raw !== "object") return 0;
  const n = (raw as Record<string, unknown>).phoneAsks;
  return typeof n === "number" && n > 0 ? n : 0;
}

/** The stored draft, or null when there is none or it is not in the expected shape. */
export function parseDraft(raw: unknown): AppointmentDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const text = (v: unknown) => typeof v === "string" && v.length > 0;
  if (!text(d.service) || !text(d.preferredTime) || !text(d.messageId)) return null;
  if (d.phone !== null && typeof d.phone !== "string") return null;
  return { service: d.service as string, preferredTime: d.preferredTime as string, phone: d.phone as string | null, messageId: d.messageId as string };
}

/**
 * The draft to store after a read-back (spec §9.1, §10). A customer without a phone (Web Chat) must have typed the
 * number in the read-back: it must normalize and be one the customer typed (never transcript-only, never invented),
 * else nothing is stored. A customer with a phone gets no callback phone.
 */
export function checkedDraft(input: {
  draft: AppointmentDraftInput;
  messageId: string;
  needsPhone: boolean;
  typedTexts: string[];
  country: string;
}): AppointmentDraft | null {
  const { draft, messageId } = input;
  if (!input.needsPhone) return { service: draft.service, preferredTime: draft.preferredTime, phone: null, messageId };
  const phone = draft.phone ? normalizePhone(draft.phone, input.country) : null;
  if (!phone || !phonesIn(input.typedTexts, input.country).has(phone)) return null;
  return { service: draft.service, preferredTime: draft.preferredTime, phone, messageId };
}

/**
 * What a customer's "yes" (`confirmed`) does, under the conversation lock (spec §9.1, §9.2, §9.6). The draft counts
 * only when its read-back is the latest AI or staff message before the trigger: a draft sent in the same reply, or
 * a staff message in between, does not. Valid → the request is recorded (a MANUAL pending one is never changed),
 * unless the same reply carries a different draft ("yes, but make it 6": the customer did not agree to the stored
 * one). Invalid → a yes right after the reply that recorded a request is ignored (a second yes); any other yes
 * records nothing and staff take over (final review I-2, I-3).
 */
export async function decideAppointmentInTx(
  tx: Tx,
  input: {
    workspaceId: string;
    contactId: string;
    conversationId: string;
    triggerSeq: number;
    draft: AppointmentDraft | null;
    /** The reply that recorded a request on an earlier turn (RecordedMarker), if stored. */
    recordedMessageId: string | null;
    /** A draft the model sent in this same reply, if any. */
    sameReplyDraft: AppointmentDraftInput | null;
    confirmed: boolean;
    windowExpired: boolean;
  },
): Promise<AppointmentDecision> {
  if (!input.confirmed) return { kind: "none" };
  const latest = await tx.message.findFirst({
    where: { conversationId: input.conversationId, seq: { lt: input.triggerSeq }, senderType: { in: ["AI", "USER"] } },
    orderBy: { seq: "desc" },
    select: { id: true },
  });
  if (input.draft && latest?.id === input.draft.messageId) {
    if (input.sameReplyDraft && !sameRequest(input.sameReplyDraft, input.draft)) return { kind: "not_recorded", summary: "notRecorded" };
    const recorded = await recordAgentAppointmentInTx(tx, {
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      service: input.draft.service,
      preferredTimeText: input.draft.preferredTime,
      callbackPhone: input.draft.phone,
      windowExpired: input.windowExpired,
    });
    return recorded.kind === "manual_pending" ? { kind: "not_recorded", summary: "changeManual" } : { kind: "recorded", windowExpired: input.windowExpired };
  }
  if (input.recordedMessageId && latest?.id === input.recordedMessageId) return { kind: "none" }; // a second "yes" (Review Focus 3)
  const pending = await tx.appointmentRequest.findFirst({ where: { contactId: input.contactId, status: "PENDING" }, select: { id: true } });
  return { kind: "not_recorded", summary: pending ? "changeManual" : "notRecorded" };
}

const squash = (text: string) => text.trim().replace(/\s+/g, " ");

/** Same service and time as the stored draft (spacing aside); the phone is checked when the draft is stored. */
function sameRequest(a: AppointmentDraftInput, b: AppointmentDraft): boolean {
  return squash(a.service) === squash(b.service) && squash(a.preferredTime) === squash(b.preferredTime);
}
