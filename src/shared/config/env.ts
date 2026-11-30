import { z } from "zod";

/** Empty strings in .env files mean "not set" for optional values. */
const optionalString = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  EMAIL_TRANSPORT: z.enum(["smtp", "memory"]),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  EMAIL_FROM: z.string().min(1),
  TRUST_PROXY: booleanString,
  LOG_LEVEL: z.string().default("info"),
  // AI provider (Part 5a). Without a key the agent cannot be turned on; the model is then required.
  OPENROUTER_API_KEY: optionalString,
  OPENROUTER_MODEL: optionalString,
}).superRefine((value, ctx) => {
  if (value.OPENROUTER_API_KEY && !value.OPENROUTER_MODEL) {
    ctx.addIssue({ code: "custom", path: ["OPENROUTER_MODEL"], message: "required when OPENROUTER_API_KEY is set" });
  }
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validates environment variables. Throws one error that names every invalid key,
 * so a misconfigured deployment fails at startup instead of later with an obscure error.
 * Never includes the values themselves in the message (they may be secrets).
 */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const keys = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Invalid environment configuration: ${keys.join(", ")}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
