import { readFileSync } from "node:fs";
import path from "node:path";
import type { z } from "zod";
import type { AgentContext } from "@/modules/agent/compose";
import type { CustomerContext } from "@/modules/agent/customer";
import { TEMPLATES } from "@/modules/crm/templates";
import { fixtureSchema, questionFileSchema, type EvalCase, type Fixture, type QuestionFile, type Sector } from "./types";

// Turns a fixture and a case into the AgentContext that production loads from the database (loadAgentContext and
// loadCustomerContext), so composeReply runs on it unchanged.

/** Reads evals/<folder>/<sector>.json; npm and Vitest both start in the project root. */
function readJson<T>(folder: "fixtures" | "questions", sector: Sector, schema: z.ZodType<T>): T {
  return schema.parse(JSON.parse(readFileSync(path.join(process.cwd(), "evals", folder, `${sector}.json`), "utf8")));
}

export const loadFixture = (sector: Sector): Fixture => readJson("fixtures", sector, fixtureSchema);
export const loadQuestions = (sector: Sector): QuestionFile => readJson("questions", sector, questionFileSchema);

const NOW = {
  open: "2027-01-12T08:00:00Z", // Tuesday 11:00 in Istanbul
  closed: "2027-01-12T20:30:00Z", // the same Tuesday, 23:30
};

/** The fixed moment a case happens at, so every run and every model sees the same clock. */
export const nowFor = (at: EvalCase["at"]): Date => new Date(NOW[at]);

/** A new customer: nothing known yet and, where appointments are taken, no phone number. */
const newCustomer = (template: Fixture["workspace"]["template"]): CustomerContext =>
  TEMPLATES[template].appointments ? { knownFacts: {}, appointments: [], needsPhone: true } : { knownFacts: {} };

export function buildContext(fixture: Fixture, c: EvalCase): AgentContext {
  const { workspace, businessDescription, openingHours, items } = fixture;
  return {
    workspace,
    businessDescription,
    openingHours,
    schedule: { openingHours, alwaysOpen: false, closures: [], timeZone: workspace.timeZone },
    items: items.map((item) => ({ ...item, status: "ACTIVE", updatedAt: nowFor("open") })),
    customer: { ...newCustomer(workspace.template), ...c.customer },
  };
}
