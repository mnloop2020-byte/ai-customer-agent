import { z } from "zod";

/**
 * Pure definitions (safe to import from client components). The database read lives in workspace-template.ts.
 *
 * Business types. Each one decides which "what we know" facts the CRM keeps about a customer's interest,
 * and which capabilities are on. A new sector = a new entry here, not new tables.
 * No template may define a medical field (health details stay inside conversations only).
 */
export const WORKSPACE_TEMPLATES = ["GENERAL", "CLINIC", "REAL_ESTATE"] as const;
export type WorkspaceTemplate = (typeof WORKSPACE_TEMPLATES)[number];

export type FactField =
  | { key: string; kind: "text" }
  | { key: string; kind: "money" }
  | { key: string; kind: "choice"; choices: readonly string[] };

export const TEMPLATES: Record<WorkspaceTemplate, { fields: readonly FactField[]; appointments: boolean }> = {
  GENERAL: {
    fields: [
      { key: "need", kind: "text" },
      { key: "preferredTime", kind: "text" },
    ],
    appointments: false,
  },
  CLINIC: {
    fields: [
      { key: "service", kind: "text" },
      { key: "preferredTime", kind: "text" },
    ],
    appointments: true,
  },
  REAL_ESTATE: {
    fields: [
      { key: "propertyType", kind: "choice", choices: ["apartment", "villa", "land", "office", "other"] },
      { key: "dealType", kind: "choice", choices: ["buy", "rent"] },
      { key: "area", kind: "text" },
      { key: "budget", kind: "money" },
      { key: "timeline", kind: "text" },
    ],
    appointments: false,
  },
};

const MAX_TEXT = 200;

function fieldSchema(field: FactField): z.ZodType<string | number | null> {
  if (field.kind === "money") return z.number().nonnegative().nullable();
  if (field.kind === "choice") return z.enum(field.choices as [string, ...string[]]).nullable();
  return z.string().trim().min(1).max(MAX_TEXT).nullable();
}

/** Strict schema for fact updates of one template: unknown keys are rejected; `null` removes a fact. */
export function factsInputSchema(template: WorkspaceTemplate) {
  const shape = Object.fromEntries(TEMPLATES[template].fields.map((f) => [f.key, fieldSchema(f).optional()]));
  return z.strictObject(shape);
}

export function templateAllowsAppointments(template: WorkspaceTemplate): boolean {
  return TEMPLATES[template].appointments;
}

const COUNTRY_CURRENCY: Record<string, string> = {
  SA: "SAR",
  AE: "AED",
  KW: "KWD",
  QA: "QAR",
  BH: "BHD",
  OM: "OMR",
  YE: "YER",
  JO: "JOD",
  EG: "EGP",
  TR: "TRY",
};

/** Currency for lead values, from the workspace country (Saudi riyal when unknown). */
export function currencyForCountry(country: string): string {
  return COUNTRY_CURRENCY[country] ?? "SAR";
}

export function isWorkspaceTemplate(value: unknown): value is WorkspaceTemplate {
  return typeof value === "string" && (WORKSPACE_TEMPLATES as readonly string[]).includes(value);
}
