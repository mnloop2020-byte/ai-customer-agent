import { prisma } from "@/shared/db/client";

/**
 * Deletes a customer in a transaction that stays open for `holdMs` after the delete, so that a writer started when
 * this resolves still sees the customer, runs into the deletion, and goes on once it commits. `done` is the commit.
 */
export async function vanishingContact(contactId: string, holdMs = 400): Promise<{ done: Promise<unknown> }> {
  let deleted!: () => void;
  const ready = new Promise<void>((resolve) => (deleted = resolve));
  const done = prisma.$transaction(async (tx) => {
    await tx.contact.delete({ where: { id: contactId } });
    deleted();
    await new Promise((resolve) => setTimeout(resolve, holdMs));
  });
  await Promise.race([ready, done]); // a failed delete rejects here instead of hanging
  return { done };
}
