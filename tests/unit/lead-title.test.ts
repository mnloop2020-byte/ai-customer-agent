import { describe, expect, test } from "vitest";
import { agentLeadTitle } from "@/modules/crm/lead-title";

describe("agentLeadTitle", () => {
  test("real estate: type, deal and area", () => {
    expect(agentLeadTitle("REAL_ESTATE", { propertyType: "apartment", dealType: "rent", area: "الملقا" }, "ar")).toBe("شقة للإيجار – الملقا");
    expect(agentLeadTitle("REAL_ESTATE", { propertyType: "villa", dealType: "buy" }, "en")).toBe("Villa for sale");
  });

  test("real estate: only the area", () => {
    expect(agentLeadTitle("REAL_ESTATE", { area: "الملقا" }, "ar")).toBe("الملقا");
  });

  test("nothing known → the generic title in the given language", () => {
    expect(agentLeadTitle("REAL_ESTATE", {}, "ar")).toBe("اهتمام جديد");
    expect(agentLeadTitle("REAL_ESTATE", {}, "en")).toBe("New interest");
    expect(agentLeadTitle("CLINIC", {}, "ar")).toBe("اهتمام جديد");
  });

  test("general: the need, cut to 60 characters", () => {
    const need = "أ".repeat(80);
    expect(agentLeadTitle("GENERAL", { need }, "ar")).toBe("أ".repeat(60));
    expect(agentLeadTitle("GENERAL", { preferredTime: "الصباح" }, "ar")).toBe("اهتمام جديد");
  });
});
