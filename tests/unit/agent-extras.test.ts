import { describe, expect, test } from "vitest";
import { agentReplyJsonSchema, parseExtras } from "@/modules/agent/extras";

const CORE = ["outcome", "reply", "sourceIds", "question", "handoffReason"];

type Node = { [key: string]: unknown };

/** Every object node of a JSON schema (properties, items, anyOf branches). */
function objectNodes(node: unknown, found: Node[] = []): Node[] {
  if (!node || typeof node !== "object") return found;
  const n = node as Node;
  const type = n.type;
  if (type === "object" || (Array.isArray(type) && type.includes("object"))) found.push(n);
  for (const value of Object.values(n)) {
    if (Array.isArray(value)) value.forEach((v) => objectNodes(v, found));
    else if (value && typeof value === "object") objectNodes(value, found);
  }
  return found;
}

const props = (schema: Record<string, unknown>) => schema.properties as Record<string, Node>;

describe("agentReplyJsonSchema", () => {
  test("CLINIC: core fields + summary, appointmentDraft, appointmentConfirmed; no facts", () => {
    const schema = agentReplyJsonSchema("CLINIC");
    expect(schema.required).toEqual([...CORE, "summary", "appointmentDraft", "appointmentConfirmed"]);
    expect(props(schema).facts).toBeUndefined();
    expect(props(schema).summary).toEqual({ type: ["string", "null"] });
    expect(props(schema).appointmentDraft).toEqual({
      anyOf: [
        {
          type: "object",
          properties: { service: { type: "string" }, preferredTime: { type: "string" }, phone: { type: ["string", "null"] } },
          required: ["service", "preferredTime", "phone"],
          additionalProperties: false,
        },
        { type: "null" },
      ],
    });
    expect(props(schema).appointmentConfirmed).toEqual({ type: "boolean" });
    for (const node of objectNodes(schema)) expect(node.additionalProperties).toBe(false);
  });

  test("REAL_ESTATE: the five facts, typed and nullable; no appointment keys; every object closed", () => {
    const schema = agentReplyJsonSchema("REAL_ESTATE");
    expect(schema.required).toEqual([...CORE, "summary", "facts"]);
    const facts = props(schema).facts;
    expect(facts.required).toEqual(["propertyType", "dealType", "area", "budget", "timeline"]);
    const f = facts.properties as Record<string, Node>;
    expect(f.budget.type).toEqual(["number", "null"]);
    expect(f.propertyType.enum).toEqual(["apartment", "villa", "land", "office", "other", null]);
    expect(f.area.type).toEqual(["string", "null"]);
    expect(props(schema).appointmentDraft).toBeUndefined();
    expect(props(schema).appointmentConfirmed).toBeUndefined();
    const nodes = objectNodes(schema);
    expect(nodes.length).toBeGreaterThanOrEqual(2);
    for (const node of nodes) expect(node.additionalProperties).toBe(false);
  });

  test("GENERAL: facts need and preferredTime, string or null", () => {
    const schema = agentReplyJsonSchema("GENERAL");
    const facts = props(schema).facts;
    expect(facts.required).toEqual(["need", "preferredTime"]);
    const f = facts.properties as Record<string, Node>;
    expect(f.need).toEqual({ type: ["string", "null"] });
    expect(f.preferredTime).toEqual({ type: ["string", "null"] });
  });
});

describe("parseExtras", () => {
  const draft = { service: "تنظيف أسنان", preferredTime: "الأحد العصر", phone: "0501234567" };

  test("CLINIC: a valid draft is kept", () => {
    expect(parseExtras({ appointmentDraft: draft, appointmentConfirmed: false, summary: null }, "CLINIC")).toEqual({
      extras: { appointmentDraft: draft },
      dropped: [],
    });
  });

  test("CLINIC: a too-long service drops only the draft", () => {
    const raw = { appointmentDraft: { ...draft, service: "س".repeat(121) }, appointmentConfirmed: true, summary: "يبغى موعد" };
    expect(parseExtras(raw, "CLINIC")).toEqual({
      extras: { appointmentConfirmed: true, summary: "يبغى موعد" },
      dropped: ["appointmentDraft"],
    });
  });

  test("CLINIC: appointmentConfirmed false is absent; facts are ignored, not dropped", () => {
    expect(parseExtras({ appointmentConfirmed: false, facts: { service: "x" } }, "CLINIC")).toEqual({ extras: {}, dropped: [] });
  });

  test("REAL_ESTATE: each fact is checked on its own; nulls removed; appointment keys ignored", () => {
    const raw = { facts: { budget: -5, area: "الملقا", dealType: "lease", propertyType: null }, appointmentConfirmed: true };
    expect(parseExtras(raw, "REAL_ESTATE")).toEqual({
      extras: { facts: { area: "الملقا" } },
      dropped: ["facts.dealType", "facts.budget"], // template field order
    });
  });

  test("summary: empty or null is absent; long is cut to 300; not a string is dropped", () => {
    expect(parseExtras({ summary: "" }, "GENERAL")).toEqual({ extras: {}, dropped: [] });
    expect(parseExtras({ summary: null }, "GENERAL")).toEqual({ extras: {}, dropped: [] });
    expect(parseExtras({ summary: "ب".repeat(350) }, "GENERAL").extras.summary).toHaveLength(300);
    expect(parseExtras({ summary: 42 }, "GENERAL")).toEqual({ extras: {}, dropped: ["summary"] });
  });

  test("no extras at all", () => {
    expect(parseExtras(null, "CLINIC")).toEqual({ extras: {}, dropped: [] });
  });
});
