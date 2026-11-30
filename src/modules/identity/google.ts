import type { Env } from "@/shared/config/env";

type GoogleEnv = Pick<Env, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">;

/** Better Auth `socialProviders` entry for Google, present only when both credentials are configured. */
export function googleProvider(config: GoogleEnv): { google?: { clientId: string; clientSecret: string } } {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) return {};
  return { google: { clientId: config.GOOGLE_CLIENT_ID, clientSecret: config.GOOGLE_CLIENT_SECRET } };
}

export function isGoogleEnabled(config: GoogleEnv): boolean {
  return Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);
}
