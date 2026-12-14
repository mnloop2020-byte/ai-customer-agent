import { z } from "zod";
import { TEMPLATES, type FactField, type WorkspaceTemplate } from "@/modules/crm/templates";

// The extra fields of the agent's one structured reply (agent writes to the CRM). Their JSON schema depends on
// the workspace template: CLINIC records appointment requests, GENERAL and REAL_ESTATE record customer facts,
// every template writes a handoff summary. parseExtras checks each extra field on its own: a bad one is dropped
// (its name returned for the log) and never fails the turn; only the core fields (guard.ts) can do that.

export type AppointmentDraftInput = { service: string; preferredTime: string; phone: string | null };

export type AgentExtras = {
  appointmentDraft?: AppointmentDraftInput; // CLINIC only
  appointmentConfirmed?: true; // CLINIC only
  facts?: Record<string, string | number>; // GENERAL / REAL_ESTATE; nulls removed
  summary?: string; // trimmed, cut to 300
};

const SUMMARY_MAX = 300;
const DRAFT_TEXT_MAX = 120;
const PHONE_MAX = 30;
const FACT_TEXT_MAX = 200;

/** The core reply (re-checked by agentReplySchema in guard.ts). Strict mode: every field required, optional ones nullable. */
const CORE_PROPERTIES = {
  outcome: { type: "string", enum: ["ANSWERED", "UNKNOWN", "HANDOFF"] },
  reply: { type: "string" },
  sourceIds: { type: "array", items: { type: "string" } },
  question: { type: ["string", "null"] },
  handoffReason: { type: ["string", "null"], enum: ["CUSTOMER_REQUEST", "MEDICAL", "COMPLAINT", null] },
};

function factJsonSchema(field: FactField): Record<string, unknown> {
  if (field.kind === "money") return { type: ["number", "null"] };
  if (field.kind === "choice") return { type: ["string", "null"], enum: [...field.choices, null] };
  return { type: ["string", "null"] };
}

/** The reply format the provider must follow for this workspace's template (strict JSON schema). */
export function agentReplyJsonSchema(template: WorkspaceTemplate): Record<string, unknown> {
  const properties: Record<string, unknown> = { ...CORE_PROPERTIES, summary: { type: ["string", "null"] } };
  if (TEMPLATES[template].appointments) {
    properties.appointmentDraft = {
      anyOf: [
        {
          type: "object",
          properties: { service: { type: "string" }, preferredTime: { type: "string" }, phone: { type: ["string", "null"] } },
          required: ["service", "preferredTime", "phone"],
          additionalProperties: false,
        },
        { type: "null" },
      ],
    };
    properties.appointmentConfirmed = { type: "boolean" };
  } else {
    const fields = TEMPLATES[template].fields;
    properties.facts = {
      type: "object",
      properties: Object.fromEntries(fields.map((f) => [f.key, factJsonSchema(f)])),
      required: fields.map((f) => f.key),
      additionalProperties: false,
    };
  }
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

const draftText = z.string().trim().min(1).max(DRAFT_TEXT_MAX);
const draftSchema = z.object({ service: draftText, preferredTime: draftText, phone: z.string().trim().max(PHONE_MAX).nullable() });

/** The same value rules as factsInputSchema (crm/templates.ts), one key at a time. */
function factValueSchema(field: FactField): z.ZodType<string | number> {
  if (field.kind === "money") return z.number().nonnegative();
  if (field.kind === "choice") return z.enum(field.choices as [string, ...string[]]);
  return z.string().trim().min(1).max(FACT_TEXT_MAX);
}

/**
 * The checked extras of a model reply. Absent or null fields are simply absent; a malformed field is left out
 * and its name returned in `dropped` (names only, never values). Fields of another template are ignored.
 */
export function parseExtras(raw: unknown, template: WorkspaceTemplate): { extras: AgentExtras; dropped: string[] } {
  const extras: AgentExtras = {};
  const dropped: string[] = [];
  if (!raw || typeof raw !== "object") return { extras, dropped };
  const r = raw as Record<string, unknown>;

  if (r.summary != null) {
    if (typeof r.summary !== "string") dropped.push("summary");
    else {
      const summary = r.summary.trim().slice(0, SUMMARY_MAX).trim();
      if (summary) extras.summary = summary;
    }
  }

  if (TEMPLATES[template].appointments) {
    if (r.appointmentDraft != null) {
      const parsed = draftSchema.safeParse(r.appointmentDraft);
      if (parsed.success) extras.appointmentDraft = { ...parsed.data, phone: parsed.data.phone || null };
      else dropped.push("appointmentDraft");
    }
    if (r.appointmentConfirmed === true) extras.appointmentConfirmed = true;
    return { extras, dropped };
  }

  if (r.facts != null) {
    if (typeof r.facts !== "object" || Array.isArray(r.facts)) dropped.push("facts");
    else {
      const given = r.facts as Record<string, unknown>;
      const facts: Record<string, string | number> = {};
      for (const field of TEMPLATES[template].fields) {
        const value = given[field.key];
        if (value == null) continue;
        const parsed = factValueSchema(field).safeParse(value);
        if (parsed.success) facts[field.key] = parsed.data;
        else dropped.push(`facts.${field.key}`);
      }
      if (Object.keys(facts).length > 0) extras.facts = facts;
    }
  }
  return { extras, dropped };
}
