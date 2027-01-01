import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { MAX_ACTIVE_ITEMS } from "@/modules/agent/knowledge";
import { buildPrompt } from "@/modules/agent/prompt";
import { buildContext, nowFor } from "./context";
import type { EvalCase, Fixture } from "./types";

// What the agent costs per client and month: the model on every customer message, and Meta's fee per WhatsApp reply.

const ratesSchema = z.strictObject({
  source: z.url(),
  sourceNote: z.string(),
  readOn: z.iso.date(),
  /** false = not read from Meta's own rate card; the report says so. */
  verified: z.boolean(),
  freePerNumberPerMonth: z.int().nonnegative(),
  /** By the country of the customer's phone number. */
  usdPerServiceMessage: z.record(z.string().regex(/^[A-Z]{2}$/), z.number().nonnegative()),
});
export type WhatsAppRates = z.infer<typeof ratesSchema>;

export const loadWhatsAppRates = (): WhatsAppRates =>
  ratesSchema.parse(JSON.parse(readFileSync(path.join(process.cwd(), "evals", "whatsapp-rates.json"), "utf8")));

/** Meta's fee for a month of replies from one number; the first `free` are not charged. */
export const whatsappUsd = (replies: number, usdPerMessage: number, free = 1000): number => Math.max(0, replies - free) * usdPerMessage;

/** One client, one reply per customer message. */
export function monthlyCost(input: { costPerReply: number; messages: number; usdPerWhatsApp: number; free?: number }) {
  const model = input.costPerReply * input.messages;
  const whatsapp = whatsappUsd(input.messages, input.usdPerWhatsApp, input.free);
  return { model, whatsapp, total: model + whatsapp };
}

const SAMPLE: EvalCase = { id: "size", category: "info", lang: "ar", at: "open", messages: [{ role: "customer", body: "؟" }], expect: { outcome: "ANSWERED" } };

const promptLength = (fixture: Fixture): number =>
  buildPrompt({ ...buildContext(fixture, SAMPLE), history: SAMPLE.messages, now: nowFor(SAMPLE.at) }).reduce((sum, m) => sum + m.content.length, 0);

/** Cost of a reply for a client with a full catalog (all items go to the model every turn): the measured input grown as much as the prompt text grows. */
export function bigCatalogCostPerReply(input: {
  fixture: Fixture;
  usage: { meanInput: number; meanOutput: number };
  /** USD per token. */
  price: { input: number; output: number };
}): number {
  const { fixture, usage, price } = input;
  const items = Array.from({ length: MAX_ACTIVE_ITEMS }, (_, i) => ({ ...fixture.items[i % fixture.items.length], id: `item-${i}` }));
  const growth = promptLength({ ...fixture, items }) / promptLength(fixture);
  return usage.meanInput * growth * price.input + usage.meanOutput * price.output;
}
