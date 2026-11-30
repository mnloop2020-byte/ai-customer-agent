import { z } from "zod";
import { AppError } from "@/shared/errors/app-error";

// Record ids (cuid, Better Auth ids) are short plain strings. Server actions accept any serializable value,
// so an object such as `{ not: "" }` could otherwise reach Prisma and be read as a filter.
const recordId = z.string().min(1).max(64);

/** The id as given, or VALIDATION when it is not a plain non-empty string of sane length. */
export function requireId(value: unknown): string {
  const parsed = recordId.safeParse(value);
  if (!parsed.success) throw new AppError("VALIDATION");
  return parsed.data;
}
