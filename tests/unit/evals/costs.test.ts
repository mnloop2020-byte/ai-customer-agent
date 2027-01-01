import { describe, expect, it } from "vitest";
import { bigCatalogCostPerReply, loadWhatsAppRates, monthlyCost, whatsappUsd } from "../../../evals/src/costs";
import { loadFixture } from "../../../evals/src/context";

describe("costs", () => {
  it("WhatsApp: the first 1,000 replies of a number are free each month", () => {
    expect(whatsappUsd(900, 0.01)).toBe(0);
    expect(whatsappUsd(1000, 0.01)).toBe(0);
    expect(whatsappUsd(1500, 0.01)).toBeCloseTo(5);
  });

  it("one client's month: the model on every message, WhatsApp above the free ones", () => {
    const cost = monthlyCost({ costPerReply: 0.001, messages: 1500, usdPerWhatsApp: 0.01 });
    expect(cost.model).toBeCloseTo(1.5);
    expect(cost.whatsapp).toBeCloseTo(5);
    expect(cost.total).toBeCloseTo(6.5);
  });

  it("a catalog of 300 items costs more input, the same output", () => {
    const usage = { meanInput: 3000, meanOutput: 500 };
    const small = 3000 * 1e-7 + 500 * 5e-7;
    const big = bigCatalogCostPerReply({ fixture: loadFixture("clinic"), usage, price: { input: 1e-7, output: 5e-7 } });
    expect(big).toBeGreaterThan(small * 1.5);
    expect(bigCatalogCostPerReply({ fixture: loadFixture("clinic"), usage, price: { input: 0, output: 5e-7 } })).toBeCloseTo(500 * 5e-7);
  });

  it("Meta's rates are readable and say where they come from", () => {
    const rates = loadWhatsAppRates();
    expect(Object.keys(rates.usdPerServiceMessage)).toEqual(expect.arrayContaining(["TR", "SA", "AE", "KW", "IQ", "GB"]));
    expect(rates.source).toContain("developers.facebook.com");
    expect(rates.freePerNumberPerMonth).toBe(1000);
  });
});
