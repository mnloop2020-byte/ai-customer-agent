import { randomBytes } from "node:crypto";

const MAX_BASE_LENGTH = 40;

function randomSuffix(): string {
  // 6 lowercase base36 characters.
  return BigInt(`0x${randomBytes(5).toString("hex")}`).toString(36).padStart(6, "0").slice(-6);
}

/**
 * A URL-safe, unique-enough slug: the Latin part of the name (if any) + a random suffix.
 * Arabic-only names get the "ws" base, since transliteration is not required.
 * Uniqueness is still enforced by the database; callers retry on conflict.
 */
export function slugifyWorkspaceName(name: string): string {
  const base =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_BASE_LENGTH)
      .replace(/-+$/g, "") || "ws";
  return `${base}-${randomSuffix()}`;
}
