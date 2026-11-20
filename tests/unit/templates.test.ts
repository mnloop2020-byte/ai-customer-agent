import { describe, expect, test } from "vitest";
import {
  currencyForCountry,
  factsInputSchema,
  TEMPLATES,
  templateAllowsAppointments,
  type WorkspaceTemplate,
} from "@/modules/crm/templates";

describe("CRM templates", () => {
  test("clinic fields are service and preferredTime; appointments enabled only for clinics", () => {
    expect(TEMPLATES.CLINIC.fields.map((f) => f.key)).toEqual(["service", "preferredTime"]);
    expect(templateAllowsAppointments("CLINIC")).toBe(true);
    expect(templateAllowsAppointments("REAL_ESTATE")).toBe(false);
    expect(templateAllowsAppointments("GENERAL")).toBe(false);
  });

  test("real estate and general fields", () => {
    expect(TEMPLATES.REAL_ESTATE.fields.map((f) => f.key)).toEqual(["propertyType", "dealType", "area", "budget", "timeline"]);
    expect(TEMPLATES.GENERAL.fields.map((f) => f.key)).toEqual(["need", "preferredTime"]);
  });

  test("unknown or other-template fields are rejected", () => {
    expect(factsInputSchema("CLINIC").safeParse({ budget: 5000 }).success).toBe(false);
    expect(factsInputSchema("CLINIC").safeParse({ diagnosis: "x" }).success).toBe(false);
    expect(factsInputSchema("CLINIC").safeParse({ service: "تقويم" }).success).toBe(true);
  });

  test("choice fields accept only their choices; money must be a non-negative number", () => {
    expect(factsInputSchema("REAL_ESTATE").safeParse({ dealType: "lease" }).success).toBe(false);
    expect(factsInputSchema("REAL_ESTATE").safeParse({ dealType: "rent", budget: 900000 }).success).toBe(true);
    expect(factsInputSchema("REAL_ESTATE").safeParse({ budget: -1 }).success).toBe(false);
    expect(factsInputSchema("REAL_ESTATE").safeParse({ propertyType: "villa" }).success).toBe(true);
  });

  test("text facts are trimmed and limited to 200 characters", () => {
    expect(factsInputSchema("GENERAL").safeParse({ need: "x".repeat(201) }).success).toBe(false);
    expect(factsInputSchema("GENERAL").parse({ need: "  موقع  " })).toEqual({ need: "موقع" });
  });

  test("null removes a fact and is accepted for any known field", () => {
    expect(factsInputSchema("CLINIC").safeParse({ service: null }).success).toBe(true);
  });

  test("no template defines a medical field", () => {
    const medical = /diagnos|symptom|medical|condition|treatment|illness|disease/i;
    for (const template of Object.keys(TEMPLATES) as WorkspaceTemplate[]) {
      for (const field of TEMPLATES[template].fields) expect(field.key).not.toMatch(medical);
    }
  });

  test("currency follows the workspace country, Saudi riyal by default", () => {
    expect(currencyForCountry("SA")).toBe("SAR");
    expect(currencyForCountry("TR")).toBe("TRY");
    expect(currencyForCountry("AE")).toBe("AED");
    expect(currencyForCountry("ZZ")).toBe("SAR");
  });
});
