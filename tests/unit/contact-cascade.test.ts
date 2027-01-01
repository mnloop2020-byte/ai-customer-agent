import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// Deleting a customer relies on the database's cascades (crm/erase.ts). A later table that points at a customer,
// a conversation or a message must cascade too, or its rows would block the deletion or outlive the customer.
test("every relation to Contact, Conversation or Message cascades on delete", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const relations = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].flatMap(([, model, body]) =>
    [...body.matchAll(/^\s+\w+\s+(Contact|Conversation|Message)\??\s+@relation\((.*)\)/gm)].map((m) => ({ model, to: m[1], rule: m[2] })),
  );
  expect(relations.length).toBeGreaterThanOrEqual(12);
  expect(relations.filter((r) => !r.rule.includes("onDelete: Cascade"))).toEqual([]);
});
