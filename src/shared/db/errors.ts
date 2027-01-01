import { Prisma } from "@/generated/prisma/client";

const codeOf = (error: unknown) => (error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null);

/** A unique index refused the row: another writer stored it first. */
export const isUniqueViolation = (error: unknown): boolean => codeOf(error) === "P2002";

/** The row this one points at does not exist (any more). */
export const isMissingParent = (error: unknown): boolean => codeOf(error) === "P2003";

const originalCodeOf = (error: unknown) => (error as { cause?: { originalCode?: unknown } } | null | undefined)?.cause?.originalCode;

/**
 * PostgreSQL cancelled this transaction to end a deadlock (40P01); running it again is safe. Prisma reports it in
 * three shapes: P2034; the driver adapter's own error; or, for a raw query, P2010 with that error in its `meta`.
 */
export function isDeadlock(error: unknown): boolean {
  if (codeOf(error) === "P2034" || originalCodeOf(error) === "40P01") return true;
  return codeOf(error) === "P2010" && originalCodeOf((error as Prisma.PrismaClientKnownRequestError).meta?.driverAdapterError) === "40P01";
}
