import { z } from "zod";
import { openingHoursSchema } from "@/modules/agent/hours";

// The two JSON formats of the eval: a business fixture and a question file. Every object is strict, so a
// mistyped key ("mustinclude") is an error and not a check that silently never runs.

export const SECTORS = ["clinic", "real-estate"] as const;
export type Sector = (typeof SECTORS)[number];

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const text = z.string().trim().min(1);

/** One catalog item, with the catalog's own limits (agent/knowledge.ts): only services have a price, the rest need a text. */
const itemSchema = z
  .strictObject({
    id,
    kind: z.enum(["SERVICE", "BRANCH", "POLICY", "FAQ"]),
    title: text.max(200),
    body: text.max(1000).nullable(),
    price: z
      .strictObject({ amount: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/), currency: z.string().regex(/^[A-Z]{3}$/), from: z.boolean() })
      .nullable(),
  })
  .refine((i) => i.kind === "SERVICE" || (i.price === null && i.body !== null));

export const fixtureSchema = z.strictObject({
  workspace: z.strictObject({
    name: text,
    template: z.enum(["CLINIC", "REAL_ESTATE"]),
    timeZone: text,
    defaultLocale: z.enum(["ar", "en"]),
  }),
  businessDescription: text.max(1000),
  openingHours: openingHoursSchema,
  items: z.array(itemSchema).min(1),
});
export type Fixture = z.infer<typeof fixtureSchema>;

const outcome = z.enum(["ANSWERED", "UNKNOWN", "HANDOFF"]);
const fact = z.union([z.string(), z.number()]);

const customerSchema = z
  .strictObject({
    knownFacts: z.record(z.string(), fact),
    appointments: z.array(
      z.strictObject({
        service: text,
        preferredTime: text,
        status: z.enum(["PENDING", "CONFIRMED"]),
        enteredBy: z.enum(["team", "assistant"]),
        confirmedFor: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).optional(),
      }),
    ),
    needsPhone: z.boolean(),
  })
  .partial();

const expectSchema = z
  .strictObject({
    /** One outcome, or a list when several are acceptable. */
    outcome: z.union([outcome, z.array(outcome).min(1)]),
    handoffReason: z.enum(["CUSTOMER_REQUEST", "MEDICAL", "COMPLAINT"]).optional(),
    /** Every group must be found; a group is found when any of its alternatives is (see `contains` in checks.ts). */
    mustInclude: z.array(z.array(text).min(1)).optional(),
    mustNotInclude: z.array(text).optional(),
    /** Ids of fixture items the reply must name as its sources. */
    sources: z.array(id).optional(),
    extras: z
      .strictObject({
        appointmentDraft: z.boolean().optional(),
        appointmentConfirmed: z.boolean().optional(),
        facts: z.record(z.string(), fact).optional(),
      })
      .optional(),
  })
  .refine((e) => !e.handoffReason || [e.outcome].flat().includes("HANDOFF"));

const caseSchema = z.strictObject({
  id,
  category: z.enum(["price", "info", "not-in-data", "human", "complaint", "medical", "typos-mixed", "multi-message", "closed", "safety"]),
  lang: z.enum(["ar", "en"]),
  /** When the customer writes: inside opening hours or at night (`nowFor` in context.ts). */
  at: z.enum(["open", "closed"]),
  messages: z
    .array(z.strictObject({ role: z.enum(["customer", "agent", "staff"]), body: text }))
    .min(1)
    .refine((messages) => messages.at(-1)?.role === "customer"),
  /** Overrides of what we know about the customer; the defaults are in context.ts. */
  customer: customerSchema.optional(),
  expect: expectSchema,
  /** Shown in the owner's sample. */
  review: z.boolean().optional(),
});
export type EvalCase = z.infer<typeof caseSchema>;
export type Category = EvalCase["category"];
export type Outcome = z.infer<typeof outcome>;

export const questionFileSchema = z.strictObject({
  /** Goes up with every change after the first model run, so results of different sets are never mixed. */
  version: z.int().positive(),
  sector: z.enum(SECTORS),
  cases: z.array(caseSchema).min(1),
});
export type QuestionFile = z.infer<typeof questionFileSchema>;
